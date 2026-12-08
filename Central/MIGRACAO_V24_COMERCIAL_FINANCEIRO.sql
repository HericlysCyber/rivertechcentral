-- =========================================================
-- RIVER TECH CENTRAL V24 — COMERCIAL, CONTRATOS E FINANCEIRO
-- Executar no SQL Editor do projeto Supabase da CENTRAL.
-- Pré-requisitos: migrações anteriores da Central (V6 a V23).
-- Idempotente: pode ser executada novamente.
-- =========================================================

create extension if not exists pgcrypto;

-- ERP e PDV passam a existir como módulos independentes na Central.
-- Os endereços ficam vazios até a publicação dos respectivos ambientes.
insert into public.modulos(nome,slug,descricao,icone,url,modo_acesso,ativo,ordem)
values
 ('ERP River Tech','erp','Gestão empresarial River Tech. Acesso será configurado quando o ambiente for publicado.','💼','','externo',true,9),
 ('PDV River Tech','pdv','Ponto de venda River Tech. Acesso será configurado quando o ambiente for publicado.','🛒','','externo',true,10)
on conflict(slug) do update set nome=excluded.nome,descricao=excluded.descricao,icone=excluded.icone,ordem=excluded.ordem;

-- 1) CATÁLOGO COMERCIAL: preços públicos e preços de referência.
create table if not exists public.rt_catalogo_comercial (
  id uuid primary key default gen_random_uuid(),
  modulo_id uuid references public.modulos(id) on delete set null,
  slug text not null unique,
  nome text not null,
  descricao text not null default '',
  preco_mensal_centavos bigint not null default 0 check (preco_mensal_centavos >= 0),
  tipo text not null default 'modulo' check (tipo in ('modulo','adicional')),
  ativo boolean not null default true,
  ordem integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Atualiza/cria os itens de catálogo associados aos módulos existentes.
insert into public.rt_catalogo_comercial(modulo_id,slug,nome,descricao,preco_mensal_centavos,tipo,ativo,ordem)
select m.id, m.slug, m.nome, coalesce(m.descricao,''),
       case
         when m.slug in ('erp','river-erp') then 19990
         when m.slug in ('pdv','river-pdv') then 5900
         when m.slug in ('radio','radio-indoor','radio-indoor-2') then 12900
         when m.slug like '%cartaz%' then 9900
         when m.slug like '%jornal%' then 5900
         when m.slug like '%rh%' then 7900
         when m.slug like '%produto%' or m.slug like '%validade%' then 4900
         when m.slug like '%dashboard%' then 4900
         when m.slug like '%music%' then 3900
         when m.slug like '%chat%' then 14900
         else 0
       end,
       case when m.slug in ('pdv','river-pdv') then 'adicional' else 'modulo' end,
       coalesce(m.ativo,true), coalesce(m.ordem,100)
from public.modulos m
on conflict (slug) do update set
  modulo_id=excluded.modulo_id,
  nome=excluded.nome,
  descricao=excluded.descricao,
  ordem=excluded.ordem,
  updated_at=now();

-- 2) PLANOS COMERCIAIS.
create table if not exists public.rt_planos_comerciais (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  nome text not null,
  descricao text not null default '',
  preco_mensal_centavos bigint not null default 0 check (preco_mensal_centavos >= 0),
  ativo boolean not null default true,
  destaque boolean not null default false,
  ordem integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.rt_plano_modulos (
  plano_id uuid not null references public.rt_planos_comerciais(id) on delete cascade,
  modulo_id uuid not null references public.modulos(id) on delete cascade,
  primary key(plano_id,modulo_id)
);

insert into public.rt_planos_comerciais(slug,nome,descricao,preco_mensal_centavos,ativo,destaque,ordem)
values
 ('basico','River Tech Básico','Gestão essencial para pequenos estabelecimentos.',19990,true,false,1),
 ('profissional','River Tech Profissional','Gestão ampliada para empresas em crescimento.',29990,true,true,2),
 ('premium','River Tech Premium','Recursos avançados para operações maiores.',44990,true,false,3),
 ('completo','River Tech Completo','Ecossistema River Tech com os módulos disponíveis.',69990,true,true,4),
 ('completo-plus','River Tech Completo Plus','Ecossistema completo com serviços e suporte ampliados.',89990,true,false,5)
on conflict(slug) do update set nome=excluded.nome,descricao=excluded.descricao,ordem=excluded.ordem,updated_at=now();

-- Planos iniciais: ERP e PDV estão separados na Central; os demais módulos
-- são sugestões comerciais editáveis no painel. Isso NÃO concede permissões.
insert into public.rt_plano_modulos(plano_id,modulo_id)
select p.id,m.id from public.rt_planos_comerciais p cross join public.modulos m
where (p.slug='basico' and m.slug in ('erp','pdv'))
   or (p.slug='profissional' and m.slug in ('erp','pdv','dashboard','cartazeamento','jornal'))
   or (p.slug='premium' and m.slug in ('erp','pdv','dashboard','cartazeamento','jornal','controle-rh','gestao-produtos'))
   or (p.slug in ('completo','completo-plus') and m.ativo=true)
on conflict do nothing;

-- 3) CONTRATO COMERCIAL E CONFIGURAÇÃO FINANCEIRA POR CLIENTE.
create table if not exists public.rt_contratos_clientes (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null unique references public.clientes(id) on delete cascade,
  plano_id uuid references public.rt_planos_comerciais(id) on delete set null,
  valor_mensal_centavos bigint not null default 0 check (valor_mensal_centavos >= 0),
  dia_vencimento integer not null default 10 check (dia_vencimento between 1 and 28),
  desconto_percentual numeric(6,3) not null default 0 check (desconto_percentual between 0 and 100),
  desconto_dias_antes integer not null default 0 check (desconto_dias_antes between 0 and 28),
  multa_percentual numeric(6,3) not null default 2 check (multa_percentual between 0 and 100),
  juros_mensal_percentual numeric(6,3) not null default 1 check (juros_mensal_percentual between 0 and 100),
  tolerancia_dias integer not null default 3 check (tolerancia_dias between 0 and 60),
  ativo boolean not null default true,
  renovacao_automatica_acesso boolean not null default true,
  asaas_customer_id text,
  cpf_cnpj text,
  email_cobranca text,
  telefone_cobranca text,
  observacoes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.rt_contratos_clientes
  add column if not exists cpf_cnpj text,
  add column if not exists email_cobranca text,
  add column if not exists telefone_cobranca text;

-- 4) COBRANÇAS E REGISTRO DE PAGAMENTOS.
create table if not exists public.rt_cobrancas (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  contrato_id uuid not null references public.rt_contratos_clientes(id) on delete cascade,
  referencia date not null,
  vencimento date not null,
  valor_centavos bigint not null check (valor_centavos >= 0),
  desconto_percentual numeric(6,3) not null default 0,
  desconto_dias_antes integer not null default 0,
  multa_percentual numeric(6,3) not null default 0,
  juros_mensal_percentual numeric(6,3) not null default 0,
  tolerancia_dias integer not null default 0,
  status text not null default 'pendente' check (status in ('pendente','paga','vencida','cancelada','falha')),
  provedor text not null default 'asaas',
  provedor_payment_id text,
  url_fatura text,
  url_boleto text,
  linha_digitavel text,
  descricao text not null default 'Assinatura River Tech',
  pago_em timestamptz,
  valor_pago_centavos bigint,
  forma_pagamento text,
  confirmacao_manual boolean not null default false,
  observacao_pagamento text not null default '',
  confirmado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(contrato_id,referencia)
);
create unique index if not exists rt_cobrancas_provedor_payment_uidx
  on public.rt_cobrancas(provedor,provedor_payment_id) where provedor_payment_id is not null;
