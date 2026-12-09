-- =========================================================
-- RIVER TECH CENTRAL V26.1 — BUSCA DE PRODUTOS INTEGRADA
-- =========================================================
-- Cria o CATÁLOGO DE PRODUTOS DA CENTRAL, usado quando o cliente NÃO usa o
-- River Tech ERP (ele já tem outro sistema e cadastra/importa os produtos aqui).
--
-- Como a busca decide de onde ler (Edge Function produto-lookup):
--   1) Cliente com vínculo ativo em dashboard_integracoes_erp  -> River Tech ERP
--      (tabelas erp_produtos / erp_ofertas da empresa vinculada)
--   2) Todos os outros                                          -> central_produtos
--
-- Pré-requisitos (já existem desde a V17/V18/V21): meu_cliente_id(),
-- cliente_acesso_valido(), is_admin(), river_touch_updated_at().
-- Pode ser executada mais de uma vez.
-- =========================================================

create table if not exists public.central_produtos (
  id                uuid primary key default gen_random_uuid(),
  cliente_id        uuid not null references public.clientes(id) on delete cascade,
  codigo            text,                       -- código interno do sistema do cliente
  codigo_barras     text,                       -- EAN/GTIN lido pela câmera ou leitor
  descricao         text not null,
  unidade           text not null default 'UN', -- UN, KG, L, CX, PCT...
  preco             numeric(12,2) check (preco is null or preco >= 0),
  preco_promocional numeric(12,2) check (preco_promocional is null or preco_promocional >= 0),
  promocao_fim      date,                       -- depois desta data a promoção é ignorada
  origem            text not null default 'MANUAL' check (origem in ('MANUAL','CSV','API')),
  ativo             boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint central_produtos_tem_codigo
    check (coalesce(btrim(codigo),'') <> '' or coalesce(btrim(codigo_barras),'') <> '')
);

-- um código (ou código de barras) não se repete dentro do mesmo cliente
create unique index if not exists uq_central_produtos_codigo
  on public.central_produtos (cliente_id, codigo)
  where codigo is not null and btrim(codigo) <> '';
create unique index if not exists uq_central_produtos_barras
  on public.central_produtos (cliente_id, codigo_barras)
  where codigo_barras is not null and btrim(codigo_barras) <> '';
create index if not exists idx_central_produtos_busca
  on public.central_produtos (cliente_id, ativo);

alter table public.central_produtos enable row level security;

drop policy if exists central_produtos_admin_all on public.central_produtos;
drop policy if exists central_produtos_client_all on public.central_produtos;
create policy central_produtos_admin_all on public.central_produtos for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy central_produtos_client_all on public.central_produtos for all to authenticated
  using (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido())
  with check (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido());

grant select, insert, update, delete on public.central_produtos to authenticated;

drop trigger if exists trg_central_produtos_updated_at on public.central_produtos;
create trigger trg_central_produtos_updated_at before update on public.central_produtos
  for each row execute function public.river_touch_updated_at();

comment on table public.central_produtos is
'Catálogo de produtos da Central para clientes que usam outro sistema. Lido pela Edge Function produto-lookup (Cartazeamento, Gestão de Produtos e Dashboard).';
