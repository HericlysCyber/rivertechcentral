-- =========================================================
-- RIVER TECH CENTRAL V21 — NOVOS MÓDULOS E TERMO DE CIÊNCIA
-- =========================================================
-- Cria: Gestão de Produtos, Controle RH e registro do Termo de ciência.
-- Segue o padrão da V18: RLS por cliente + acesso válido + admin com acesso total.
-- Pode ser executada mais de uma vez. NÃO altera os módulos existentes.
-- Pré-requisito: V17/V18 (funções meu_cliente_id, cliente_acesso_valido, is_admin).
-- =========================================================

create extension if not exists pgcrypto;

-- 1) MÓDULOS (aparecem automaticamente no ADM para liberar por cliente)
insert into public.modulos (nome, slug, descricao, icone, url, modo_acesso, ativo, ordem)
values
  ('Gestão de Produtos', 'gestao-produtos', 'Controle a validade dos produtos e veja o que vence primeiro.', '📦', 'produtos.html', 'interno', true, 7),
  ('Controle RH', 'controle-rh', 'Ponto e horas dos colaboradores com cartão de código de barras.', '🕒', 'rh.html', 'interno', true, 8)
on conflict (slug) do update set
  nome = excluded.nome,
  descricao = excluded.descricao,
  icone = excluded.icone,
  url = excluded.url,
  modo_acesso = excluded.modo_acesso,
  ativo = excluded.ativo,
  ordem = excluded.ordem;

-- 2) GESTÃO DE PRODUTOS
create table if not exists public.gp_produtos (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  codigo text not null,
  descricao text not null,
  quantidade numeric(12,3) not null default 0 check (quantidade >= 0),
  validade date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- mesmo código + mesma validade = mesmo lote (a quantidade é somada pela tela)
create unique index if not exists uq_gp_produtos_lote on public.gp_produtos(cliente_id, codigo, validade);
create index if not exists idx_gp_produtos_validade on public.gp_produtos(cliente_id, validade);

-- 3) CONTROLE RH
create table if not exists public.rh_colaboradores (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  nome text not null,
  codigo text not null,                       -- valor do código de barras do cartão
  cargo text default '',
  jornada_minutos integer not null default 480 check (jornada_minutos between 0 and 1440),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_rh_colaboradores_codigo on public.rh_colaboradores(cliente_id, codigo);

create table if not exists public.rh_registros (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  colaborador_id uuid not null references public.rh_colaboradores(id) on delete cascade,
  registrado_em timestamptz not null default now(),
  tipo text not null check (tipo in ('entrada','saida')),
  origem text not null default 'terminal' check (origem in ('terminal','manual')),
  observacao text not null default '',
  cancelado boolean not null default false,
  cancelado_motivo text,
  criado_por uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists idx_rh_registros_busca on public.rh_registros(cliente_id, colaborador_id, registrado_em);
create index if not exists idx_rh_registros_periodo on public.rh_registros(cliente_id, registrado_em);

-- 4) TERMO DE CIÊNCIA E RESPONSABILIDADE
create table if not exists public.termo_ciencia (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  versao text not null,
  nome_responsavel text not null,
  aceito_em timestamptz not null default now(),
  user_agent text,
  unique (cliente_id, versao)
);

-- 5) RLS (mesmo padrão da V18)
alter table public.gp_produtos enable row level security;
alter table public.rh_colaboradores enable row level security;
alter table public.rh_registros enable row level security;
alter table public.termo_ciencia enable row level security;

drop policy if exists gp_produtos_admin_all on public.gp_produtos;
drop policy if exists gp_produtos_client_all on public.gp_produtos;
create policy gp_produtos_admin_all on public.gp_produtos for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy gp_produtos_client_all on public.gp_produtos for all to authenticated
  using (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido())
  with check (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());

drop policy if exists rh_colaboradores_admin_all on public.rh_colaboradores;
drop policy if exists rh_colaboradores_client_all on public.rh_colaboradores;
create policy rh_colaboradores_admin_all on public.rh_colaboradores for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy rh_colaboradores_client_all on public.rh_colaboradores for all to authenticated
  using (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido())
  with check (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());

