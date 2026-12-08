RIVER TECH CENTRAL — V22 (Controle RH: PIN e endereço do terminal)

NOVO
- PIN de acesso ao Controle RH: pedido sempre que o módulo é aberto e após 15 minutos sem uso.
  * Primeiro acesso: o gestor cria o PIN (4 a 8 números). Depois, troca em Colaboradores > Segurança.
  * O PIN fica criptografado no Supabase e é conferido pelo servidor. 5 erros seguidos bloqueiam por 5 minutos.
  * Nenhum dado do RH é carregado antes do PIN.
- Terminal de ponto em endereço próprio: o topo do Controle RH mostra o endereço do terminal (com botão Copiar).
  No tablet, abra apenas esse endereço. O terminal NÃO pede PIN; a área do gestor (link discreto no canto) pede.
  * Se o tablet estiver sem login, o sistema leva ao login e volta direto para o terminal.
  * Para usar um domínio diferente, acrescente em config.js (dentro de window.RIVER_CONFIG):
        terminalPontoUrl: "https://ponto.suaempresa.com.br/rh-ponto.html",
    (opcional) rhIdleMin: 15   // minutos sem uso até pedir o PIN de novo
  * No tablet: "Adicionar à tela inicial" abre o terminal em tela cheia (rh-ponto.webmanifest).

COMO APLICAR
1) Supabase > SQL Editor: execute MIGRACAO_V22_RH_PIN.sql (depois da V21).
2) Copie os arquivos da pasta Central, substituindo os atuais. Atenção: login.js e modulo-shell.js são compartilhados
   (mudança pequena: após o login, volta para a página que o usuário abriu; só para páginas de uma lista fixa).
3) Ctrl+F5.

ESQUECEU O PIN?  Veja o final do MIGRACAO_V22_RH_PIN.sql (redefinição pelo administrador).

LIMITE CONHECIDO
O PIN protege a tela do gestor. Quem usa a conta da empresa no tablet ainda acessa outros módulos por endereço direto.
Isolamento total exige um login exclusivo do terminal (só registra ponto) — etapa futura.