create index if not exists rt_cobrancas_cliente_venc_idx on public.rt_cobrancas(cliente_id,vencimento desc);

create table if not exists public.rt_pagamentos (
  id uuid primary key default gen_random_uuid(),
  cobranca_id uuid not null references public.rt_cobrancas(id) on delete cascade,
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  valor_centavos bigint not null check (valor_centavos >= 0),
  pago_em timestamptz not null default now(),
  forma_pagamento text not null default 'manual',
  origem text not null default 'manual' check (origem in ('manual','asaas','outro')),
  referencia_externa text,
  observacao text not null default '',
  registrado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists rt_pagamentos_cliente_idx on public.rt_pagamentos(cliente_id,pago_em desc);
create unique index if not exists rt_pagamentos_ref_uidx on public.rt_pagamentos(cobranca_id,referencia_externa);

-- 5) Acesso durante tolerância financeira. A cobrança pendente mais antiga
-- define o limite de tolerância; uma cobrança futura não apaga atraso anterior.
create or replace function public.cliente_acesso_valido()
returns boolean language sql stable security definer set search_path=public as $$
  select exists (
    select 1 from public.clientes c
    where c.auth_user_id=auth.uid()
      and coalesce(c.bloqueio_manual,false)=false
      and greatest(
        c.fim_periodo,
        (select min(cb.vencimento + make_interval(days=>coalesce(ct.tolerancia_dias,0)))::timestamptz
           from public.rt_cobrancas cb
           join public.rt_contratos_clientes ct on ct.id=cb.contrato_id and ct.ativo=true
          where cb.cliente_id=c.id and cb.status in ('pendente','vencida'))
      ) > now()
  );
