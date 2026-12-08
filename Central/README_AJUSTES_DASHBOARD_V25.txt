RIVER TECH CENTRAL V25 — AJUSTES DO DASHBOARD

Arquivos alterados:
- dashboard.html: inclui o CSS complementar e ajusta os rótulos de departamentos para categorias.
- dashboard.js: preserva categoria_id/categoria IDs; implementa metas mensais, distribuição por categoria, calendário semanal, exceções, análise de desempenho, evolução e exportação CSV/impressão.
- dashboard-polish.css: refinamento visual responsivo para indicadores, tabelas, produtos, alertas, calendário e impressão.

Preservação:
- Não foram alterados arquivos do ERP, PDV, Rádio Indoor, Cartazeamento ou outras áreas da Central.
- Não foram alteradas tabelas, políticas RLS, RPCs nem funções de banco.
- A importação CSV existente foi mantida.

Dependências já existentes no Supabase:
- dashboard_metas_mensais
- dashboard_metas_categorias
- dashboard_calendario_funcionamento
- dashboard_calendario_excecoes
- dashboard-erp (Edge Function implantada no projeto Supabase)

ATENÇÃO — VALIDAÇÃO:
A Edge Function dashboard-erp não está incluída neste ZIP; ela é implantada diretamente no Supabase. A execução real com autenticação, RLS e dados do projeto só pode ser confirmada no ambiente Supabase do cliente. O código foi validado estaticamente e a sintaxe JavaScript foi verificada com node --check. Antes de publicar, testar no navegador com os clientes de teste e conferir metas, calendário, desempenho, evolução e importação.
