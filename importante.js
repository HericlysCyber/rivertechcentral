/* IMPORTANTE — guia de uso da plataforma e Termo de ciência e responsabilidade (Central do cliente) */
(function(){
  const VERSAO_TERMO="2.0";
  const RADIO_VERSAO="radio-musica-1.0";
  const btn=document.getElementById("btnImportante");
  if(!btn)return;


  /* ---------- Aviso de direitos autorais musicais (Rádio Indoor) ---------- */
  function avisoDireitosHTML(){
    return `<div class="dir-aviso">
      <div class="dir-head"><div class="dir-ico">⚖️</div><div><small>AVISO IMPORTANTE</small><b>Direitos autorais e execução de músicas no estabelecimento</b></div></div>
      <div class="dir-body">
        <p class="dir-destaque">A autorização para utilizar músicas na sua loja é de total e exclusiva responsabilidade do CONTRATANTE, e não da CONTRATADA (River Tech).</p>
        <p>O Rádio Indoor é uma ferramenta tecnológica de reprodução de áudio e de anúncios. A River Tech não concede, não intermedia e não garante licenças ou autorizações para a execução pública de obras musicais e fonogramas.</p>
        <p>Ao reproduzir músicas em ambiente comercial, o CONTRATANTE declara estar ciente de que:</p>
        <ol>
          <li>a execução de música em estabelecimento comercial é considerada <b>execução pública</b> e depende de autorização prévia e expressa dos titulares, normalmente obtida por meio do <b>ECAD</b>;</li>
          <li>cabe <b>exclusivamente ao CONTRATANTE</b> obter as licenças, regularizar-se e pagar os direitos autorais devidos;</li>
          <li>assinaturas de serviços de streaming para uso pessoal normalmente <b>não autorizam o uso comercial</b>; confira a licença da fonte de cada conteúdo;</li>
          <li>o conteúdo reproduzido (músicas, locuções e anúncios) é escolhido e inserido pelo CONTRATANTE, que responde por ele;</li>
          <li>a River Tech <b>não responde</b> por cobranças, multas, indenizações, notificações ou ações decorrentes de execução musical sem autorização.</li>
        </ol>
        <div class="dir-base">Base legal: Lei nº 9.610/1998 (Lei de Direitos Autorais), art. 68 e seguintes; arrecadação e distribuição de direitos de execução pública pelo ECAD (arts. 98 e 99). Para regularizar, consulte o ECAD (ecad.org.br) ou seu advogado.</div>
      </div>
    </div>`;
  }

  /* ---------- Guia estruturado em passos (usado por PDV e ERP) ---------- */
  // Para preencher: acrescente itens em "passos" ({t:"título do passo", d:"explicação"}).
  function guiaPassos({serve="",passos=[],dicas=[],aviso=""}){
    const lista=passos.length
      ?`<ol class="imp-passos">${passos.map(p=>`<li><b>${p.t}</b>${p.d?`<div>${p.d}</div>`:""}</li>`).join("")}</ol>`
      :`<div class="imp-nota"><b>Passo a passo em elaboração.</b> Este guia será publicado aqui em breve. Enquanto isso, fale com a River Tech para receber orientação de uso.</div>`;
    return `${serve?`<h4>Para que serve</h4><p>${serve}</p>`:""}
      <h4>Passo a passo</h4>${lista}
      ${dicas.length?`<h4>Dicas</h4><ul>${dicas.map(d=>`<li>${d}</li>`).join("")}</ul>`:""}
      ${aviso?`<div class="imp-aviso">${aviso}</div>`:""}`;
  }

  const GUIAS=[
    {id:"inicio",titulo:"Primeiros passos",html:`
      <h4>O que é a Central</h4>
      <p>A Central de Sistemas reúne, em um só lugar, os sistemas da River Tech contratados pela sua empresa. Cada sistema é um <b>módulo</b>.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Entre com o e-mail e a senha da sua empresa.</li>
        <li>Na tela inicial, clique no cartão do módulo que deseja usar. Cartões marcados como <b>Não disponível</b> não estão liberados para a sua conta.</li>
        <li>Dentro de cada módulo, use <b>← Voltar para a Central</b> para retornar.</li>
        <li>Ao terminar, clique em <b>Sair</b>, principalmente em computadores compartilhados.</li>
      </ol>
      <h4>Seu acesso</h4>
      <p>O aviso no topo da Central mostra se você está em período de teste ou com contrato ativo e quantos dias restam. Ao fim do período o acesso é bloqueado até a renovação.</p>
      <div class="imp-aviso"><b>Atenção:</b> a senha é pessoal. Não compartilhe com pessoas que não devem ter acesso aos dados da empresa.</div>`},
    {id:"cartazeamento",titulo:"🏷️ Cartazeamento",html:`
      <h4>Para que serve</h4><p>Criar placas de preço e de promoção prontas para imprimir.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Abra o módulo e escolha o modelo (layout) da placa.</li>
        <li>Preencha o produto, o preço e as demais informações da placa.</li>
        <li>Confira a pré-visualização e gere o PDF para imprimir.</li>
        <li>Para reaproveitar um modelo próprio, personalize o layout no editor e salve: ele fica disponível só para a sua empresa e pode ser atualizado ou excluído depois.</li>
      </ol>
      <div class="imp-aviso"><b>Atenção:</b> confira preço e validade antes de imprimir. As informações das placas são de responsabilidade da empresa.</div>`},
    {id:"radio",titulo:"📻 Rádio Indoor",html:`
      ${avisoDireitosHTML()}
      <h4>Para que serve</h4><p>Áudio ambiente e anúncios para o interior da loja.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Clique no cartão <b>Rádio Indoor</b>: ele abre em uma nova aba. No primeiro acesso, o aviso acima é exibido e a sua ciência é registrada.</li>
        <li>Use as opções da própria tela para escolher o conteúdo e os anúncios que serão reproduzidos.</li>
        <li>Mantenha a aba aberta no computador que toca na loja.</li>
      </ol>
      <div class="imp-nota">Para configurações específicas da sua loja, fale com a River Tech.</div>`},
    {id:"river-music",titulo:"🎵 River Music",html:`
      <h4>Para que serve</h4><p>Pesquisar músicas em bibliotecas abertas e verificar a licença para uso comercial.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Digite o nome, o artista ou o estilo e pesquise.</li>
        <li>Ouça a prévia e veja a <b>fonte</b>, a <b>licença</b> e a <b>classificação</b> de cada faixa.</li>
        <li>Para baixar, confirme quando o sistema avisar que a situação da licença exige atenção (classificações 🔴 e ⚪).</li>
      </ol>
      <div class="imp-aviso"><b>Atenção:</b> a classificação é uma orientação, não uma análise jurídica. A responsabilidade pelo uso da música é da empresa.</div>`},
    {id:"jornal",titulo:"📰 Jornal de Ofertas",html:`
      <h4>Para que serve</h4><p>Montar encartes promocionais em folhas A4 para imprimir ou salvar em PDF.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Na aba <b>Criar Jornal</b>, escolha quantos itens por folha (6, 9, 12 ou 16). O contador mostra o limite; ao encher a folha, uma nova é criada automaticamente.</li>
        <li>Preencha o título, a <b>cor do tema</b>, as datas de validade e o aviso. Envie a <b>imagem do cabeçalho</b> e, se quiser, o <b>banner do rodapé</b>.</li>
        <li>Clique em <b>+ Adicionar item</b> e informe nome, preço “de” (riscado), preço atual, UN ou KG e a imagem do produto.</li>
        <li>Clique em <b>Salvar encarte</b>. Para imprimir, use <b>Imprimir / Salvar PDF</b>.</li>
        <li>Na aba <b>Jornais</b>, encontre seus encartes por mês e use <b>Abrir</b>, <b>Duplicar</b> ou <b>Excluir</b>.</li>
      </ol>
      <h4>Dica de impressão</h4>
      <p>Na janela de impressão do navegador, escolha <b>Margens: Nenhuma</b> e ative <b>Gráficos de segundo plano</b> para as cores saírem corretas. Para PDF, selecione “Salvar como PDF”.</p>
      <div class="imp-aviso"><b>Atenção:</b> use imagens que a empresa tenha direito de usar e confira preços e datas antes de divulgar.</div>`},
    {id:"dashboard",titulo:"📊 Dashboard",html:`
      <h4>Para que serve</h4><p>Ver os principais indicadores da empresa (faturamento, vendas, ticket médio, clientes, produtos e categorias) em uma única tela.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Escolha o <b>período</b> (7, 30 ou 90 dias).</li>
        <li>No modo <b>Demonstração</b>, o painel mostra dados de exemplo.</li>
        <li>No modo <b>API JSON</b>, informe o endereço do sistema da empresa e clique em <b>Atualizar</b>. A conexão com o sistema comercial é configurada junto com a River Tech.</li>
      </ol>
      <div class="imp-nota">Os números exibidos vêm do sistema da empresa; a River Tech não altera esses dados.</div>`},
    {id:"chat-bot",titulo:"🤖 Chat Bot",html:`
      <h4>Para que serve</h4><p>Montar o primeiro atendimento automático: mensagem inicial, menu de opções e respostas.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Defina o nome do atendimento, a mensagem inicial e a mensagem fora do horário.</li>
        <li>Cadastre as opções do menu, com as palavras-chave e as respostas.</li>
        <li>Informe o horário de atendimento e teste tudo na <b>prévia</b>.</li>
      </ol>
      <div class="imp-nota">Nesta etapa o módulo permite montar e testar o fluxo. A conexão com o WhatsApp é uma etapa seguinte, feita com a River Tech.</div>`},
    {id:"gestao-produtos",titulo:"📦 Gestão de Produtos",html:`
      <h4>Para que serve</h4><p>Controlar a validade dos produtos e saber, todos os dias, o que vence primeiro.</p>
      <h4>Como usar</h4>
      <ol>
        <li>Na aba <b>Cadastro</b>, informe <b>código</b>, <b>descrição</b>, <b>quantidade</b> e <b>validade</b> e clique em <b>Adicionar produto</b>. Com leitor de código de barras, leia o código e aperte Enter.</li>
        <li>Se já tiver uma planilha, exporte como CSV e use <b>Importar planilha</b>.</li>
        <li>Na aba <b>Gestão</b>, veja os produtos do mais crítico ao menos crítico, com o prazo (“faltam X dias” ou “vencido há X dias”).</li>
        <li>Altere a <b>quantidade</b> direto na tabela (salva ao sair do campo) e use <b>Dar baixa</b> para remover um lote.</li>
        <li>Clique nos quadros <b>Vencidos</b>, <b>Críticos</b>, <b>Atenção</b> e <b>Em dia</b> para filtrar. Ajuste os prazos de “crítico” e “atenção” se precisar.</li>
      </ol>
      <div class="imp-aviso"><b>Atenção:</b> é uma ferramenta de apoio. Ela não substitui a conferência física nas prateleiras e no estoque.</div>`},
    {id:"controle-rh",titulo:"🕒 Controle RH",html:`
      <h4>Para que serve</h4><p>Controlar as horas dos colaboradores com registro de ponto por cartão de código de barras.</p>
      <h4>Como usar</h4>
      <ol>
        <li>No primeiro acesso, crie o <b>PIN</b> do Controle RH (4 a 8 números). Depois, o PIN é pedido sempre que o módulo for aberto e após 15 minutos sem uso. Para trocar, use a aba <b>Colaboradores</b>, em “Segurança”.</li>
        <li>Na aba <b>Colaboradores</b>, cadastre cada pessoa (nome, código do cartão, cargo e jornada diária). Use <b>Gerar código</b> para criar um código único.</li>
        <li>Clique em <b>Cartão</b> para visualizar e imprimir o cartão com código de barras (ou imprima todos de uma vez).</li>
        <li>No computador ou tablet fixo da empresa, abra o <b>terminal de ponto</b> pelo endereço exibido no topo do módulo (botão “Abrir terminal de ponto” ou o endereço para copiar). No tablet, basta abrir esse endereço e deixá-lo na tela, sem precisar do PIN. Com um leitor de código de barras, o colaborador passa o cartão: o sistema registra o nome e a hora e alterna entre <b>entrada</b> e <b>saída</b>.</li>
        <li>Na aba <b>Acompanhamento</b>, escolha o mês e veja horas trabalhadas, esperadas, saldo e pendências de cada colaborador.</li>
        <li>Se alguém esquecer de registrar, use a aba <b>Ajustes</b>: informe a data, a hora, o tipo e a <b>observação obrigatória</b>. O registro fica identificado como “Manual”.</li>
        <li>Para desfazer um registro errado, clique no ✕ e informe o motivo. Nada é apagado: o histórico fica guardado.</li>
      </ol>
      <h4>Cuidados</h4>
      <ul>
        <li>A hora do registro é a do servidor, não a do tablet.</li>
        <li>Cartão perdido? Edite o colaborador e gere um novo código: o cartão antigo deixa de funcionar.</li>
        <li>Deixe o terminal em tela cheia (F11, ou “Adicionar à tela inicial” no tablet). A área do gestor só abre com o PIN. Não compartilhe o PIN com os colaboradores.</li>
        <li>Esqueceu o PIN? Fale com a River Tech para redefinir.</li>
      </ul>
      <div class="imp-aviso"><b>Atenção:</b> este módulo é um controle interno de horas. Consulte seu contador ou assessoria jurídica sobre as exigências legais de registro de ponto aplicáveis à sua empresa.</div>`},
    {id:"pdv",titulo:"🧾 PDV",html:guiaPassos({
      serve:"Frente de caixa para registrar as vendas da loja. O operador utiliza seu próprio acesso e trabalha no PDV autorizado para a empresa.",
      passos:[
        {t:"1. Prepare o ambiente no ERP",d:"Antes de iniciar as vendas, o Administrador ERP deve conferir se os produtos estão cadastrados com código ou código de barras, descrição, preço de venda e situação ativa. Também deve verificar se o PDV foi criado e está ativo dentro do limite contratado."},
        {t:"2. Entre no PDV",d:"Na Central, abra o cartão <b>PDV</b> e entre com o usuário e a senha fornecidos pela empresa. Cada operador deve utilizar seu próprio acesso. Selecione ou confirme o caixa/terminal correspondente, quando solicitado."},
        {t:"3. Abra o caixa",d:"Se não houver um caixa aberto para a operação, informe o <b>valor inicial</b> (fundo de troco) e confirme a abertura. Confira o valor físico colocado no caixa antes de começar. As vendas ficam vinculadas ao caixa aberto."},
        {t:"4. Inclua os produtos na venda",d:"Leia o código de barras com o leitor ou digite o código do produto no campo de busca. O produto identificado é incluído no carrinho. Confira a descrição, o preço e a quantidade; repita o procedimento para os demais itens."},
        {t:"5. Confira o carrinho",d:"Antes de receber o pagamento, revise todos os itens, quantidades e valores. Se houver divergência, corrija o item no carrinho antes de finalizar. Em caso de produto não encontrado ou preço incorreto, solicite a conferência do cadastro no ERP."},
        {t:"6. Receba o pagamento e finalize",d:"Clique em <b>Finalizar venda</b>, escolha a forma de pagamento e informe os dados solicitados. Quando a venda for paga com mais de uma forma, distribua os valores entre elas e confira se a soma corresponde ao total. Confirme a finalização e aguarde a mensagem de sucesso; somente então considere a venda concluída."},
        {t:"7. Continue as vendas",d:"Após a confirmação, o sistema registra a venda e libera o PDV para a próxima operação. As movimentações ficam associadas à empresa, ao terminal e ao caixa correspondente."},
        {t:"8. Confira e feche o caixa",d:"Ao encerrar o expediente, confira as movimentações e conte o dinheiro existente. Utilize a opção de fechamento, informe o <b>valor contado</b> e registre uma observação quando necessário. Revise os valores antes de confirmar o fechamento."}
      ],
      dicas:[
        "O leitor de código de barras funciona como entrada de teclado: mantenha o campo de busca pronto para receber a leitura.",
        "É possível concluir uma venda utilizando mais de uma forma de pagamento, conforme as formas habilitadas para a empresa.",
        "Cada PDV/caixa deve ser operado com o usuário autorizado. Não compartilhe senhas nem utilize o caixa de outro operador sem autorização.",
        "Se uma venda não apresentar confirmação de sucesso, confira a situação antes de tentar lançá-la novamente, para evitar duplicidade."
      ],
      aviso:"<b>Atenção:</b> confira produtos, preços, quantidades e pagamentos antes de finalizar. A configuração fiscal e a emissão de documentos fiscais dependem da habilitação e integração correspondentes e devem ser validadas com o contador. Não considere uma venda concluída sem a confirmação do sistema."
    })},
    {id:"erp",titulo:"🏢 ERP",html:guiaPassos({
      serve:"Sistema de gestão da empresa. Centraliza os cadastros e controles administrativos que dão suporte à operação dos PDVs, respeitando os módulos e permissões liberados no contrato.",
      passos:[
        {t:"1. Entenda os acessos e as responsabilidades",d:"O <b>Administrador Geral da River Tech</b> realiza a configuração comercial inicial: cadastro da empresa, contrato, plano, módulos liberados e limite de PDVs. O <b>Administrador ERP</b> administra somente a própria empresa. Os usuários de PDV acessam apenas as funções autorizadas para sua operação."},
        {t:"2. Acesse o ERP",d:"Entre na Central de Sistemas e abra o cartão <b>ERP</b>. Utilize as credenciais da empresa. No primeiro acesso, confira os dados cadastrais e as informações da empresa disponíveis no painel."},
        {t:"3. Confira o plano e os módulos liberados",d:"Verifique quais módulos estão disponíveis para a empresa e quais permissões foram concedidas. O limite de PDVs é definido pelo Administrador Geral na configuração do contrato; não é um número fixo que o sistema deve presumir apenas pelo nome do plano."},
        {t:"4. Cadastre e organize os produtos",d:"No módulo de produtos, cadastre ou revise os itens utilizados pela empresa. Confira principalmente <b>código</b>, <b>código de barras</b>, <b>nome</b>, <b>preço de venda</b> e situação ativa. Mantenha os dados atualizados para que o operador consiga localizar os produtos no PDV."},
        {t:"5. Configure os PDVs da empresa",d:"Na área de gerenciamento de PDVs, o Administrador ERP pode cadastrar os terminais necessários até o limite contratado, conferir sua identificação e situação e administrar os bloqueios individuais disponíveis. Se o limite for atingido, solicite ao Administrador Geral a revisão da configuração contratual."},
        {t:"6. Prepare os usuários",d:"Crie ou mantenha os acessos de acordo com os perfis disponíveis no sistema. Reserve o perfil de administrador para quem gerencia a empresa e utilize o acesso de PDV para os operadores de caixa. Cada pessoa deve usar suas próprias credenciais."},
        {t:"7. Registre compras e receba mercadorias",d:"Quando a rotina de compras por XML estiver disponível para a empresa, acesse a importação, selecione o arquivo XML da nota e confira os dados identificados, o fornecedor, os produtos, as quantidades e os valores. Corrija ou associe os itens quando necessário e só então confirme o recebimento."},
        {t:"8. Confira os efeitos do recebimento",d:"Após confirmar o recebimento da compra, confira os lançamentos gerados no sistema, incluindo a movimentação de entrada e a conta a pagar correspondente, quando aplicável. Verifique vencimento, valor e fornecedor antes de prosseguir com o controle financeiro."},
        {t:"9. Acompanhe a operação integrada",d:"Utilize os módulos liberados para manter os cadastros e controles da empresa atualizados. As vendas realizadas nos PDVs alimentam os registros operacionais do sistema, permitindo que a administração acompanhe a movimentação dentro da própria empresa."},
        {t:"10. Encerre sua sessão com segurança",d:"Ao terminar, saia do sistema, principalmente em computadores compartilhados. Revise periodicamente os usuários, permissões e a situação dos PDVs e bloqueie acessos que não devam mais ser utilizados."}
      ],
      dicas:[
        "Mantenha o cadastro de produtos e os preços revisados antes de liberar um item para venda no PDV.",
        "O Administrador ERP não administra outras empresas: os dados e as operações são isolados por empresa.",
        "O limite de PDVs é configurado pelo Administrador Geral e pode ser ajustado administrativamente, inclusive em situações de teste.",
        "Na importação de XML, confira cuidadosamente os itens e valores antes de confirmar o recebimento, pois essa etapa pode gerar movimentação de estoque e obrigação financeira.",
        "Libere para cada usuário somente as funções necessárias ao seu trabalho."
      ],
      aviso:"<b>Atenção:</b> o ERP e o PDV são sistemas de gestão e operação; a empresa é responsável pela conferência dos dados lançados, documentos fiscais, tributos e rotinas contábeis. Valide a configuração fiscal e financeira com o contador. Os recursos exibidos dependem dos módulos efetivamente liberados e das configurações do contrato."
    })},
    {id:"termo",titulo:"Termo de ciência",termo:true}
  ];

  const TERMO=`
    <p><b>TERMO DE CIÊNCIA E RESPONSABILIDADE — PLATAFORMA RIVER TECH (versão ${VERSAO_TERMO})</b></p>
    <p>Ao utilizar a Central de Sistemas River Tech, o CLIENTE (CONTRATANTE) declara estar ciente e de acordo com o seguinte:</p>
    <p><b>1. Acesso e credenciais.</b> O acesso é pessoal e confidencial. O CLIENTE responde pelos usuários que utilizam sua conta e por todas as atividades realizadas com ela, e deve comunicar imediatamente qualquer uso indevido.</p>
    <p><b>2. Uso adequado.</b> A plataforma deve ser usada conforme o contrato e a finalidade de cada módulo. É proibido tentar acessar dados de outros clientes, burlar bloqueios ou usar a plataforma para fins ilícitos.</p>
    <p><b>3. Informações inseridas.</b> O CLIENTE é responsável pela veracidade, atualização e licitude de tudo o que inserir (produtos, preços, validades, imagens, textos, músicas, anúncios e dados de colaboradores), inclusive pelos direitos de uso de imagens, marcas e conteúdos.</p>
    <p><b>4. Ofertas e preços.</b> Preços, condições e prazos divulgados em encartes, placas e demais materiais são de responsabilidade do CLIENTE, que deve conferi-los antes de imprimir ou publicar.</p>
    <p><b>5. Gestão de Produtos.</b> O módulo é uma ferramenta de apoio ao controle de validade e não substitui a conferência física. A retirada de produtos vencidos ou impróprios é responsabilidade do CLIENTE, conforme a legislação sanitária e de defesa do consumidor aplicáveis.</p>
    <p><b>6. Controle RH e dados pessoais.</b> O CLIENTE é o responsável (controlador) pelos dados pessoais de seus colaboradores inseridos na plataforma e deve informá-los, ter base legal para o tratamento e observar a Lei Geral de Proteção de Dados (LGPD) e a legislação trabalhista. O módulo é um controle interno de horas e não garante, por si só, o atendimento às exigências legais de registro de ponto (como a Portaria MTP nº 671/2021); o CLIENTE deve avaliar essa adequação com seu contador ou assessoria jurídica.</p>
    <p><b>7. Rádio Indoor, River Music e direitos musicais.</b> A autorização para a execução pública de músicas no estabelecimento, incluindo a obtenção de licenças e o pagamento de direitos autorais (ECAD e demais titulares), é de total e exclusiva responsabilidade do CLIENTE, e não da River Tech, que apenas fornece a ferramenta tecnológica. A classificação de licenças do River Music é meramente orientativa e não substitui análise jurídica. A River Tech não responde por cobranças, multas, indenizações ou ações decorrentes de execução musical sem autorização.</p>
    <p><b>8. PDV e ERP.</b> São ferramentas de gestão e operação. A parametrização, o cadastro de produtos e preços, a emissão de documentos fiscais, a apuração e o recolhimento de tributos são responsabilidade do CLIENTE, com apoio de seu contador. Os dados lançados nesses módulos são de responsabilidade do CLIENTE.</p>
    <p><b>9. Dashboard e integrações.</b> Os dados exibidos vêm dos sistemas do CLIENTE. A River Tech não responde pela exatidão da fonte. Endereços e chaves de acesso de integração devem ser mantidos sob guarda do CLIENTE.</p>
    <p><b>10. Chat Bot e mensageria.</b> O CLIENTE responde pelo conteúdo das mensagens, pelo consentimento dos contatos e pelo cumprimento das políticas do provedor de mensagens utilizado.</p>
    <p><b>11. Privacidade.</b> O tratamento de dados pessoais pela River Tech segue a Política de Privacidade, disponível na própria plataforma, que o CLIENTE declara ter lido.</p>
    <p><b>12. Disponibilidade e cópias.</b> Os serviços podem sofrer interrupções para manutenção ou por fatores externos. Recomenda-se manter cópias das informações importantes (por exemplo, exportando planilhas e relatórios).</p>
    <p><b>13. Período de acesso.</b> O acesso depende de período de teste ou contrato ativo e é bloqueado ao término ou em caso de bloqueio administrativo.</p>
    <p><b>14. Registro do aceite.</b> A data, a hora e o nome do responsável informado abaixo ficam registrados como comprovação desta ciência.</p>`;

  /* ---------- janela ---------- */
  const overlay=document.createElement("div");
  overlay.className="imp-overlay";overlay.hidden=true;
  overlay.setAttribute("role","dialog");overlay.setAttribute("aria-modal","true");overlay.setAttribute("aria-label","IMPORTANTE");
  overlay.innerHTML=`<div class="imp-modal">
    <nav class="imp-nav" id="impNav"><h3>COMO USAR A PLATAFORMA</h3></nav>
    <div class="imp-body"><div class="imp-head"><h2 id="impTitulo"></h2><button type="button" class="imp-close" id="impClose" aria-label="Fechar">×</button></div><div class="imp-content" id="impContent"></div></div>
  </div>`;
  document.body.appendChild(overlay);
  const nav=overlay.querySelector("#impNav"), titulo=overlay.querySelector("#impTitulo"), conteudo=overlay.querySelector("#impContent");

  GUIAS.forEach((g,i)=>{
    if(g.termo){const s=document.createElement("div");s.className="sep";nav.appendChild(s);}
    const b=document.createElement("button");b.type="button";b.textContent=g.titulo;b.dataset.id=g.id;
    b.onclick=()=>mostrar(g.id);nav.appendChild(b);
  });
  const bp=document.createElement("button");bp.type="button";bp.textContent="Política de Privacidade ↗";
  bp.onclick=()=>window.open("privacidade.html","_blank","noopener");nav.appendChild(bp);

  let aceite=null; // {nome_responsavel, aceito_em}
  let clienteId=null;
  const esc=v=>String(v).replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));

  async function obterCliente(){
    if(clienteId)return clienteId;
    const {data}=await supabaseClient.rpc("verificar_acesso_cliente");
    const a=Array.isArray(data)?data[0]:data;
    clienteId=a?.cliente_id||null;return clienteId;
  }

  async function consultarAceite(){
    try{
      const {data:{session}}=await supabaseClient.auth.getSession();
      if(!session)return;
      const {data,error}=await supabaseClient.from("termo_ciencia").select("nome_responsavel,aceito_em").eq("versao",VERSAO_TERMO).limit(1);
      if(error)return; // migração V21 ainda não executada: não mostra alerta
      aceite=data?.[0]||null;
      btn.classList.toggle("pendente",!aceite);
    }catch(e){}
  }

  function renderTermo(){
    const ok=aceite?`<div class="imp-ok">✔ Ciência registrada por ${esc(aceite.nome_responsavel)} em ${aceite.aceito_em?new Date(aceite.aceito_em).toLocaleString("pt-BR"):"data registrada"}.</div>`:"";
    conteudo.innerHTML=`<h4>Leia com atenção</h4><div class="imp-termo">${TERMO}</div>${ok||`
      <div class="imp-aceite">
        <label><input type="checkbox" id="impCheck"> Li e estou ciente do Termo de ciência e responsabilidade acima.</label>
        <input type="text" id="impNome" placeholder="Nome completo do responsável" maxlength="120" aria-label="Nome completo do responsável">
        <div><button type="button" class="primary-btn" id="impAceitar">Registrar minha ciência</button></div>
        <div id="impMsg" class="rt-msg" aria-live="polite"></div>
      </div>`}`;
    const bt=conteudo.querySelector("#impAceitar");
    if(bt)bt.onclick=async()=>{
      const msg=conteudo.querySelector("#impMsg"),nome=conteudo.querySelector("#impNome").value.trim();
      if(!conteudo.querySelector("#impCheck").checked){msg.className="rt-msg err";msg.textContent="Marque a caixa para confirmar a leitura.";return;}
      if(nome.length<5){msg.className="rt-msg err";msg.textContent="Informe o nome completo do responsável.";return;}
      bt.disabled=true;
      const cid=await obterCliente();
      const {error}=await supabaseClient.from("termo_ciencia").insert({cliente_id:cid,versao:VERSAO_TERMO,nome_responsavel:nome,user_agent:navigator.userAgent.slice(0,250)});
      bt.disabled=false;
      if(error&&error.code!=="23505"){console.error(error);msg.className="rt-msg err";msg.textContent="Não foi possível registrar agora. Tente novamente ou fale com a River Tech.";return;}
      await consultarAceite();renderTermo();
    };
  }

  function mostrar(id){
    const g=GUIAS.find(x=>x.id===id)||GUIAS[0];
    nav.querySelectorAll("button").forEach(b=>b.classList.toggle("on",b.dataset.id===g.id));
    titulo.textContent=g.titulo;
    if(g.termo)renderTermo();else conteudo.innerHTML=g.html;
    conteudo.scrollTop=0;
  }

  function abrir(){overlay.hidden=false;mostrar(aceite?"inicio":"inicio");overlay.querySelector("#impClose").focus();}
  function fechar(){overlay.hidden=true;btn.focus();}
  btn.addEventListener("click",abrir);
  overlay.querySelector("#impClose").onclick=fechar;
  overlay.addEventListener("click",e=>{if(e.target===overlay)fechar();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!overlay.hidden)fechar();});


  /* ---------- Rádio Indoor: aviso de direitos musicais no primeiro acesso ---------- */
  let radioOk=null; // null = ainda não sabemos
  async function consultarRadio(){
    try{
      const {data:{session}}=await supabaseClient.auth.getSession();
      if(!session)return;
      const {data,error}=await supabaseClient.from("termo_ciencia").select("id").eq("versao",RADIO_VERSAO).limit(1);
      if(error)return;
      radioOk=!!(data&&data.length);
    }catch(e){}
  }
  function abrirAvisoRadio(href){
    const ov=document.createElement("div");
    ov.className="imp-overlay";ov.setAttribute("role","dialog");ov.setAttribute("aria-modal","true");
    ov.innerHTML=`<div class="rad-modal">
      <div class="rad-scroll">${avisoDireitosHTML()}</div>
      <div class="imp-aceite rad-aceite">
        <label><input type="checkbox" id="radCheck"> Li e estou ciente de que a autorização para utilização das músicas na minha loja é de minha total responsabilidade, e não da River Tech.</label>
        <input type="text" id="radNome" placeholder="Nome completo do responsável" maxlength="120" aria-label="Nome completo do responsável" value="${esc(aceite?aceite.nome_responsavel:"")}">
        <div id="radMsg" class="rt-msg" aria-live="polite"></div>
        <div class="rad-btns"><button type="button" class="ghost-btn" id="radNao">Cancelar</button><button type="button" class="primary-btn" id="radSim">Li e estou ciente — abrir Rádio Indoor</button></div>
      </div></div>`;
    document.body.appendChild(ov);
    const fechar=()=>ov.remove();
    ov.querySelector("#radNao").onclick=fechar;
    ov.addEventListener("click",e=>{if(e.target===ov)fechar();});
    ov.querySelector("#radSim").onclick=async()=>{
      const msg=ov.querySelector("#radMsg"),nome=ov.querySelector("#radNome").value.trim();
      if(!ov.querySelector("#radCheck").checked){msg.className="rt-msg err";msg.textContent="Marque a caixa para confirmar a ciência.";return;}
      if(nome.length<5){msg.className="rt-msg err";msg.textContent="Informe o nome completo do responsável.";return;}
      const w=window.open("about:blank","_blank"); // abre já, dentro do clique, para não ser bloqueado
      try{
        const cid=await obterCliente();
        const {error}=await supabaseClient.from("termo_ciencia").insert({cliente_id:cid,versao:RADIO_VERSAO,nome_responsavel:nome,user_agent:navigator.userAgent.slice(0,250)});
        if(!error||error.code==="23505")radioOk=true; else console.error(error);
      }catch(e){console.error(e);}
      if(w){w.opener=null;w.location.href=href;}else window.open(href,"_blank","noopener");
      fechar();
    };
  }
  const gridEl=document.getElementById("grid");
  if(gridEl)gridEl.addEventListener("click",e=>{
    const a=e.target.closest('a.module[data-slug="radio"]');
    if(!a||radioOk===true)return;
    e.preventDefault();abrirAvisoRadio(a.href);
  });

  consultarAceite();
  consultarRadio();
})();