$$;
revoke all on function public.cliente_acesso_valido() from public;
grant execute on function public.cliente_acesso_valido() to authenticated;

create or replace function public.verificar_acesso_cliente()
returns table (
  permitido boolean, cliente_id uuid, nome text, tipo_periodo text,
  inicio_periodo timestamptz, fim_periodo timestamptz, dias_restantes integer, motivo text
)
language plpgsql security definer set search_path=public as $$
declare
  c public.clientes%rowtype;
  v_grace_until timestamptz;
  v_valid_until timestamptz;
  v_days integer;
begin
  select * into c from public.clientes where auth_user_id=auth.uid() limit 1;
  if not found then
    return query select false,null::uuid,null::text,null::text,null::timestamptz,null::timestamptz,0,'cliente_nao_encontrado'::text;
    return;
  end if;
  if coalesce(c.bloqueio_manual,false) then
    return query select false,c.id,c.nome,c.tipo_periodo,c.inicio_periodo,c.fim_periodo,0,'bloqueio_manual'::text;
    return;
  end if;

  select min(cb.vencimento + make_interval(days=>coalesce(ct.tolerancia_dias,0)))::timestamptz
    into v_grace_until
    from public.rt_cobrancas cb
    join public.rt_contratos_clientes ct on ct.id=cb.contrato_id and ct.ativo=true
   where cb.cliente_id=c.id and cb.status in ('pendente','vencida');

  v_valid_until := greatest(c.fim_periodo,v_grace_until);
  if v_valid_until is null then
    return query select false,c.id,c.nome,c.tipo_periodo,c.inicio_periodo,null::timestamptz,0,'sem_periodo'::text;
    return;
  end if;
  if v_valid_until <= now() then
    update public.clientes set ativo=false,updated_at=now() where id=c.id and ativo=true;
    if c.auth_user_id is not null then update public.perfis set ativo=false where id=c.auth_user_id; end if;
    return query select false,c.id,c.nome,c.tipo_periodo,c.inicio_periodo,v_valid_until,0,'periodo_expirado'::text;
    return;
  end if;

  -- Se o bloqueio anterior foi automático por vencimento, a tolerância vigente
  -- pode reabrir o acesso. Bloqueio manual nunca é removido por esta rotina.
  if not c.ativo then
    update public.clientes set ativo=true,updated_at=now() where id=c.id;
    if c.auth_user_id is not null then update public.perfis set ativo=true where id=c.auth_user_id; end if;
  end if;
  v_days := greatest(0,ceil(extract(epoch from (v_valid_until-now()))/86400.0))::integer;
  return query select true,c.id,c.nome,
    case when c.tipo_periodo='nenhum' and v_grace_until is not null then 'contrato' else c.tipo_periodo end,
    c.inicio_periodo,v_valid_until,v_days,'ok'::text;
end;
$$;
revoke all on function public.verificar_acesso_cliente() from public;
grant execute on function public.verificar_acesso_cliente() to authenticated;

-- 6) RLS. Cliente pode consultar SOMENTE o próprio financeiro, inclusive
-- quando estiver vencido/bloqueado, para conseguir acessar boletos e pagar.
-- O cliente não pode criar/editar cobranças ou registrar baixa.