drop policy if exists rh_registros_admin_all on public.rh_registros;
drop policy if exists rh_registros_client_select on public.rh_registros;
drop policy if exists rh_registros_client_insert on public.rh_registros;
drop policy if exists rh_registros_client_update on public.rh_registros;
create policy rh_registros_admin_all on public.rh_registros for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy rh_registros_client_select on public.rh_registros for select to authenticated
  using (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());
create policy rh_registros_client_insert on public.rh_registros for insert to authenticated
  with check (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());
-- cliente pode CANCELAR (cancelado=true) mas não existe DELETE: o histórico de ponto é preservado.
create policy rh_registros_client_update on public.rh_registros for update to authenticated
  using (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido())
  with check (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());

drop policy if exists termo_admin_all on public.termo_ciencia;
drop policy if exists termo_client_select on public.termo_ciencia;
drop policy if exists termo_client_insert on public.termo_ciencia;
create policy termo_admin_all on public.termo_ciencia for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy termo_client_select on public.termo_ciencia for select to authenticated
  using (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());
create policy termo_client_insert on public.termo_ciencia for insert to authenticated
  with check (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());

grant select, insert, update, delete on public.gp_produtos to authenticated;
grant select, insert, update, delete on public.rh_colaboradores to authenticated;
grant select, insert, update on public.rh_registros to authenticated;
grant select, insert on public.termo_ciencia to authenticated;

-- 6) updated_at automático
drop trigger if exists trg_gp_produtos_updated_at on public.gp_produtos;
create trigger trg_gp_produtos_updated_at before update on public.gp_produtos
  for each row execute function public.river_touch_updated_at();
drop trigger if exists trg_rh_colaboradores_updated_at on public.rh_colaboradores;
create trigger trg_rh_colaboradores_updated_at before update on public.rh_colaboradores
  for each row execute function public.river_touch_updated_at();

-- 7) REGISTRO DE PONTO PELO TERMINAL (cartão de código de barras)
-- Usa a hora do SERVIDOR (o relógio do tablet não interfere) e alterna entrada/saída.
create or replace function public.rh_registrar_ponto(p_codigo text)
returns table (ok boolean, mensagem text, nome text, tipo text, registrado_em timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cliente uuid := public.meu_cliente_id();
  v_col public.rh_colaboradores%rowtype;
  v_ult public.rh_registros%rowtype;
  v_tipo text;
  v_agora timestamptz := now();
begin
  if v_cliente is null or not public.cliente_acesso_valido() then
    return query select false, 'Acesso não permitido.'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  select * into v_col from public.rh_colaboradores c
   where c.cliente_id = v_cliente and c.codigo = btrim(p_codigo) limit 1;
  if not found then
    return query select false, 'Cartão não encontrado.'::text, null::text, null::text, null::timestamptz;
    return;
  end if;
  if not v_col.ativo then
    return query select false, 'Colaborador inativo.'::text, v_col.nome, null::text, null::timestamptz;
    return;
  end if;

  select * into v_ult from public.rh_registros r
   where r.colaborador_id = v_col.id and r.cancelado = false
   order by r.registrado_em desc limit 1;

  -- evita leitura dupla do mesmo cartão em menos de 60 segundos
  if found and v_agora - v_ult.registrado_em < interval '60 seconds' then
    return query select false, 'Registro já efetuado há instantes.'::text, v_col.nome, v_ult.tipo, v_ult.registrado_em;
    return;
  end if;

  -- alterna: se a última foi entrada recente (< 16 h) agora é saída; senão é entrada
  if found and v_ult.tipo = 'entrada' and v_agora - v_ult.registrado_em < interval '16 hours' then
    v_tipo := 'saida';
  else
    v_tipo := 'entrada';
  end if;

  insert into public.rh_registros (cliente_id, colaborador_id, registrado_em, tipo, origem)
  values (v_cliente, v_col.id, v_agora, v_tipo, 'terminal');

  return query select true, 'Registro efetuado.'::text, v_col.nome, v_tipo, v_agora;
end;
$$;

revoke all on function public.rh_registrar_ponto(text) from public;
grant execute on function public.rh_registrar_ponto(text) to authenticated;

notify pgrst, 'reload schema';
