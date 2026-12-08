RIVER TECH CENTRAL V25.2 — INTEGRAÇÕES E FONTES DE DADOS

OBJETIVO
Centralizar no painel administrativo a seleção da fonte de dados do Dashboard e o vínculo com uma empresa do River Tech ERP. O cadastro comercial continua único na tabela clientes.

ARQUIVOS NOVOS
- admin-integrations.js: interface administrativa de integração.
- supabase/functions/dashboard-admin/index.ts: Edge Function administrativa protegida.
- MIGRACAO_V25_2_INTEGRACOES_DASHBOARD.sql: índice para garantir apenas uma fonte ativa por cliente e manutenção do RLS.

ORDEM DE IMPLANTAÇÃO
1. Faça backup do projeto e do ZIP V25.1.
2. Execute MIGRACAO_V25_2_INTEGRACOES_DASHBOARD.sql no Supabase da Central/ERP.
3. Publique a Edge Function dashboard-admin com os secrets padrão já usados pelo projeto:
   SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY.
4. Publique os arquivos da pasta Central do ZIP.
5. Entre como Administrador Geral > Integrações e fontes de dados.
6. Confira Danila Tavares e River Teste. Seus vínculos atuais devem aparecer como ERP vinculado.
7. Para um cliente novo, escolha River Tech ERP e selecione uma empresa ERP ativa e não bloqueada. A empresa não pode estar vinculada a outro cliente.

COMPORTAMENTO
- A Central mantém um único cadastro por cliente.
- O vínculo ERP só é criado quando o administrador seleciona uma empresa existente.
- Ao trocar para API ou CSV, o vínculo ERP existente é mantido historicamente, mas desativado.
- Desativar vínculo não exclui cliente nem empresa ERP.
- A tabela dashboard_integracoes_erp continua sem políticas diretas para clientes; a Edge Function usa service_role após validar perfil admin.
- dashboard_config e dashboard_fontes preservam as políticas RLS existentes.
- Dashboard do cliente passa a ler modo_dados e fonte ativa do Supabase quando houver configuração administrativa. Clientes sem configuração permanecem temporariamente compatíveis com a seleção local antiga.

LIMITAÇÕES DESTA ETAPA
- A fonte API registra endpoint HTTPS, mas autenticação por token/chave e mapeamento de payload ainda exigem etapa específica. Não inserir segredos no navegador.
- A integração River Tech ERP depende da Edge Function dashboard-erp já implantada e validada.
- A validação final exige publicar a função, executar a migração e testar no Supabase real. O ZIP não publica funções nem executa SQL automaticamente.
