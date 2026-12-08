-- Cole este SQL no Supabase: menu "SQL Editor" > New query > Run.
-- Cria a tabela das conexões de ERP (uma por empresa) e acrescenta o campo
-- "empresa" nas solicitações. Pode rodar mais de uma vez sem problema.

create table if not exists public.erp_conexoes (
  id         uuid primary key default gen_random_uuid(),
  empresa    text not null,
  tipo       text not null check (tipo in ('supabase', 'api')),
  ativo      boolean not null default true,
  config     jsonb not null default '{}'::jsonb,   -- tabela, colunas, URL...
  segredos   jsonb not null default '{}'::jsonb,   -- chave/token do ERP
  criado_em  timestamptz not null default now()
);

-- SEGURANÇA: "segredos" guarda chaves de acesso. Com o RLS ligado e SEM
-- políticas, somente a chave service_role (usada pelo servidor Flask, no .env)
-- consegue ler esta tabela. Nunca use a chave "anon" no servidor e nunca crie
-- uma política que libere a leitura pública desta tabela.
alter table public.erp_conexoes enable row level security;

-- Empresa que fez a solicitação de placas
alter table public.solicitacoes_placas
  add column if not exists empresa text;
