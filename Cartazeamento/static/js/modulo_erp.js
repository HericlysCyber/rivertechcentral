/* ============================================================
   TELA "CONEXÕES DE ERP"  (objeto global ERP)

   Serve para cadastrar, uma vez, o ERP de cada empresa. Depois o
   "Gerar por Código" escolhe a empresa e busca o produto no ERP dela.

   Segurança:
   - Só entra quem souber a senha de administrador (ADMIN_TOKEN no .env).
   - A senha fica só na aba do navegador (sessionStorage) e é enviada no
     cabeçalho X-Admin-Token em cada pedido.
   - Chave/token do ERP nunca voltam do servidor: a tela só sabe se já
     existe um salvo (campo em branco = mantém o salvo).
   ============================================================ */

(function () {
  "use strict";

  const CHAVE_SENHA = "riverAdminToken";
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

  function mensagem(idCaixa, texto, tipo) {
    const caixa = $(idCaixa);
    if (!texto) { caixa.style.display = "none"; caixa.textContent = ""; return; }
    caixa.className = "cd-msg " + (tipo || "");
    caixa.textContent = texto;
    caixa.style.display = "block";
  }

  function senha() {
    return sessionStorage.getItem(CHAVE_SENHA) || "";
  }

  // pedido ao servidor já com a senha de administrador
  async function pedir(url, metodo, corpo) {
    const r = await fetch(url, {
      method: metodo || "GET",
      headers: { "Content-Type": "application/json", "X-Admin-Token": senha() },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    let dados = {};
    try { dados = await r.json(); } catch (e) { /* resposta sem JSON */ }
    if (r.status === 401) {
      sessionStorage.removeItem(CHAVE_SENHA);
      ERP.mostrarPorta("Sessão expirada ou senha incorreta. Entre de novo.");
      throw new Error(dados.erro || "Senha incorreta.");
    }
    return { ok: r.ok, status: r.status, dados };
  }

  const CAMPOS_SUPABASE = {
    url: "erpUrlSb", tabela: "erpTabela", col_codigo: "erpColCodigo",
    col_codigo_barras: "erpColBarras", col_nome: "erpColNome",
    col_preco: "erpColPreco", col_unidade: "erpColUnidade", col_preco_de: "erpColPrecoDe",
  };

  const CAMPOS_API = {
    url: "erpApiUrl", cabecalho: "erpApiCabecalho", prefixo: "erpApiPrefixo",
    campo_nome: "erpApiNome", campo_preco: "erpApiPreco",
    campo_unidade: "erpApiUnidade", campo_preco_de: "erpApiPrecoDe",
  };

  const ERP = {
    conexoes: [],
    editandoId: null,

    // ---------- acesso ----------
    mostrarPorta(texto) {
      $("erpPorta").style.display = "block";
      $("erpAdmin").style.display = "none";
      mensagem("erpMsgPorta", texto || "", "aviso");
    },

    async entrar() {
      const digitada = $("erpSenha").value;
      if (!digitada) {
        mensagem("erpMsgPorta", "Digite a senha de administrador.", "aviso");
        return;
      }
      sessionStorage.setItem(CHAVE_SENHA, digitada);
      mensagem("erpMsgPorta", "Verificando…", "");
      try {
        const r = await pedir("/api/erp-admin/entrar", "POST", {});
        if (!r.ok) {
          sessionStorage.removeItem(CHAVE_SENHA);
          mensagem("erpMsgPorta", r.dados.erro || "Não foi possível entrar.", "erro");
          return;
        }
        $("erpSenha").value = "";
        ERP.abrirAdmin();
      } catch (e) { /* 401 já tratado em pedir() */ }
    },

    async abrirAdmin() {
      $("erpPorta").style.display = "none";
      $("erpAdmin").style.display = "grid";
      mensagem("erpMsgPorta", "");
      ERP.novo();
      await ERP.carregar();
    },

    // chamado ao abrir a aba
    aoAbrir() {
      if (senha()) ERP.abrirAdmin();
      else ERP.mostrarPorta("");
    },

    // ---------- lista ----------
    async carregar() {
      try {
        const r = await pedir("/api/erp-conexoes");
        if (!r.ok) throw new Error(r.dados.erro || "Não foi possível carregar.");
        ERP.conexoes = r.dados.conexoes || [];
        ERP.renderLista();
      } catch (e) {
        const caixa = $("erpLista");
        caixa.innerHTML = "";
        caixa.appendChild(el("div", { classe: "cd-msg erro", texto: e.message || "Erro ao carregar." }));
      }
    },

    renderLista() {
      const caixa = $("erpLista");
      caixa.innerHTML = "";
      $("erpContador").textContent = String(ERP.conexoes.length);

      if (!ERP.conexoes.length) {
        caixa.appendChild(el("div", { classe: "cd-vazio", texto: "Nenhum ERP cadastrado ainda." }));
        return;
      }

      ERP.conexoes.forEach((c) => {
        const detalhe =
          c.tipo === "supabase"
            ? `Supabase · tabela ${c.config.tabela || "?"}${c.config.url ? "" : " · mesmo Supabase do sistema"}`
            : "API · " + (c.config.url || "");
        caixa.appendChild(
          el("div", { classe: "cd-item" + (c.ativo ? "" : " erp-inativa") }, [
            el("div", {}, [
              el("strong", {}, [c.empresa, c.ativo ? "" : el("span", { classe: "erp-tag", texto: "INATIVA" })]),
              el("small", { texto: detalhe }),
            ]),
            el("div", { classe: "cd-item-acoes" }, [
              el("button", { type: "button", texto: "Editar", onclick: () => ERP.editar(c.id) }),
              el("button", { type: "button", classe: "perigo", texto: "Excluir", onclick: () => ERP.excluir(c.id) }),
            ]),
          ])
        );
      });
    },

    // ---------- formulário ----------
    mudarTipo() {
      const tipo = $("erpTipo").value;
      $("erpBlocoSupabase").style.display = tipo === "supabase" ? "block" : "none";
      $("erpBlocoApi").style.display = tipo === "api" ? "block" : "none";
    },

    novo() {
      ERP.editandoId = null;
      $("erpTituloForm").textContent = "NOVA CONEXÃO";
      $("erpEmpresa").value = "";
      $("erpTipo").value = "supabase";
      Object.values(CAMPOS_SUPABASE).concat(Object.values(CAMPOS_API)).forEach((id) => ($(id).value = ""));
      $("erpApiNome").value = "nome";
      $("erpApiPreco").value = "preco";
      $("erpApiUnidade").value = "unidade";
      $("erpChave").value = "";
      $("erpApiToken").value = "";
      $("erpChaveSalva").textContent = "";
      $("erpTokenSalvo").textContent = "";
      $("erpAtivo").checked = true;
      $("erpCodigoTeste").value = "";
      ["erpMsgEstrutura", "erpMsgTeste", "erpMsgSalvar"].forEach((id) => mensagem(id, ""));
      ERP.mudarTipo();
    },

    editar(id) {
      const c = ERP.conexoes.find((x) => x.id === id);
      if (!c) return;
      ERP.novo();
      ERP.editandoId = id;
      $("erpTituloForm").textContent = "EDITAR CONEXÃO";
      $("erpEmpresa").value = c.empresa;
      $("erpTipo").value = c.tipo;
      $("erpAtivo").checked = !!c.ativo;
      const mapa = c.tipo === "supabase" ? CAMPOS_SUPABASE : CAMPOS_API;
      Object.entries(mapa).forEach(([campo, idCampo]) => {
        $(idCampo).value = (c.config && c.config[campo]) || "";
      });
      $("erpChaveSalva").textContent = c.tem_chave ? "(já salva — deixe vazio para manter)" : "";
      $("erpTokenSalvo").textContent = c.tem_token ? "(já salvo — deixe vazio para manter)" : "";
      ERP.mudarTipo();
      window.scrollTo({ top: 0, behavior: "smooth" });
    },

    // monta o que o servidor espera a partir dos campos da tela
    lerFormulario() {
      const tipo = $("erpTipo").value;
      const mapa = tipo === "supabase" ? CAMPOS_SUPABASE : CAMPOS_API;
      const config = {};
      Object.entries(mapa).forEach(([campo, idCampo]) => {
        config[campo] = $(idCampo).value;
      });
      const segredos = tipo === "supabase" ? { chave: $("erpChave").value } : { token: $("erpApiToken").value };
      return {
        id: ERP.editandoId,
        empresa: $("erpEmpresa").value.trim(),
        tipo,
        ativo: $("erpAtivo").checked,
        config,
        segredos,
      };
    },

    // ---------- ações ----------
    async descobrir() {
      mensagem("erpMsgEstrutura", "Consultando…", "");
      try {
        const f = ERP.lerFormulario();
        const r = await pedir("/api/erp-conexoes/estrutura", "POST", {
          id: f.id,
          url: f.config.url,
          chave: f.segredos.chave,
          tabela: f.config.tabela,
        });
        if (!r.dados.ok) {
          mensagem("erpMsgEstrutura", r.dados.erro || "Não foi possível listar.", "aviso");
          return;
        }

        const listaTabelas = $("erpListaTabelas");
        const listaColunas = $("erpListaColunas");
        listaTabelas.innerHTML = "";
        listaColunas.innerHTML = "";
        (r.dados.tabelas || []).forEach((t) => listaTabelas.appendChild(el("option", { value: t })));
        (r.dados.colunas || []).forEach((c) => listaColunas.appendChild(el("option", { value: c })));

        const partes = [];
        if ((r.dados.tabelas || []).length) partes.push(`${r.dados.tabelas.length} tabela(s) encontrada(s): clique no campo "Tabela de produtos" para escolher.`);
        if ((r.dados.colunas || []).length) partes.push(`Colunas de ${f.config.tabela}: ${r.dados.colunas.join(", ")}.`);
        mensagem("erpMsgEstrutura", partes.join(" "), "ok");
      } catch (e) {
        mensagem("erpMsgEstrutura", e.message || "Falha ao consultar.", "erro");
      }
    },

    async testar() {
      const codigo = $("erpCodigoTeste").value.trim();
      if (!codigo) {
        mensagem("erpMsgTeste", "Digite um código de produto que exista nesse ERP.", "aviso");
        return;
      }
      mensagem("erpMsgTeste", "Testando…", "");
      try {
        const r = await pedir("/api/erp-conexoes/testar", "POST", { ...ERP.lerFormulario(), codigo });
        if (r.dados.ok) {
          const p = r.dados.produto;
          const preco = p.por ? "R$ " + p.por : "sem preço";
          mensagem("erpMsgTeste", `Funcionou! ${p.nome} · ${preco} · ${p.unidade}${p.de ? " · antes R$ " + p.de : ""}`, "ok");
        } else {
          mensagem("erpMsgTeste", r.dados.erro || "O teste falhou.", "erro");
        }
      } catch (e) {
        mensagem("erpMsgTeste", e.message || "Falha no teste.", "erro");
      }
    },

    async salvar() {
      const f = ERP.lerFormulario();
      if (!f.empresa) {
        mensagem("erpMsgSalvar", "Informe o nome da empresa.", "aviso");
        return;
      }
      mensagem("erpMsgSalvar", "Salvando…", "");
      try {
        const r = await pedir("/api/erp-conexoes", "POST", f);
        if (!r.ok) {
          mensagem("erpMsgSalvar", r.dados.erro || "Não foi possível salvar.", "erro");
          return;
        }
        await ERP.carregar();
        ERP.editar(r.dados.id);
        mensagem("erpMsgSalvar", "Conexão salva. Já aparece na lista de empresas do Gerar por Código.", "ok");
        if (window.CD && window.CD.carregarEmpresas) window.CD.carregarEmpresas();
      } catch (e) {
        mensagem("erpMsgSalvar", e.message || "Falha ao salvar.", "erro");
      }
    },

    async excluir(id) {
      const c = ERP.conexoes.find((x) => x.id === id);
      if (!c || !window.confirm(`Excluir a conexão de "${c.empresa}"?`)) return;
      try {
        const r = await pedir("/api/erp-conexoes/" + encodeURIComponent(id), "DELETE");
        if (!r.ok) throw new Error(r.dados.erro || "Não foi possível excluir.");
        if (ERP.editandoId === id) ERP.novo();
        await ERP.carregar();
        if (window.CD && window.CD.carregarEmpresas) window.CD.carregarEmpresas();
      } catch (e) {
        window.alert(e.message || "Falha ao excluir.");
      }
    },
  };

  // ---------- navegação ----------
  const mostrarSecaoAnterior = window.mostrarSecao;
  window.mostrarSecao = function (nome) {
    mostrarSecaoAnterior(nome);
    if (nome === "erp") ERP.aoAbrir();
  };

  window.ERP = ERP;
})();
