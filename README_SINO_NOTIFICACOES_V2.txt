RIVER TECH CENTRAL — SINO DE NOTIFICAÇÕES V2

O que esta atualização acrescenta:
- Sino no cabeçalho administrativo com contador de notificações não lidas.
- Atualização automática do contador a cada 60 segundos enquanto o painel estiver aberto.
- Clique no sino abre a área Notificações.
- Possibilidade de marcar uma notificação individual como lida.
- Ação para marcar todas como lidas.
- O estado de leitura fica salvo no banco (lida_em), não apenas no navegador.

INSTALAÇÃO SEGURA
1. Faça backup dos arquivos atuais da Central.
2. No Supabase do projeto CENTRAL (vdocjqaskeucnrqdobyb), abra SQL Editor.
3. Execute somente MIGRACAO_NOTIFICACOES_FINANCEIRAS_V2.sql.
   NÃO execute novamente a migração V1.
4. Publique/substitua somente estes três arquivos:
   - Central/admin.html
   - Central/admin-comercial.js
   - Central/financeiro.css
5. Atualize a Central no navegador (Ctrl+F5 no computador; no celular, feche e abra novamente ou limpe o cache do site).
6. Faça um teste: use uma notificação já existente; confirme que o contador aparece, clique no sino e marque como lida.

IMPORTANTE
- Não substituir nem publicar supabase/functions/river-billing/index.ts.
- Não executar SQL no projeto ERP/PDV ou Rádio.
- O contador é exclusivo do painel administrativo.
- A atualização automática consulta o banco a cada 60 segundos.
- O envio por e-mail permanece desativado.
- A rotina pg_cron dos lembretes continua sendo a já configurada: rt-lembretes-vencimento-diario, diariamente às 11:00 UTC (08:00 Brasília).
