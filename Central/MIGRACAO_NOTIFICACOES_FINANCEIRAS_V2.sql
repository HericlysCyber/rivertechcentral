-- ============================================================
-- RIVER TECH CENTRAL — SINO E LEITURA DE NOTIFICAÇÕES (V2)
-- Executar uma única vez no projeto Supabase da CENTRAL.
-- Incremental: preserva as notificações já existentes.
-- ============================================================

alter table public.rt_notificacoes
  add column if not exists lida_em timestamptz;

create index if not exists rt_notificacoes_nao_lidas_idx
  on public.rt_notificacoes (criada_em desc)
  where lida_em is null;

-- Somente administradores ativos podem marcar notificações como lidas.
drop policy if exists rt_notificacoes_admin_update on public.rt_notificacoes;
create policy rt_notificacoes_admin_update
  on public.rt_notificacoes
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- A leitura continua protegida pelas políticas SELECT já existentes.
-- Nenhuma política INSERT/DELETE é criada para usuários autenticados.
