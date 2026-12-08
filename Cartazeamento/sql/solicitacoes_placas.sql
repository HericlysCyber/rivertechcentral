-- Cole este SQL no Supabase: menu "SQL Editor" > New query > Run.
-- Cria a tabela onde ficam as solicitações de placas enviadas pelas lojas.

create table if not exists public.solicitacoes_placas (
  id           uuid primary key default gen_random_uuid(),
  loja         text not null,
  solicitante  text,
  layout       text not null default 'padrao',
  status       text not null default 'pendente'
               check (status in ('pendente', 'impresso', 'cancelado')),
  itens        jsonb not null,
  criado_em    timestamptz not null default now(),
  impresso_em  timestamptz
);

create index if not exists solicitacoes_placas_status_data
  on public.solicitacoes_placas (status, criado_em desc);

-- SEGURANÇA
-- O app acessa o Supabase pelo servidor (Flask), com a chave guardada no .env.
-- Mantenha o RLS ligado e use no .env a chave "service_role" (somente no
-- servidor, nunca em página HTML). Com a chave "anon" e o RLS ligado, o
-- Supabase bloqueia a gravação, a menos que você crie políticas.
alter table public.solicitacoes_placas enable row level security;