alter table public.rt_catalogo_comercial enable row level security;
alter table public.rt_planos_comerciais enable row level security;
alter table public.rt_plano_modulos enable row level security;
alter table public.rt_contratos_clientes enable row level security;
alter table public.rt_cobrancas enable row level security;
alter table public.rt_pagamentos enable row level security;

drop policy if exists rt_catalogo_public_read on public.rt_catalogo_comercial;
create policy rt_catalogo_public_read on public.rt_catalogo_comercial for select to anon,authenticated using (ativo=true);
drop policy if exists rt_catalogo_admin_all on public.rt_catalogo_comercial;
create policy rt_catalogo_admin_all on public.rt_catalogo_comercial for all to authenticated using(public.is_admin()) with check(public.is_admin());

drop policy if exists rt_planos_public_read on public.rt_planos_comerciais;
create policy rt_planos_public_read on public.rt_planos_comerciais for select to anon,authenticated using (ativo=true);
drop policy if exists rt_planos_admin_all on public.rt_planos_comerciais;
create policy rt_planos_admin_all on public.rt_planos_comerciais for all to authenticated using(public.is_admin()) with check(public.is_admin());

drop policy if exists rt_plano_modulos_public_read on public.rt_plano_modulos;
create policy rt_plano_modulos_public_read on public.rt_plano_modulos for select to anon,authenticated using (exists(select 1 from public.rt_planos_comerciais p where p.id=plano_id and p.ativo=true));
drop policy if exists rt_plano_modulos_admin_all on public.rt_plano_modulos;
create policy rt_plano_modulos_admin_all on public.rt_plano_modulos for all to authenticated using(public.is_admin()) with check(public.is_admin());

drop policy if exists rt_contratos_admin_all on public.rt_contratos_clientes;
create policy rt_contratos_admin_all on public.rt_contratos_clientes for all to authenticated using(public.is_admin()) with check(public.is_admin());
drop policy if exists rt_contratos_cliente_select on public.rt_contratos_clientes;
create policy rt_contratos_cliente_select on public.rt_contratos_clientes for select to authenticated using(cliente_id=public.meu_cliente_id());

drop policy if exists rt_cobrancas_admin_all on public.rt_cobrancas;
create policy rt_cobrancas_admin_all on public.rt_cobrancas for all to authenticated using(public.is_admin()) with check(public.is_admin());
drop policy if exists rt_cobrancas_cliente_select on public.rt_cobrancas;
create policy rt_cobrancas_cliente_select on public.rt_cobrancas for select to authenticated using(cliente_id=public.meu_cliente_id());

drop policy if exists rt_pagamentos_admin_all on public.rt_pagamentos;
create policy rt_pagamentos_admin_all on public.rt_pagamentos for all to authenticated using(public.is_admin()) with check(public.is_admin());
drop policy if exists rt_pagamentos_cliente_select on public.rt_pagamentos;
create policy rt_pagamentos_cliente_select on public.rt_pagamentos for select to authenticated using(cliente_id=public.meu_cliente_id());

grant select on public.rt_catalogo_comercial,public.rt_planos_comerciais,public.rt_plano_modulos to anon,authenticated;
grant insert,update,delete on public.rt_catalogo_comercial,public.rt_planos_comerciais,public.rt_plano_modulos to authenticated;
grant select,insert,update,delete on public.rt_contratos_clientes,public.rt_cobrancas,public.rt_pagamentos to authenticated;

