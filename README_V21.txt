RIVER TECH CENTRAL — V21

NOVO
- Botão IMPORTANTE na Central do cliente (entre o nome da empresa e o Sair): guia de uso de cada módulo + Termo de ciência e responsabilidade, com registro do aceite (nome do responsável, data e hora).
- Módulo Gestão de Produtos (produtos.html): cadastro (código, descrição, quantidade, validade), importação CSV e gestão do mais crítico ao menos crítico, com quantidade editável.
- Módulo Controle RH (rh.html + rh-ponto.html): colaboradores, cartão com código de barras, terminal de ponto, acompanhamento de horas, ajustes com observação e cancelamento com motivo.
- Dashboard revisado (dashboard.html/js): validação do JSON, sem mistura com dados de exemplo, proteção contra código malicioso, chave de acesso, período enviado à API, mensagens de erro claras.

COMO APLICAR
1) Supabase > SQL Editor: execute MIGRACAO_V21_NOVOS_MODULOS.sql (depois da V17/V18).
2) Copie os arquivos da pasta Central para a sua pasta Central (substituindo index.html e dashboard.html/js).
3) No painel ADM, libere "Gestão de Produtos" e "Controle RH" para cada cliente.
4) Abra com Ctrl+F5.

ARQUIVOS
index.html (alterado), importante.js, central-extra.css, produtos.html/.js, rh.html/.js, rh-ponto.html/.js, barcode.js, dashboard.html/.js (alterados), MIGRACAO_V21_NOVOS_MODULOS.sql.
Não alterados: style.css, config.js, supabase.js, modulo-shell.js, admin.*, jornal.*.
