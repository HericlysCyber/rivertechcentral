/* ============================================================
   MÓDULOS "GERAR POR CÓDIGO" (CD) e "SOLICITAÇÃO DA LOJA" (SL)

   Fluxo:
   1) Colaborador digita ou lê o código de barras  -> CD.buscar()
   2) O servidor consulta o ERP (/api/produto/<codigo>)
   3) Ele confere/edita e clica "Adicionar à fila"   -> CD.adicionar()
   4) No fim, "Enviar para a loja"                   -> CD.enviar()
   5) A central abre "Solicitação da loja" e clica em imprimir; a
      solicitação abre na tela de criação já preenchida -> SL.imprimir()

   Este arquivo depende de funções do index.html:
   mostrarSecao(), restaurarFormulario() e dos <select> #layout e #tamanho.
   ============================================================ */

(function () {
  "use strict";

  const CHAMADAS = ["OFERTA", "SUPER OFERTA", "PROMOÇÃO", "IMPERDÍVEL", "PREÇO ESPECIAL", "OFERTA DO DIA"];
  const UNIDADES = ["UN", "KG", "500G", "1KG", "L", "1L", "ML", "PCT", "CX", "FD", "PAR", "DZ"];
  const CAPACIDADE_PADRAO = { P: 9, M: 2, G: 1, GG: 1, XG: 1, GH: 1, MH: 4 };

  const CHAVE_FILA = "riverFilaPlacas";
  const CHAVE_CONFIG = "riverCodigoConfig";
  const CHAVE_ORIGEM = "riverSolicitacaoOrigem";

  // ---------- utilidades ----------
  const $ = (id) => document.getElementById(id);

  function el(tag, propriedades, filhos) {
    const e = document.createElement(tag);
    Object.entries(propriedades || {}).forEach(([k, v]) => {
      if (k === "texto") e.textContent = v;
      else if (k === "classe") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    });
    (filhos || []).forEach((f) => e.appendChild(typeof f === "string" ? document.createTextNode(f) : f));
    return e;
  }

  function lerJSON(chave, padrao) {
    try {
      const v = JSON.parse(localStorage.getItem(chave) || "null");
      return v === null ? padrao : v;
    } catch (e) {
      return padrao;
    }
  }

  function gravarJSON(chave, valor) {
    try { localStorage.setItem(chave, JSON.stringify(valor)); } catch (e) { /* modo privado */ }
  }

  function mostrarMensagem(idCaixa, texto, tipo) {
    const caixa = $(idCaixa);
    if (!texto) { caixa.style.display = "none"; caixa.textContent = ""; return; }
    caixa.className = "cd-msg " + (tipo || "");
    caixa.textContent = texto;
    caixa.style.display = "block";
  }

  function vibrar() {
    if (navigator.vibrate) navigator.vibrate(80);
  }

  function preencherSelect(select, valores, valorAtual) {
    select.innerHTML = "";
    valores.forEach((v) => select.appendChild(el("option", { value: v, texto: v })));
    if (valorAtual && !valores.includes(valorAtual)) {
      // O ERP pode devolver uma unidade que não está na lista padrão.
      select.appendChild(el("option", { value: valorAtual, texto: valorAtual }));
    }
    if (valorAtual) select.value = valorAtual;
  }

  function clonarOpcoes(origemId, destinoId) {
    const origem = $(origemId);
    const destino = $(destinoId);
    destino.innerHTML = "";
    origem.querySelectorAll("optgroup, option").forEach((n) => {
      if (n.tagName === "OPTGROUP") destino.appendChild(el("optgroup", { label: n.label }));
      else {
        const opt = el("option", { value: n.value, texto: n.textContent });
        const grupo = destino.lastElementChild;
        if (n.parentElement.tagName === "OPTGROUP" && grupo && grupo.tagName === "OPTGROUP") grupo.appendChild(opt);
        else destino.appendChild(opt);
      }
    });
  }

  function nomeTamanhoCurto(t) {
    return ({ P: "P", M: "M", G: "G", GG: "GG", XG: "XG", GH: "G Horizontal", MH: "M Horizontal" })[t] || t;
  }

  // ============================================================
  // GERAR POR CÓDIGO
  // ============================================================
  const CD = {
    fila: lerJSON(CHAVE_FILA, []),
    editando: null,

    iniciar() {
      clonarOpcoes("layout", "cdLayout");
      $("cdLayout").value = "padrao";   // começa em "Padrão" (a escolha salva, se houver, vem abaixo)
      clonarOpcoes("tamanho", "cdFTamanho");
      preencherSelect($("cdFChamada"), CHAMADAS, "OFERTA");
      preencherSelect($("cdFUnidade"), UNIDADES, "UN");
      $("cdFTamanho").value = "P";

      const cfg = lerJSON(CHAVE_CONFIG, {});
      $("cdLoja").value = cfg.loja || "";
      $("cdSolicitante").value = cfg.solicitante || "";
      if (cfg.layout && $("cdLayout").querySelector(`option[value="${cfg.layout}"]`)) {
        $("cdLayout").value = cfg.layout;
      }

      ["cdLoja", "cdSolicitante", "cdLayout", "cdEmpresa"].forEach((id) =>
        $(id).addEventListener("change", () => CD.salvarConfig())
      );
      ["cdLoja", "cdSolicitante"].forEach((id) =>
        $(id).addEventListener("input", () => CD.salvarConfig())
      );

      CD.renderFila();
      CD.carregarEmpresas();
      CD.iniciarCentral();
    },

    salvarConfig() {
      gravarJSON(CHAVE_CONFIG, {
        loja: $("cdLoja").value.trim(),
        solicitante: $("cdSolicitante").value.trim(),
        layout: $("cdLayout").value,
        empresa: $("cdEmpresa").value,
      });
    },

    // ---------- empresas (cada uma com o seu ERP) ----------
    empresas: [],

    async carregarEmpresas() {
      const select = $("cdEmpresa");
      const escolhida = select.value || lerJSON(CHAVE_CONFIG, {}).empresa || "";

      try {
        const r = await fetch("/api/erp-empresas");
        const j = await r.json();
        CD.empresas = j.empresas || [];
      } catch (e) {
        CD.empresas = [];
      }

      select.innerHTML = "";

      if (!CD.empresas.length) {
        select.appendChild(el("option", { value: "", texto: "Nenhum ERP cadastrado — preencher manualmente" }));
        return;
      }

      if (CD.empresas.length > 1) {
        select.appendChild(el("option", { value: "", texto: "Escolha a empresa…" }));
      }
      CD.empresas.forEach((e) => select.appendChild(el("option", { value: e.id, texto: e.empresa })));

      if (CD.empresas.some((e) => e.id === escolhida)) select.value = escolhida;
      else select.value = CD.empresas.length === 1 ? CD.empresas[0].id : "";
    },

    nomeEmpresaEscolhida() {
      const e = CD.empresas.find((x) => x.id === $("cdEmpresa").value);
      return e ? e.empresa : "";
    },

    aba(nome) {
      const camera = nome === "camera";
      $("cdAbaDigitar").classList.toggle("ativo", !camera);
      $("cdAbaCamera").classList.toggle("ativo", camera);
      $("cdPainelDigitar").style.display = camera ? "none" : "block";
      $("cdPainelCamera").style.display = camera ? "block" : "none";
      if (!camera) CD.pararCamera();
    },

    // ---------- integração com a Central (login do cliente) ----------
    // A Central abre este módulo num iframe e envia o token do cliente por postMessage.
    // Com o token, o servidor descobre sozinho a fonte do cliente (River Tech ERP ou
    // catálogo da Central) e o seletor "Empresa / ERP" deixa de ser necessário.
    token: null,
    centralOk: false,

    async iniciarCentral() {
      try {
        const r = await fetch("/api/central-status");
        const j = await r.json();
        CD.centralOk = !!j.central;
      } catch (e) {
        CD.centralOk = false;
      }
      CD.aplicarModoCentral();
      if (window.parent === window) return; // aberto fora da Central: segue no modo antigo

      let origemPai = "";
      try { origemPai = new URL(document.referrer).origin; } catch (e) { /* sem referrer */ }

      window.addEventListener("message", (e) => {
        if (e.source !== window.parent) return;               // só aceita a janela que abriu o módulo
        if (origemPai && e.origin !== origemPai) return;       // e só da origem da Central
        const d = e.data || {};
        if (d.type !== "RIVER_CARTAZEAMENTO_AUTH") return;
        const t = String(d.accessToken || d.token || "");
        if (t.length < 20) return;
        CD.token = t;                                          // a Central renova o token sozinha
        CD.aplicarModoCentral();
      });

      try { window.parent.postMessage({ type: "RIVER_CARTAZEAMENTO_READY" }, origemPai || "*"); } catch (e) { /* ignora */ }
    },

    viaCentral() {
      return !!(CD.centralOk && CD.token);
    },

    aplicarModoCentral() {
      const bloco = $("cdBlocoEmpresa");
      if (bloco) bloco.style.display = CD.viaCentral() ? "none" : "";
    },

    textoEncontrado(j) {
      let t = "Produto encontrado";
      if (j.origem_rotulo) t += " (" + j.origem_rotulo + ")";
      t += ". ";
      if (j.origem_rotulo) {
        t += j.em_oferta
          ? "Em oferta: preço anterior e promocional preenchidos. "
          : "Sem promoção cadastrada: o preço normal foi colocado em Preço promocional. Ajuste se for o caso. ";
      }
      return t + "Confira os dados e adicione à fila.";
    },

    // ---------- busca ----------
    async buscar() {
      const codigo = $("cdCodigo").value.trim();
      if (!codigo) {
        mostrarMensagem("cdMensagem", "Digite ou leia um código.", "aviso");
        return;
      }

      const viaCentral = CD.viaCentral();

      if (!viaCentral && CD.empresas.length > 1 && !$("cdEmpresa").value) {
        mostrarMensagem("cdMensagem", "Escolha a empresa antes de buscar.", "aviso");
        $("cdEmpresa").focus();
        return;
      }

      mostrarMensagem("cdMensagem", viaCentral ? "Buscando no cadastro da sua empresa…" : "Buscando no ERP…", "");
      try {
        const empresa = viaCentral ? "" : $("cdEmpresa").value;
        const sufixo = empresa ? "?empresa=" + encodeURIComponent(empresa) : "";
        const opcoes = viaCentral ? { headers: { Authorization: "Bearer " + CD.token } } : {};
        const r = await fetch("/api/produto/" + encodeURIComponent(codigo) + sufixo, opcoes);
        const j = await r.json();

        if (r.ok) {
          CD.preencherForm(j);
          mostrarMensagem("cdMensagem", CD.textoEncontrado(j), "ok");
          return;
        }

        // Não achou / sessão expirada / ERP fora do ar: libera o preenchimento manual.
        CD.preencherForm({ codigo });
        const aviso = j.sessao
          ? "Sua sessão da Central expirou. Atualize a página (F5) para buscar automaticamente."
          : (j.erro || "Não foi possível buscar o produto.");
        mostrarMensagem("cdMensagem", aviso + " Você pode preencher os dados manualmente.", "aviso");
      } catch (e) {
        CD.preencherForm({ codigo });
        mostrarMensagem("cdMensagem", "Sem conexão com o servidor. Você pode preencher manualmente.", "erro");
      }
    },

    preencherForm(p) {
      $("cdFCodigo").value = p.codigo || "";
      $("cdFNome").value = p.nome || "";
      $("cdFObs").value = p.observacao || "";
      preencherSelect($("cdFChamada"), CHAMADAS, p.chamada || "OFERTA");
      preencherSelect($("cdFUnidade"), UNIDADES, (p.unidade || "UN").toUpperCase());
      $("cdFDe").value = p.de || "";
      $("cdFPor").value = p.por || "";
      $("cdFTamanho").value = p.tamanho || $("cdFTamanho").value || "P";
      $("cdFormProduto").style.display = "block";
      $("cdBtnAdicionar").textContent = CD.editando === null ? "+ Adicionar à fila" : "Salvar alterações";
      $("cdFNome").focus();
    },

    lerForm() {
      return {
        codigo: $("cdFCodigo").value.trim(),
        nome: $("cdFNome").value.trim(),
        observacao: $("cdFObs").value.trim(),
        chamada: $("cdFChamada").value,
        unidade: $("cdFUnidade").value,
        de: $("cdFDe").value.trim(),
        por: $("cdFPor").value.trim(),
        tamanho: $("cdFTamanho").value,
      };
    },

    limparForm() {
      CD.editando = null;
      $("cdFormProduto").style.display = "none";
      $("cdCodigo").value = "";
      mostrarMensagem("cdMensagem", "");
    },

    // ---------- fila ----------
    adicionar() {
      const item = CD.lerForm();
      if (!item.nome) {
        mostrarMensagem("cdMensagem", "Informe o nome do produto.", "aviso");
        return;
      }
      if (!item.por) {
        mostrarMensagem("cdMensagem", "Informe o preço promocional.", "aviso");
        return;
      }

      if (CD.editando !== null && CD.fila[CD.editando]) CD.fila[CD.editando] = item;
      else CD.fila.push(item);

      gravarJSON(CHAVE_FILA, CD.fila);
      CD.limparForm();
      CD.renderFila();
      mostrarMensagem("cdMensagem", "Adicionado à fila. Pode buscar o próximo produto.", "ok");
      vibrar();
      $("cdCodigo").focus();
    },

    editarItem(indice) {
      const item = CD.fila[indice];
      if (!item) return;
      CD.editando = indice;
      CD.aba("digitar");
      $("cdCodigo").value = item.codigo || "";
      CD.preencherForm(item);
      mostrarMensagem("cdMensagem", "Editando um item da fila.", "");
    },

    removerItem(indice) {
      CD.fila.splice(indice, 1);
      if (CD.editando === indice) CD.limparForm();
      gravarJSON(CHAVE_FILA, CD.fila);
      CD.renderFila();
    },

    renderFila() {
      const caixa = $("cdFila");
      caixa.innerHTML = "";
      $("cdContadorFila").textContent = CD.fila.length + (CD.fila.length === 1 ? " item" : " itens");

      if (!CD.fila.length) {
        caixa.appendChild(el("div", { classe: "cd-vazio", texto: "Nenhuma placa na fila ainda." }));
      }

      CD.fila.forEach((item, i) => {
        const preco = item.por ? "R$ " + item.por : "sem preço";
        caixa.appendChild(
          el("div", { classe: "cd-item" }, [
            el("div", {}, [
              el("strong", { texto: item.nome }),
              el("small", { texto: `${preco} · ${nomeTamanhoCurto(item.tamanho)}${item.codigo ? " · cód. " + item.codigo : ""}` }),
            ]),
            el("div", { classe: "cd-item-acoes" }, [
              el("button", { type: "button", texto: "Editar", onclick: () => CD.editarItem(i) }),
              el("button", { type: "button", classe: "perigo", texto: "Remover", onclick: () => CD.removerItem(i) }),
            ]),
          ])
        );
      });

      $("cdBtnEnviar").disabled = !CD.fila.length;
    },

    // ---------- envio ----------
    async enviar() {
      const loja = $("cdLoja").value.trim();
      if (!loja) {
        mostrarMensagem("cdMensagemEnvio", "Informe a loja antes de enviar.", "aviso");
        $("cdLoja").focus();
        return;
      }
      if (!CD.fila.length) return;

      const botao = $("cdBtnEnviar");
      botao.disabled = true;
      mostrarMensagem("cdMensagemEnvio", "Enviando…", "");

      try {
        const r = await fetch("/api/solicitacoes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            loja,
            empresa: CD.nomeEmpresaEscolhida(),
            solicitante: $("cdSolicitante").value.trim(),
            layout: $("cdLayout").value,
            itens: CD.fila,
          }),
        });
        const j = await r.json();

        if (!r.ok) throw new Error(j.erro || "Não foi possível enviar.");

        const total = CD.fila.length;
        CD.fila = [];
        gravarJSON(CHAVE_FILA, CD.fila);
        CD.renderFila();
        mostrarMensagem("cdMensagemEnvio", `Solicitação enviada para a loja (${total} item(ns)).`, "ok");
        vibrar();
      } catch (e) {
        // A fila NÃO é apagada: nada se perde se o envio falhar.
        mostrarMensagem("cdMensagemEnvio", (e.message || "Falha no envio.") + " Sua fila continua salva.", "erro");
      } finally {
        botao.disabled = !CD.fila.length;
      }
    },

    // ---------- câmera ----------
    _stream: null,
    _timer: null,
    _leitorFallback: null,
    _lendo: false,

    alternarCamera() {
      if (CD._stream || CD._leitorFallback) CD.pararCamera();
      else CD.iniciarCamera();
    },

    async iniciarCamera() {
      mostrarMensagem("cdMensagem", "");

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        mostrarMensagem(
          "cdMensagem",
          "Este navegador não liberou a câmera. No celular a página precisa abrir por HTTPS. Use a aba “Digitar código”.",
          "erro"
        );
        return;
      }

      CD._lendo = false;
      $("cdBtnCamera").textContent = "Desligar câmera";
      $("cdCameraVazia").style.display = "none";

      // 1) Leitor nativo do navegador (Chrome/Android).
      if ("BarcodeDetector" in window) {
        try {
          const suportados = await window.BarcodeDetector.getSupportedFormats();
          const formatos = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"].filter((f) =>
            suportados.includes(f)
          );
          const detector = new window.BarcodeDetector(formatos.length ? { formats: formatos } : undefined);

          CD._stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
            audio: false,
          });

          const video = $("cdVideo");
          video.srcObject = CD._stream;
          await video.play();
          video.style.display = "block";

          CD._timer = setInterval(async () => {
            if (CD._lendo || video.readyState < 2) return;
            try {
              const achados = await detector.detect(video);
              if (achados.length) CD._aoLer(achados[0].rawValue);
            } catch (e) { /* quadro sem código: continua */ }
          }, 300);
          return;
        } catch (e) {
          CD.pararCamera(true);
          if (e && e.name === "NotAllowedError") {
            mostrarMensagem("cdMensagem", "Permita o acesso à câmera no navegador e tente de novo.", "erro");
            return;
          }
          // qualquer outro erro: tenta o leitor alternativo abaixo
        }
      }

      // 2) Leitor alternativo (iPhone/Safari e outros): biblioteca html5-qrcode.
      try {
        await CD._carregarBibliotecaFallback();
        $("cdBtnCamera").textContent = "Desligar câmera";
        $("cdCameraVazia").style.display = "none";
        CD._leitorFallback = new window.Html5Qrcode("cdLeitorFallback");
        await CD._leitorFallback.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 280, height: 140 } },
          (texto) => CD._aoLer(texto),
          () => {}
        );
      } catch (e) {
        CD.pararCamera();
        mostrarMensagem(
          "cdMensagem",
          "Não foi possível abrir a câmera. Verifique a permissão e se a página está em HTTPS. Use “Digitar código” enquanto isso.",
          "erro"
        );
      }
    },

    _carregarBibliotecaFallback() {
      if (window.Html5Qrcode) return Promise.resolve();
      return new Promise((resolver, rejeitar) => {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js";
        s.onload = resolver;
        s.onerror = () => rejeitar(new Error("biblioteca não carregou"));
        document.head.appendChild(s);
      });
    },

    _aoLer(texto) {
      if (CD._lendo) return;
      CD._lendo = true;
      vibrar();
      $("cdCodigo").value = String(texto || "").trim();
      CD.pararCamera();
      CD.aba("digitar");
      CD.buscar();
    },

    pararCamera(silencioso) {
      if (CD._timer) { clearInterval(CD._timer); CD._timer = null; }

      if (CD._stream) {
        CD._stream.getTracks().forEach((t) => t.stop());
        CD._stream = null;
      }

      const video = $("cdVideo");
      if (video) { video.pause(); video.srcObject = null; video.style.display = "none"; }

      if (CD._leitorFallback) {
        const leitor = CD._leitorFallback;
        CD._leitorFallback = null;
        leitor.stop().then(() => leitor.clear()).catch(() => {});
      }

      if (!silencioso) {
        $("cdBtnCamera").textContent = "Ligar câmera";
        $("cdCameraVazia").style.display = "flex";
      }
    },
  };

  // ============================================================
  // SOLICITAÇÃO DA LOJA
  // ============================================================
  const SL = {
    cache: [],
    capacidade: CAPACIDADE_PADRAO,
    _atualizador: null,

    async carregar() {
      const status = $("slFiltroStatus").value;
      const loja = $("slFiltroLoja").value.trim();
      const parametros = new URLSearchParams({ status });
      if (loja) parametros.set("loja", loja);

      $("slStatusCarga").textContent = "Carregando…";

      try {
        const r = await fetch("/api/solicitacoes?" + parametros.toString());
        const j = await r.json();
        if (!r.ok) throw new Error(j.erro || "Não foi possível carregar.");

        SL.cache = j.solicitacoes || [];
        SL.capacidade = j.capacidade || CAPACIDADE_PADRAO;
        SL.renderizar();
        $("slStatusCarga").textContent = "Atualizado " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      } catch (e) {
        $("slStatusCarga").textContent = "Erro";
        const lista = $("slLista");
        lista.innerHTML = "";
        lista.appendChild(el("div", { classe: "cd-msg erro", texto: e.message || "Erro ao carregar as solicitações." }));
      }
    },

    // Agrupa os itens por tamanho e divide em lotes que cabem em uma folha.
    lotes(solicitacao) {
      const porTamanho = {};
      (solicitacao.itens || []).forEach((item, indice) => {
        const t = item.tamanho || "P";
        (porTamanho[t] = porTamanho[t] || []).push(indice);
      });

      const resultado = [];
      Object.keys(porTamanho).forEach((tamanho) => {
        const cap = SL.capacidade[tamanho] || 1;
        const indices = porTamanho[tamanho];
        for (let i = 0; i < indices.length; i += cap) {
          resultado.push({ tamanho, indices: indices.slice(i, i + cap) });
        }
      });
      return resultado;
    },

    renderizar() {
      const lista = $("slLista");
      lista.innerHTML = "";

      if (!SL.cache.length) {
        lista.appendChild(el("div", { classe: "cd-vazio", texto: "Nenhuma solicitação encontrada." }));
        return;
      }

      SL.cache.forEach((sol) => {
        const data = sol.criado_em ? new Date(sol.criado_em).toLocaleString("pt-BR") : "";
        const quemSolicitou = sol.solicitante ? " · " + sol.solicitante : "";
        const itens = sol.itens || [];

        const cartao = el("div", { classe: "sl-card" });

        cartao.appendChild(
          el("div", { classe: "sl-card-cab" }, [
            el("div", {}, [
              el("strong", { texto: sol.loja || "(sem loja)" }),
              el("small", { texto: `${sol.empresa ? sol.empresa + " · " : ""}${data}${quemSolicitou} · ${itens.length} item(ns)` }),
            ]),
            el("span", { classe: "sl-badge " + (sol.status || "pendente"), texto: (sol.status || "pendente").toUpperCase() }),
          ])
        );

        const ul = el("ul", { classe: "sl-itens" });
        itens.forEach((item) => {
          ul.appendChild(
            el("li", {}, [
              el("span", {}, [el("span", { classe: "sl-tam", texto: nomeTamanhoCurto(item.tamanho) }), item.nome || ""]),
              el("span", { texto: item.por ? "R$ " + item.por : "—" }),
            ])
          );
        });
        cartao.appendChild(ul);

        if (sol.status === "pendente") {
          const caixaLotes = el("div", { classe: "sl-lotes" });
          SL.lotes(sol).forEach((lote, n) => {
            const rotulo = `🖨️ Imprimir ${nomeTamanhoCurto(lote.tamanho)} (${lote.indices.length} placa${lote.indices.length > 1 ? "s" : ""})`;
            caixaLotes.appendChild(
              el("button", { type: "button", classe: "sl-btn", texto: rotulo, onclick: () => SL.imprimir(sol.id, n) })
            );
          });
          cartao.appendChild(caixaLotes);
        }

        const rodape = el("div", { classe: "sl-rodape-card" });
        if (sol.status === "pendente") {
          rodape.appendChild(el("button", { type: "button", classe: "sl-btn sl-btn-claro", texto: "Marcar como impresso", onclick: () => SL.mudarStatus(sol.id, "impresso") }));
          rodape.appendChild(el("button", { type: "button", classe: "sl-btn sl-btn-claro", texto: "Cancelar solicitação", onclick: () => SL.mudarStatus(sol.id, "cancelado", true) }));
        } else {
          rodape.appendChild(el("button", { type: "button", classe: "sl-btn sl-btn-claro", texto: "Voltar para pendente", onclick: () => SL.mudarStatus(sol.id, "pendente") }));
        }
        cartao.appendChild(rodape);

        lista.appendChild(cartao);
      });
    },

    // Abre um lote na tela de criação, já preenchida, para editar ou imprimir.
    imprimir(idSolicitacao, numeroLote) {
      const sol = SL.cache.find((s) => s.id === idSolicitacao);
      if (!sol) return;

      const lote = SL.lotes(sol)[numeroLote];
      if (!lote) return;

      const produtos = lote.indices.map((i) => {
        const item = sol.itens[i];
        return {
          nome: item.nome || "",
          observacao: item.observacao || "",
          chamada: item.chamada || "OFERTA",
          unidade: item.unidade || "UN",
          de: item.de || "",
          por: item.por || "",
        };
      });

      sessionStorage.setItem(
        "riverCartazeamentoDados",
        JSON.stringify({ produtos, tamanho: lote.tamanho, layout: sol.layout || "padrao" })
      );
      sessionStorage.removeItem("riverCartazeamentoEdicao");
      sessionStorage.setItem(CHAVE_ORIGEM, JSON.stringify({ id: sol.id, loja: sol.loja }));

      // funções do index.html
      window.restaurarFormulario();
      window.mostrarSecao("criar");
      SL.mostrarOrigem();
      window.scrollTo({ top: 0, behavior: "smooth" });
    },

    async mudarStatus(id, status, confirmar) {
      if (confirmar && !window.confirm("Cancelar esta solicitação?")) return;
      try {
        const r = await fetch(`/api/solicitacoes/${encodeURIComponent(id)}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.erro || "Não foi possível atualizar.");
        SL.carregar();
        return true;
      } catch (e) {
        window.alert(e.message || "Falha ao atualizar a solicitação.");
        return false;
      }
    },

    // ----- aviso na tela de criação -----
    mostrarOrigem() {
      let origem = null;
      try { origem = JSON.parse(sessionStorage.getItem(CHAVE_ORIGEM) || "null"); } catch (e) { /* ignora */ }
      const banner = $("origemSolicitacao");
      if (!origem) { banner.style.display = "none"; return; }
      $("origemTexto").textContent = `Placas da solicitação da loja ${origem.loja || ""}. Confira, edite se precisar e clique em “Gerar e revisar”.`;
      banner.style.display = "flex";
    },

    fecharOrigem() {
      sessionStorage.removeItem(CHAVE_ORIGEM);
      $("origemSolicitacao").style.display = "none";
    },

    async marcarOrigemImpressa() {
      let origem = null;
      try { origem = JSON.parse(sessionStorage.getItem(CHAVE_ORIGEM) || "null"); } catch (e) { /* ignora */ }
      if (!origem) return;
      const ok = await SL.mudarStatus(origem.id, "impresso");
      if (ok) SL.fecharOrigem();
    },

    // atualiza sozinho enquanto a aba está aberta
    ligarAtualizacaoAutomatica() {
      if (SL._atualizador) return;
      SL._atualizador = setInterval(() => {
        const visivel = $("secaoSolicitacao").style.display === "block";
        if (visivel && !document.hidden) SL.carregar();
      }, 30000);
    },
  };

  // ============================================================
  // INTEGRAÇÃO COM A NAVEGAÇÃO DO index.html
  // ============================================================
  const mostrarSecaoOriginal = window.mostrarSecao;
  window.mostrarSecao = function (nome) {
    mostrarSecaoOriginal(nome);
    if (nome !== "codigo") CD.pararCamera();
    if (nome === "codigo") CD.carregarEmpresas();
    if (nome === "solicitacao") SL.carregar();
  };

  window.CD = CD;
  window.SL = SL;

  CD.iniciar();
  SL.mostrarOrigem();
  SL.ligarAtualizacaoAutomatica();
})();