-- Renovação chamada somente pela Edge Function com service_role após webhook confirmado.
create or replace function public.rt_service_renovar_acesso(p_cliente_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.clientes%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Ação reservada ao serviço de cobrança.' using errcode='42501'; end if;
  select * into v from public.clientes where id=p_cliente_id for update;
  if not found or coalesce(v.bloqueio_manual,false) then return false; end if;
  update public.clientes set ativo=true,tipo_periodo='contrato',
    inicio_periodo=case when fim_periodo is null or fim_periodo<=now() then now() else inicio_periodo end,
    fim_periodo=greatest(coalesce(fim_periodo,now()),now()) + interval '1 month',updated_at=now()
  where id=p_cliente_id;
  if v.auth_user_id is not null then update public.perfis set ativo=true where id=v.auth_user_id; end if;
  return true;
end;
$$;
revoke all on function public.rt_service_renovar_acesso(uuid) from public,anon,authenticated;
grant execute on function public.rt_service_renovar_acesso(uuid) to service_role;

-- 7) Baixa manual segura. Apenas administrador pode confirmar.
-- A confirmação é idempotente: cobrança já paga não gera um segundo pagamento.
create or replace function public.rt_admin_confirmar_pagamento(
  p_cobranca_id uuid,
  p_valor_pago_centavos bigint,
  p_forma_pagamento text default 'transferencia',
  p_observacao text default ''
) returns public.rt_cobrancas
language plpgsql security definer set search_path=public
as $$
declare
  v_c public.rt_cobrancas%rowtype;
  v_ct public.rt_contratos_clientes%rowtype;
  v_cli public.clientes%rowtype;
begin
  if not public.is_admin() then raise exception 'Sem permissão administrativa.' using errcode='42501'; end if;
  if p_valor_pago_centavos is null or p_valor_pago_centavos<=0 then raise exception 'Informe um valor pago válido.'; end if;
  select * into v_c from public.rt_cobrancas where id=p_cobranca_id for update;
  if not found then raise exception 'Cobrança não encontrada.'; end if;
  if v_c.status='paga' then raise exception 'Esta cobrança já foi confirmada como paga.'; end if;
  if v_c.status='cancelada' then raise exception 'Não é possível confirmar uma cobrança cancelada.'; end if;
  select * into v_ct from public.rt_contratos_clientes where id=v_c.contrato_id;
  insert into public.rt_pagamentos(cobranca_id,cliente_id,valor_centavos,pago_em,forma_pagamento,origem,observacao,registrado_por)
  values(v_c.id,v_c.cliente_id,p_valor_pago_centavos,now(),coalesce(nullif(trim(p_forma_pagamento),''),'transferencia'),'manual',coalesce(p_observacao,''),auth.uid());
  update public.rt_cobrancas set status='paga',pago_em=now(),valor_pago_centavos=p_valor_pago_centavos,
    forma_pagamento=coalesce(nullif(trim(p_forma_pagamento),''),'transferencia'),confirmacao_manual=true,
    url_boleto=null,url_fatura=null,linha_digitavel=null,observacao_pagamento=coalesce(p_observacao,''),confirmado_por=auth.uid(),updated_at=now()
  where id=v_c.id returning * into v_c;

  -- Renovação do acesso somente se o contrato permitir e não houver bloqueio manual.
  if coalesce(v_ct.ativo,false) and coalesce(v_ct.renovacao_automatica_acesso,true) then
    select * into v_cli from public.clientes where id=v_c.cliente_id for update;
    if found and not coalesce(v_cli.bloqueio_manual,false) then
      update public.clientes set ativo=true,tipo_periodo='contrato',
        inicio_periodo=case when fim_periodo is null or fim_periodo<=now() then now() else inicio_periodo end,
        fim_periodo=greatest(coalesce(fim_periodo,now()),now()) + interval '1 month',updated_at=now()
      where id=v_c.cliente_id;
      if v_cli.auth_user_id is not null then update public.perfis set ativo=true where id=v_cli.auth_user_id; end if;
    end if;
  end if;
  return v_c;
end;
$$;
revoke all on function public.rt_admin_confirmar_pagamento(uuid,bigint,text,text) from public;
grant execute on function public.rt_admin_confirmar_pagamento(uuid,bigint,text,text) to authenticated;

-- 8) Registrar pagamento direto, sem boleto Asaas.
create or replace function public.rt_admin_registrar_pagamento_direto(
  p_cliente_id uuid,
  p_referencia date,
  p_vencimento date,
  p_valor_pago_centavos bigint,
  p_forma_pagamento text default 'transferencia',
  p_observacao text default ''
) returns public.rt_cobrancas
language plpgsql security definer set search_path=public
as $$
declare
  v_ct public.rt_contratos_clientes%rowtype;
  v_c public.rt_cobrancas%rowtype;
  v_cli public.clientes%rowtype;
