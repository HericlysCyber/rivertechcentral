-- River Tech Central V25.2 — fontes administrativas do Dashboard
-- Execute no SQL Editor do projeto Supabase da Central/ERP.
-- A consulta prévia confirmou dashboard_fontes com zero registros e dashboard_config com zero registros.
-- Os dois vínculos ERP existentes serão preservados.

ALTER TABLE public.dashboard_integracoes_erp ENABLE ROW LEVEL SECURITY;

-- Uma única fonte ativa por cliente. Fontes anteriores podem continuar cadastradas como inativas.
CREATE UNIQUE INDEX IF NOT EXISTS dashboard_fontes_uma_ativa_por_cliente
ON public.dashboard_fontes (cliente_id)
WHERE ativo = TRUE;

CREATE INDEX IF NOT EXISTS idx_dashboard_fontes_cliente_ativo
ON public.dashboard_fontes (cliente_id, ativo);

-- Não criar políticas de acesso direto para clientes em dashboard_integracoes_erp.
-- A Edge Function dashboard-admin valida perfis.tipo='admin' e usa service_role.
-- dashboard_config e dashboard_fontes preservam as políticas RLS atuais.
