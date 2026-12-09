-- River Tech Central V25.3 — base segura para integrações externas do Dashboard
-- Esta migração NÃO altera dashboard_integracoes_erp, dashboard_fontes ou dashboard_config.
-- A configuração API fica em tabela separada e começa em RASCUNHO, sem substituir a fonte ativa.

create table if not exists public.dashboard_api_integracoes (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  nome text not null default 'API externa',
  provedor text not null default 'GENERICO'
    check (provedor in ('GENERICO','PROTHEUS_COMPATIVEL','SIMULADOR')),
  endpoint text,
  metodo_auth text not null default 'NONE'
    check (metodo_auth in ('NONE','BEARER','API_KEY','BASIC')),
  auth_header text,
  segredo_cifrado text,
  segredo_iv text,
  segredo_salt text,
  mapeamento jsonb not null default '{}'::jsonb,
  status text not null default 'RASCUNHO'
    check (status in ('RASCUNHO','TESTE_OK','ERRO','ATIVO','DESATIVADO')),
  ultimo_teste_em timestamptz,
  ultima_mensagem text,
  ativo boolean not null default false,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint dashboard_api_integracoes_cliente_un unique(cliente_id)
);

alter table public.dashboard_api_integracoes enable row level security;
-- Sem políticas para cliente/admin via navegador. A Edge Function usa service role
-- somente após validar JWT e perfil de administrador.
revoke all on public.dashboard_api_integracoes from anon, authenticated;

comment on table public.dashboard_api_integracoes is
'Credenciais e mapeamento de API externa do Dashboard. Acesso exclusivo via Edge Function. Segredos devem ser cifrados no servidor.';