begin
  if not public.is_admin() then raise exception 'Sem permissão administrativa.' using errcode='42501'; end if;
  if p_referencia is null then raise exception 'Informe a referência do pagamento.'; end if;
  if p_valor_pago_centavos is null or p_valor_pago_centavos<=0 then raise exception 'Informe um valor pago válido.'; end if;
  select * into v_ct from public.rt_contratos_clientes where cliente_id=p_cliente_id;
  if not found or not v_ct.ativo then raise exception 'Configure e ative o contrato financeiro do cliente antes de registrar o pagamento.'; end if;
  select * into v_c from public.rt_cobrancas where contrato_id=v_ct.id and referencia=date_trunc('month',p_referencia)::date for update;
  if found then
    if v_c.status='paga' then raise exception 'Já existe pagamento registrado para esta referência.'; end if;
    if v_c.provedor_payment_id is not null and v_c.status <> 'cancelada' then raise exception 'Já existe boleto Asaas para esta referência. Use Confirmar pagamento na cobrança existente para baixar com segurança.'; end if;
    update public.rt_cobrancas set status='paga',vencimento=coalesce(p_vencimento,vencimento),valor_centavos=p_valor_pago_centavos,
      pago_em=now(),valor_pago_centavos=p_valor_pago_centavos,forma_pagamento=coalesce(nullif(trim(p_forma_pagamento),''),'transferencia'),
      url_boleto=null,url_fatura=null,linha_digitavel=null,confirmacao_manual=true,observacao_pagamento=coalesce(p_observacao,''),confirmado_por=auth.uid(),updated_at=now()
      where id=v_c.id returning * into v_c;
  else
    insert into public.rt_cobrancas(cliente_id,contrato_id,referencia,vencimento,valor_centavos,status,provedor,descricao,pago_em,valor_pago_centavos,forma_pagamento,confirmacao_manual,observacao_pagamento,confirmado_por)
    values(p_cliente_id,v_ct.id,date_trunc('month',p_referencia)::date,coalesce(p_vencimento,p_referencia),p_valor_pago_centavos,'paga','manual','Pagamento direto River Tech',now(),p_valor_pago_centavos,coalesce(nullif(trim(p_forma_pagamento),''),'transferencia'),true,coalesce(p_observacao,''),auth.uid())
    returning * into v_c;
  end if;
  insert into public.rt_pagamentos(cobranca_id,cliente_id,valor_centavos,pago_em,forma_pagamento,origem,observacao,registrado_por)
  values(v_c.id,p_cliente_id,p_valor_pago_centavos,now(),coalesce(nullif(trim(p_forma_pagamento),''),'transferencia'),'manual',coalesce(p_observacao,''),auth.uid());
  if coalesce(v_ct.ativo,false) and coalesce(v_ct.renovacao_automatica_acesso,true) then
    select * into v_cli from public.clientes where id=p_cliente_id for update;
    if found and not coalesce(v_cli.bloqueio_manual,false) then
      update public.clientes set ativo=true,tipo_periodo='contrato',
        inicio_periodo=case when fim_periodo is null or fim_periodo<=now() then now() else inicio_periodo end,
        fim_periodo=greatest(coalesce(fim_periodo,now()),now()) + interval '1 month',updated_at=now()
      where id=p_cliente_id;
      if v_cli.auth_user_id is not null then update public.perfis set ativo=true where id=v_cli.auth_user_id; end if;
    end if;
  end if;
  return v_c;
end;
$$;
revoke all on function public.rt_admin_registrar_pagamento_direto(uuid,date,date,bigint,text,text) from public;
grant execute on function public.rt_admin_registrar_pagamento_direto(uuid,date,date,bigint,text,text) to authenticated;

-- 9) Função administrativa para marcar cobranças vencidas sem mexer nas pagas.
create or replace function public.rt_admin_atualizar_cobrancas_vencidas()
returns integer language plpgsql security definer set search_path=public as $$
declare n integer;
begin
  if not public.is_admin() then raise exception 'Sem permissão administrativa.' using errcode='42501'; end if;
  update public.rt_cobrancas set status='vencida',updated_at=now()
   where status='pendente' and vencimento < current_date;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.rt_admin_atualizar_cobrancas_vencidas() from public;
grant execute on function public.rt_admin_atualizar_cobrancas_vencidas() to authenticated;

notify pgrst,'reload schema';
