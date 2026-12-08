RIVER TECH CENTRAL V24 — PLANOS, FINANCEIRO E BOLETOS

ESCOPO
- Todo o controle comercial e financeiro fica na Central.
- ERP e PDV permanecem como módulos separados e independentes; nesta etapa entram no catálogo da Central sem URL de destino.
- O painel do Administrador Geral controla catálogo, planos, contrato individual, vencimento, desconto, multa, juros, tolerância, cobrança, baixa manual e boletos.
- O cliente possui o botão MINHA CONTA / FINANCEIRO e pode consultar contrato, cobranças, boleto e histórico, inclusive se o acesso aos módulos estiver vencido/restrito.
- Confirmar pagamento manualmente registra o recebimento e renova o período de acesso conforme a configuração do contrato, desde que não exista bloqueio manual administrativo.

PASSO 1 — BANCO DE DADOS
1. Abra o SQL Editor do projeto Supabase da CENTRAL (não o projeto do ERP/PDV).
2. Execute MIGRACAO_V24_COMERCIAL_FINANCEIRO.sql por inteiro.
3. Confirme que as tabelas rt_catalogo_comercial, rt_planos_comerciais, rt_plano_modulos, rt_contratos_clientes, rt_cobrancas e rt_pagamentos foram criadas.

PASSO 2 — AS AAS (AMBIENTE DE TESTES PRIMEIRO)
Configure os secrets no projeto Supabase da CENTRAL:
  ASAAS_API_KEY=chave da API Asaas
  ASAAS_API_URL=https://api-sandbox.asaas.com/v3
  ASAAS_WEBHOOK_TOKEN=token secreto aleatório forte definido por você

Para produção, altere ASAAS_API_URL para https://api.asaas.com/v3 e use a chave de produção. Não coloque essas chaves em config.js ou em qualquer arquivo público.

PASSO 3 — EDGE FUNCTION
Na pasta Central (onde está a pasta supabase), vincule o projeto se ainda não estiver vinculado e faça o deploy:
  supabase link --project-ref vdocjqaskeucnrqdobyb
  supabase functions deploy river-billing --no-verify-jwt

O arquivo supabase/config.toml já declara verify_jwt=false para esta função. A função valida manualmente o JWT nas ações administrativas e o token secreto no webhook.

A função desativa a validação JWT automática porque também recebe o webhook Asaas. As ações administrativas verificam JWT, perfil admin ativo e permissão antes de executar. O webhook verifica o cabeçalho asaas-access-token com ASAAS_WEBHOOK_TOKEN.

PASSO 4 — WEBHOOK NO ASAAS
Cadastre como URL de webhook:
  https://SEU-PROJETO.supabase.co/functions/v1/river-billing
Configure o cabeçalho secreto asaas-access-token com o mesmo valor de ASAAS_WEBHOOK_TOKEN. Selecione eventos de confirmação/recebimento e vencimento de cobrança (PAYMENT_CONFIRMED, PAYMENT_RECEIVED e PAYMENT_OVERDUE).

PASSO 5 — TESTES OBRIGATÓRIOS
1. Entre como Administrador Geral e abra Planos, módulos e preços.
2. Edite um preço, crie um plano e confira a página precos.html.
3. Abra Financeiro e configure um contrato de teste para uma empresa.
4. Gere um boleto usando credenciais sandbox e confira o PDF/linha digitável no painel do cliente.
5. Simule confirmação pelo Asaas e confira o webhook, status da cobrança e histórico.
   A criação de boleto segue POST /v3/payments com billingType=BOLETO; o acompanhamento é feito por Webhooks.
   A página pública de preços fica em Central/precos.html; conecte esse endereço ao site institucional quando desejar.
6. Teste Registrar pagamento direto sem gerar boleto.
7. Teste Confirmar pagamento em cobrança com boleto pendente: a função tenta cancelar o boleto no Asaas antes de registrar a baixa manual.
8. Verifique que o cliente bloqueado por vencimento ainda consegue entrar em financeiro.html e consultar suas cobranças.
9. Verifique que um bloqueio manual do Administrador Geral não é removido automaticamente por pagamento.

IMPORTANTE
- Não testar inicialmente com chave de produção nem com cobranças reais.
- A geração de boleto exige ASAAS_API_KEY, CPF/CNPJ do pagador (11 ou 14 dígitos), contrato ativo e valor mensal maior que zero. O e-mail de cobrança pode ser configurado ou herdado do login do cliente.
- A Central guarda o registro, PDF/link e linha digitável; a linha é consultada pelo endpoint oficial /v3/payments/{id}/identificationField. O Asaas é responsável pelo boleto bancário e liquidação.
- A baixa manual exige conferência do recebimento real pelo Administrador Geral. Se já existir boleto Asaas, o sistema tenta removê-lo no Asaas antes da baixa manual para reduzir o risco de pagamento duplicado.
- Os percentuais de multa, juros e descontos devem ser configurados conforme contrato e legislação aplicável.
- Os preços iniciais são referências editáveis; atualizar preços não altera automaticamente permissões nem limites de PDV.
- O ERP e o PDV não são incorporados a esta Central: seus endereços serão configurados nos módulos quando estiverem prontos.
