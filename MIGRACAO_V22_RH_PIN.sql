-- =========================================================
-- RIVER TECH CENTRAL V22 — CONTROLE RH: PIN DE ACESSO
-- =========================================================
-- O PIN fica guardado criptografado (bcrypt) e é conferido pelo servidor.
-- O cliente não consegue ler a tabela rh_config: só usa as funções abaixo.
-- Depois de 5 PINs errados seguidos, bloqueia por 5 minutos.
-- Pré-requisito: V21. Pode ser executada mais de uma vez.
-- =========================================================

create extension if not exists pgcrypto;

create table if not exists public.rh_config (
  cliente_id uuid primary key references public.clientes(id) on delete cascade,
  pin_hash text,
  tentativas integer not null default 0,
  bloqueado_ate timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.rh_config enable row level security;
drop policy if exists rh_config_admin_all on public.rh_config;
create policy rh_config_admin_all on public.rh_config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
-- sem política para cliente: ele nunca lê nem altera esta tabela diretamente.
grant select, insert, update, delete on public.rh_config to authenticated;

-- Confere o PIN e controla tentativas (uso interno).
create or replace function public.rh_pin_tentar(p_cliente uuid, p_pin text)
returns table (ok boolean, mensagem text, restantes integer, bloqueado_ate timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v public.rh_config%rowtype;
  v_tent integer;
begin
  select * into v from public.rh_config c where c.cliente_id = p_cliente for update;
  if not found or v.pin_hash is null then
    return query select false, 'PIN ainda não definido.'::text, 0, null::timestamptz;
    return;
  end if;

  if v.bloqueado_ate is not null and v.bloqueado_ate > now() then
    return query select false, 'Muitas tentativas incorretas. Tente novamente mais tarde.'::text, 0, v.bloqueado_ate;
    return;
  end if;

  if p_pin is not null and v.pin_hash = crypt(p_pin, v.pin_hash) then
    update public.rh_config set tentativas = 0, bloqueado_ate = null where cliente_id = p_cliente;
    return query select true, 'PIN correto.'::text, 5, null::timestamptz;
    return;
  end if;

  v_tent := v.tentativas + 1;
  if v_tent >= 5 then
    update public.rh_config set tentativas = 0, bloqueado_ate = now() + interval '5 minutes' where cliente_id = p_cliente;
    return query select false, 'PIN incorreto. Acesso bloqueado por 5 minutos.'::text, 0, now() + interval '5 minutes';
  else
    update public.rh_config set tentativas = v_tent where cliente_id = p_cliente;
    return query select false, 'PIN incorreto.'::text, 5 - v_tent, null::timestamptz;
  end if;
end;
$$;

-- Situação do PIN do cliente logado (definido? bloqueado até quando?).
create or replace function public.rh_pin_status()
returns table (definido boolean, bloqueado_ate timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v_cliente uuid := public.meu_cliente_id();
begin
  if v_cliente is null or not public.cliente_acesso_valido() then
    raise exception 'Acesso não permitido.';
  end if;
  return query select (c.pin_hash is not null), c.bloqueado_ate
                 from public.rh_config c where c.cliente_id = v_cliente;
  if not found then
    return query select false, null::timestamptz;
  end if;
end;
$$;

-- Valida o PIN digitado.
create or replace function public.rh_validar_pin(p_pin text)
returns table (ok boolean, mensagem text, restantes integer, bloqueado_ate timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v_cliente uuid := public.meu_cliente_id();
begin
  if v_cliente is null or not public.cliente_acesso_valido() then
    return query select false, 'Acesso não permitido.'::text, 0, null::timestamptz;
    return;
  end if;
  return query select * from public.rh_pin_tentar(v_cliente, p_pin);
end;
$$;

-- Cria o PIN (primeiro acesso) ou troca (exige o PIN atual).
create or replace function public.rh_definir_pin(p_novo text, p_atual text default null)
returns table (ok boolean, mensagem text)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v_cliente uuid := public.meu_cliente_id();
  v public.rh_config%rowtype;
  r record;
begin
  if v_cliente is null or not public.cliente_acesso_valido() then
    return query select false, 'Acesso não permitido.'::text;
    return;
  end if;
  if p_novo is null or p_novo !~ '^[0-9]{4,8}$' then
    return query select false, 'O PIN deve ter de 4 a 8 números.'::text;
    return;
  end if;

  select * into v from public.rh_config c where c.cliente_id = v_cliente;
  if found and v.pin_hash is not null then
    select * into r from public.rh_pin_tentar(v_cliente, p_atual);
    if not r.ok then
      return query select false, r.mensagem;
      return;
    end if;
  end if;

  insert into public.rh_config (cliente_id, pin_hash, tentativas, bloqueado_ate, updated_at)
  values (v_cliente, crypt(p_novo, gen_salt('bf')), 0, null, now())
  on conflict (cliente_id) do update
    set pin_hash = excluded.pin_hash, tentativas = 0, bloqueado_ate = null, updated_at = now();

  return query select true, 'PIN salvo.'::text;
end;
$$;

revoke all on function public.rh_pin_tentar(uuid, text) from public, anon, authenticated;
revoke all on function public.rh_pin_status() from public;
revoke all on function public.rh_validar_pin(text) from public;
revoke all on function public.rh_definir_pin(text, text) from public;
grant execute on function public.rh_pin_status() to authenticated;
grant execute on function public.rh_validar_pin(text) to authenticated;
grant execute on function public.rh_definir_pin(text, text) to authenticated;

notify pgrst, 'reload schema';

-- =========================================================
-- ESQUECEU O PIN? (somente administrador, no SQL Editor)
-- update public.rh_config set pin_hash = null, tentativas = 0, bloqueado_ate = null
--  where cliente_id = 'COLE-AQUI-O-ID-DO-CLIENTE';
-- No próximo acesso ao Controle RH o cliente cria um PIN novo.
-- =========================================================
