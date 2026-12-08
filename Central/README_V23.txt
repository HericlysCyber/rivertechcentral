RIVER TECH CENTRAL — V23

NÃO HÁ MIGRAÇÃO NOVA NESTA VERSÃO (usa a tabela termo_ciencia da V21).

NOVO
1) Controle RH — Espelho de horas
   * Botão "Espelho de horas (PDF)": abre a impressão com o espelho (1 página A4 por colaborador). Escolha "Salvar como PDF".
   * Botão "Exportar CSV": planilha para Excel (separador ;).
   * Sem colaborador selecionado: gera de todos. Com colaborador selecionado: só dele.
   * Tem campos de assinatura (colaborador e responsável) e a nota de que é controle interno.
2) Rádio Indoor — aviso de direitos autorais musicais
   * Primeiro acesso ao Rádio Indoor: aviso formal com checkbox + nome do responsável. A ciência é registrada
     (termo_ciencia, versão "radio-musica-1.0"). Nos acessos seguintes abre direto.
   * O mesmo aviso aparece no guia do Rádio Indoor (aba IMPORTANTE).
3) IMPORTANTE
   * Termo de ciência atualizado para a versão 2.0 (novas cláusulas: direitos musicais, PDV/ERP, privacidade).
     Quem aceitou a 1.0 volta a ver o ponto vermelho até aceitar a 2.0.
   * Entradas "PDV" e "ERP" prontas, com "Passo a passo em elaboração".
     Para preencher: em importante.js, procure {id:"pdv"... e {id:"erp"... e acrescente itens em  passos:[{t:"Título", d:"Explicação"}].
   * Link "Política de Privacidade".
4) Política de Privacidade: privacidade.html (link nos rodapés do login e da Central).
   Preencha os dados da empresa em legal-config.js (o que faltar aparece em amarelo na página).
5) app.js: cada cartão passou a ter data-slug (necessário para o aviso do Rádio Indoor).

COMO APLICAR
Copie os arquivos para a pasta Central e abra com Ctrl+F5.
Arquivos: rh.html, rh.js, central-extra.css, importante.js, app.js, index.html, login.html, privacidade.html, legal-config.js

OBSERVAÇÕES
* Contrato: modelo editável criado à parte (documento). Revisar com advogado antes de usar.
* Política de Privacidade: afirma que registros de acesso são guardados por 6 meses (Marco Civil, art. 15).
  Confirme com o seu provedor de infraestrutura se essa retenção é de fato mantida.
