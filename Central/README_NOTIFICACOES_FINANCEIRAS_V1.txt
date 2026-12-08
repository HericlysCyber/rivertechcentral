RIVER TECH CENTRAL — NOTIFICAÇÕES FINANCEIRAS V1

BASE: V24 Comercial/Financeiro. Esta entrega é incremental. Não substitui nem altera a Edge Function river-billing, secrets Asaas, webhook, criação/cancelamento de cobranças ou regras de ativação/bloqueio.

ARQUIVOS ALTERADOS/ADICIONADOS:
- admin.html: nova aba Notificações.
- admin-comercial.js: consulta e filtros do histórico.
- financeiro.css: estilos da tela.
- MIGRACAO_NOTIFICACOES_FINANCEIRAS_V1.sql: tabela, RLS e triggers.

INSTALAÇÃO (PROJETO SUPABASE DA CENTRAL):
1. Faça backup normal do projeto antes de alterações.
2. Abra SQL Editor no projeto da Central (ref vdocjqaskeucnrqdobyb).
3. Execute o arquivo MIGRACAO_NOTIFICACOES_FINANCEIRAS_V1.sql inteiro. Ele é idempotente.
4. Publique os arquivos admin.html, admin-comercial.js e financeiro.css da pasta Central, mantendo os demais arquivos V24.
5. Entre como Administrador Geral, abra a aba Notificações e teste com uma cobrança de teste já existente/uma nova cobrança de teste. Não crie cobrança real apenas para testar.

COMPORTAMENTO:
- INSERT em rt_cobrancas registra “Cobrança gerada”.
- Mudança de status para paga registra “Pagamento confirmado”, inclusive baixa manual.
- Mudança de status para vencida registra “Cobrança vencida”.
- Dedupe por cobrança/tipo impede duplicação em reprocessamentos.
- Cliente só pode consultar suas próprias notificações pelo canal Central; Administrador pode consultar todas.
- E-mail fica fora desta etapa; nenhuma mensagem externa é enviada.
- Lembretes 5 e 1 dia: função rt_gerar_lembretes_vencimento() criada, mas NÃO agendada nesta versão. Após validar a tela, configurar Supabase Cron/pg_cron com execução diária usando contexto privilegiado.

IMPORTANTE:
Não faça deploy da função river-billing usando o ZIP V24. A versão publicada já recebeu correções posteriores e deve ser preservada.


ATUALIZAÇÃO V2: para adicionar sino e controle de leitura, siga README_SINO_NOTIFICACOES_V2.txt e execute apenas MIGRACAO_NOTIFICACOES_FINANCEIRAS_V2.sql.
