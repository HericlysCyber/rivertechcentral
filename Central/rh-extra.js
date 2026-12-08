/* River Tech Central V26 — Controle RH ampliado (abas novas).
   Funciona por cima do rh.js: acrescenta as abas Ficha, Escalas, Apuração, Ocorrências,
   Férias, Documentos e Relatórios depois que o PIN é validado.
   Depende de: supabase.js, rh-engine.js e da migração MIGRACAO_V26_2_RH_COMPLETO.sql. */
(async () => {
  const app = document.getElementById("app");
  if (!app || typeof supabaseClient === "undefined" || !window.RhEngine) return;
  const E = window.RhEngine;

  // só começa depois do PIN (o #app fica oculto até lá)
  if (app.hidden) {
    await new Promise((ok) => {
      const mo = new MutationObserver(() => { if (!app.hidden) { mo.disconnect(); ok(); } });
      mo.observe(app, { attributes: true, attributeFilter: ["hidden"] });
    });
  }

  /* ---------- cliente e utilidades ---------- */
  const { data: acessoBruto } = await supabaseClient.rpc("verificar_acesso_cliente");
  const acesso = Array.isArray(acessoBruto) ? acessoBruto[0] : acessoBruto;
  if (!acesso || !acesso.permitido) return;
  const CLIENTE = acesso.cliente_id;
  const EMPRESA = acesso.nome || "Empresa";

  const $ = (id) => document.getElementById(id);
  const esc = (v = "") => String(v ?? "").replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));
  const p2 = (n) => String(n).padStart(2, "0");
  const hojeKey = () => E.diaKey(new Date());
  const dataBR = (k) => (k ? String(k).slice(0, 10).split("-").reverse().join("/") : "—");
  const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const dowTxt = (k) => DIAS[E.paraData(k).getDay()];
  const moeda = (n) => (n === null || n === undefined || n === "") ? "—" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const fmtMin = E.fmtMin, fmtSaldo = E.fmtSaldo;
  const msg = (el, t, tipo) => { el.textContent = t || ""; el.className = "rt-msg" + (tipo ? " " + tipo : ""); };
  const erroBanco = (e) => /relation .* does not exist|column .* does not exist|schema cache|42P01|42703|PGRST/i.test((e && (e.message + (e.code || ""))) || "")
    ? "As tabelas novas ainda não existem. Execute a migração MIGRACAO_V26_2_RH_COMPLETO.sql no Supabase."
    : "Não foi possível concluir a operação.";
  const horaParaMin = (t) => { const m = String(t || "").trim().match(/^([+-]?)(\d{1,3}):([0-5]\d)$/); return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null; };
  const minParaHora = (m) => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
  const soDigitos = (v) => String(v || "").replace(/\D/g, "");
  const cpfValido = (cpf) => {
    cpf = soDigitos(cpf);
    if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
    for (const t of [9, 10]) {
      let s = 0;
      for (let i = 0; i < t; i++) s += Number(cpf[i]) * (t + 1 - i);
      const d = ((s * 10) % 11) % 10;
      if (d !== Number(cpf[t])) return false;
    }
    return true;
  };
  const cpfFmt = (v) => soDigitos(v).slice(0, 11).replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  const baixarCSV = (nome, linhas) => {
    const csv = "\ufeff" + linhas.map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  };
  const imprimirHTML = (titulo, corpo) => {
    const w = window.open("", "_blank");
    if (!w) { alert("O navegador bloqueou a janela. Permita pop-ups para imprimir."); return; }
    w.document.open();
    w.document.write(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${esc(titulo)}</title><style>
      body{font:12px Arial,sans-serif;color:#111;margin:14mm}h1{font-size:18px;margin:0}h2{font-size:14px;margin:18px 0 6px}
      .sub{color:#555;margin:2px 0 12px}table{width:100%;border-collapse:collapse;margin:6px 0}
      th,td{border:1px solid #999;padding:4px 6px;text-align:left}th{background:#e8eef8}td.n,th.n{text-align:right}
      .assin{display:flex;gap:40px;margin-top:36px}.assin div{flex:1;border-top:1px solid #000;text-align:center;padding-top:4px}
      .quebra{page-break-after:always}.neg{color:#b42318}.pos{color:#14673a}@media print{button{display:none}}
    </style><body>${corpo}<script>window.onload=()=>window.print()<\/script></body></html>`);
    w.document.close();
  };
  const paginar = async (montar, passo = 1000) => {
    const tudo = [];
    for (let de = 0; de < 50000; de += passo) {
      const { data, error } = await montar(de, de + passo - 1);
      if (error) throw error;
      tudo.push(...(data || []));
      if (!data || data.length < passo) break;
    }
    return tudo;
  };

  /* ---------- dados base ---------- */
  let colabs = [], escalas = [], feriadosCad = [];
  async function carregarBase() {
    const [c, e, f] = await Promise.all([
      supabaseClient.from("rh_colaboradores").select("*").eq("cliente_id", CLIENTE).order("nome"),
      supabaseClient.from("rh_escalas").select("*").eq("cliente_id", CLIENTE).order("nome"),
      supabaseClient.from("rh_feriados").select("*").eq("cliente_id", CLIENTE).order("data"),
    ]);
    colabs = c.data || [];
    escalas = e.data || [];
    feriadosCad = f.data || [];
    return { erro: c.error || e.error || f.error };
  }
  const ativos = () => colabs.filter((c) => c.ativo !== false);
  const nomeColab = (id) => (colabs.find((c) => c.id === id) || {}).nome || "—";
  const opcoesColab = (soAtivos = true, todos = false) =>
    (todos ? '<option value="">Todos os funcionários</option>' : "") +
    (soAtivos ? ativos() : colabs).map((c) => `<option value="${c.id}">${esc(c.nome)}${c.ativo === false ? " (inativo)" : ""}</option>`).join("");

  // carrega tudo que a apuração precisa para o período
  async function dadosPeriodo(de, ate, colabId) {
    const ini = new Date(E.paraData(E.somaDias(de, -1))); ini.setHours(0, 0, 0, 0);
    const fim = new Date(E.paraData(E.somaDias(ate, 2))); fim.setHours(0, 0, 0, 0);
    const filtro = (q) => (colabId ? q.eq("colaborador_id", colabId) : q);
    const [registros, ocorrencias, ferias, lancamentos] = await Promise.all([
      paginar((a, b) => filtro(supabaseClient.from("rh_registros").select("colaborador_id,registrado_em,tipo,cancelado").eq("cliente_id", CLIENTE)
        .gte("registrado_em", ini.toISOString()).lt("registrado_em", fim.toISOString()).order("registrado_em", { ascending: true }).range(a, b))),
      paginar((a, b) => filtro(supabaseClient.from("rh_ocorrencias").select("*").eq("cliente_id", CLIENTE).lte("data_inicio", ate).range(a, b))),
      paginar((a, b) => filtro(supabaseClient.from("rh_ferias").select("*").eq("cliente_id", CLIENTE).lte("gozo_inicio", ate).range(a, b))),
      paginar((a, b) => filtro(supabaseClient.from("rh_banco_horas").select("*").eq("cliente_id", CLIENTE).order("data", { ascending: true }).range(a, b))),
    ]);
    // ocorrências que terminam antes do período não interessam
    const ocorr = ocorrencias.filter((o) => !o.data_fim || String(o.data_fim).slice(0, 10) >= de);
    return { registros, ocorrencias: ocorr, ferias: ferias.filter((f) => f.gozo_fim && String(f.gozo_fim).slice(0, 10) >= de), lancamentos };
  }
  function apurarColab(c, de, ate, d) {
    const escala = E.escalaDoColab(c, escalas);
    const feriados = E.mapaFeriados(de, ate, feriadosCad);
    const ap = E.apurar({ colab: c, escala, de, ate, registros: d.registros.filter((r) => r.colaborador_id === c.id),
      ocorrencias: d.ocorrencias, feriados, ferias: d.ferias });
    const banco = E.bancoDeHoras(ap, d.lancamentos.filter((l) => l.colaborador_id === c.id), de, ate);
    return { ap, banco, escala };
  }

  /* ---------- abas ---------- */
  const ABAS = [
    ["ficha", "Ficha do funcionário"], ["escalas", "Escalas e feriados"], ["apuracao", "Apuração e banco de horas"],
    ["ocorr", "Ocorrências"], ["ferias", "Férias"], ["docs", "Documentos"], ["rel", "Relatórios"],
  ];
  const tabs = $("tabs");
  const painelOriginais = ["p-horas", "p-ajustes", "p-colab"];
  ABAS.forEach(([id, nome]) => {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.tab = id; b.dataset.extra = "1"; b.textContent = nome;
    tabs.appendChild(b);
    const s = document.createElement("section");
    s.className = "rt-panel"; s.id = "x-" + id; s.hidden = true;
    app.appendChild(s);
  });
  const iniciados = {};
  function abrirAba(id) {
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === id));
    painelOriginais.forEach((p) => { const el = $(p); if (el) el.hidden = true; });
    ABAS.forEach(([a]) => { $("x-" + a).hidden = a !== id; });
    if (!iniciados[id]) { iniciados[id] = true; MODULOS[id].iniciar(); }
    MODULOS[id].abrir && MODULOS[id].abrir();
  }
  tabs.querySelectorAll("button[data-extra]").forEach((b) => b.addEventListener("click", () => abrirAba(b.dataset.tab)));
  // ao voltar para as abas originais, esconde as novas
  tabs.querySelectorAll("button:not([data-extra])").forEach((b) => b.addEventListener("click", () => ABAS.forEach(([a]) => { $("x-" + a).hidden = true; })));
  const nota = document.querySelector("#p-horas .rt-note:last-of-type");
  if (nota && /ainda não são tratados/.test(nota.textContent)) {
    nota.textContent = "Horas calculadas pelos pares entrada → saída. Faltas, feriados, extras e banco de horas são apurados na aba “Apuração e banco de horas”.";
  }

  const MODULOS = {};
  window.__rhExtra = { abrirAba, apurarColab, dadosPeriodo, get colabs() { return colabs; }, get escalas() { return escalas; } };

  /* ---------- helpers de formulário ---------- */
  const campo = (rotulo, id, tag, largo) => `<div class="field${largo ? " wide" : ""}"><label for="${id}">${rotulo}</label>${tag}</div>`;
  const input = (id, tipo = "text", extra = "") => `<input id="${id}" type="${tipo}" ${extra}>`;
  const selectHtml = (id, ops, extra = "") => `<select id="${id}" ${extra}>${ops}</select>`;
  const opts = (lista) => lista.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("");

  /* =====================================================================
     FICHA DO FUNCIONÁRIO
     ===================================================================== */
  MODULOS.ficha = {
    iniciar() {
      const raiz = $("x-ficha");
      raiz.innerHTML = `
        <div class="module-card">
          <h2>Ficha completa do funcionário</h2>
          <p class="rt-note" style="margin:0 0 12px">Dados pessoais, documentos, cargo, salário, admissão e escala. Para incluir um funcionário novo, cadastre-o primeiro na aba <b>Colaboradores</b> (nome, código e cartão de ponto) e complete a ficha aqui. Informações sensíveis (CPF, salário): mantenha o PIN do RH em sigilo.</p>
          <div class="rt-toolbar"><div class="field grow"><label for="fiCol">Funcionário</label>${selectHtml("fiCol", "")}</div>
            <button type="button" class="ghost-btn" id="fiNovo">+ Cadastrar novo funcionário</button></div>
          <form id="fiForm" class="rt-form" autocomplete="off">
            ${campo("Cargo", "fiCargo", input("fiCargo", "text", 'maxlength="80"'))}
            ${campo("Tipo de contrato", "fiContrato", selectHtml("fiContrato", opts([["clt", "CLT"], ["temporario", "Temporário"], ["estagio", "Estágio"], ["aprendiz", "Jovem aprendiz"], ["pj", "PJ"], ["outro", "Outro"]])))}
            ${campo("Data de admissão", "fiAdmissao", input("fiAdmissao", "date"))}
            ${campo("Data de desligamento", "fiDemissao", input("fiDemissao", "date"))}
            ${campo("Salário base (R$)", "fiSalario", input("fiSalario", "text", 'inputmode="decimal" placeholder="0,00"'))}
            ${campo("Escala de trabalho", "fiEscala", selectHtml("fiEscala", ""))}
            ${campo("CPF", "fiCpf", input("fiCpf", "text", 'inputmode="numeric" maxlength="14" placeholder="000.000.000-00"'))}
            ${campo("RG", "fiRg", input("fiRg", "text", 'maxlength="30"'))}
            ${campo("Data de nascimento", "fiNasc", input("fiNasc", "date"))}
            ${campo("Telefone", "fiTel", input("fiTel", "text", 'inputmode="tel" maxlength="20"'))}
            ${campo("E-mail", "fiEmail", input("fiEmail", "email", 'maxlength="120"'))}
            ${campo("Endereço", "fiEnd", input("fiEnd", "text", 'maxlength="200"'), true)}
            ${campo("Observações", "fiObs", input("fiObs", "text", 'maxlength="300"'), true)}
            <div class="field"><button class="primary-btn" type="submit" id="fiSalvar">Salvar ficha</button></div>
          </form>
          <div id="fiMsg" class="rt-msg" aria-live="polite"></div>
        </div>
        <div class="module-card" style="margin-top:16px">
          <h2>Quadro de funcionários</h2>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Nome</th><th>Cargo</th><th>Admissão</th><th>Contrato</th><th>Escala</th><th>Salário</th><th>Situação</th></tr></thead><tbody id="fiLista"></tbody></table></div>
        </div>`;
      $("fiCpf").addEventListener("input", () => { $("fiCpf").value = cpfFmt($("fiCpf").value); });
      $("fiCol").addEventListener("change", () => this.preencher());
      $("fiNovo").onclick = () => { const b = tabs.querySelector('button[data-tab="colab"]'); if (b) b.click(); };
      $("fiForm").addEventListener("submit", (e) => { e.preventDefault(); this.salvar(); });
    },
    async abrir() {
      await carregarBase();
      const atual = $("fiCol").value;
      $("fiCol").innerHTML = opcoesColab(false);
      if (colabs.some((c) => c.id === atual)) $("fiCol").value = atual;
      $("fiEscala").innerHTML = '<option value="">Sem escala (padrão seg–sex)</option>' + escalas.filter((s) => s.ativo !== false).map((s) => `<option value="${s.id}">${esc(s.nome)}</option>`).join("");
      this.preencher();
      this.lista();
    },
    preencher() {
      const c = colabs.find((x) => x.id === $("fiCol").value);
      const f = (id, v) => { $(id).value = v ?? ""; };
      if (!c) { $("fiForm").reset(); return; }
      f("fiCargo", c.cargo); f("fiContrato", c.tipo_contrato || "clt"); f("fiAdmissao", (c.data_admissao || "").slice(0, 10));
      f("fiDemissao", (c.data_demissao || "").slice(0, 10)); f("fiSalario", c.salario_base != null ? String(c.salario_base).replace(".", ",") : "");
      f("fiEscala", c.escala_id || ""); f("fiCpf", cpfFmt(c.cpf)); f("fiRg", c.rg); f("fiNasc", (c.data_nascimento || "").slice(0, 10));
      f("fiTel", c.telefone); f("fiEmail", c.email); f("fiEnd", c.endereco); f("fiObs", c.observacoes);
      msg($("fiMsg"), "");
    },
    async salvar() {
      const id = $("fiCol").value;
      if (!id) { msg($("fiMsg"), "Escolha o funcionário.", "err"); return; }
      const cpf = soDigitos($("fiCpf").value);
      if (cpf && !cpfValido(cpf)) { msg($("fiMsg"), "CPF inválido. Confira os números.", "err"); return; }
      let salario = null;
      const bruto = $("fiSalario").value.trim().replace(/[R$\s]/g, "");
      if (bruto) {
        salario = Number(bruto.includes(",") ? bruto.replace(/\./g, "").replace(",", ".") : bruto);
        if (!Number.isFinite(salario) || salario < 0) { msg($("fiMsg"), "Salário inválido.", "err"); return; }
      }
      const adm = $("fiAdmissao").value || null, dem = $("fiDemissao").value || null;
      if (adm && dem && dem < adm) { msg($("fiMsg"), "O desligamento não pode ser antes da admissão.", "err"); return; }
      const dados = {
        cargo: $("fiCargo").value.trim(), tipo_contrato: $("fiContrato").value, data_admissao: adm, data_demissao: dem, salario_base: salario,
        escala_id: $("fiEscala").value || null, cpf: cpf || null, rg: $("fiRg").value.trim() || null, data_nascimento: $("fiNasc").value || null,
        telefone: $("fiTel").value.trim() || null, email: $("fiEmail").value.trim() || null, endereco: $("fiEnd").value.trim() || null,
        observacoes: $("fiObs").value.trim() || null,
      };
      $("fiSalvar").disabled = true;
      const { error } = await supabaseClient.from("rh_colaboradores").update(dados).eq("id", id);
      $("fiSalvar").disabled = false;
      if (error) { console.error(error); msg($("fiMsg"), erroBanco(error), "err"); return; }
      Object.assign(colabs.find((c) => c.id === id), dados);
      msg($("fiMsg"), "Ficha salva.", "ok");
      this.lista();
    },
    lista() {
      $("fiLista").innerHTML = colabs.length ? colabs.map((c) => `
        <tr><td><b>${esc(c.nome)}</b></td><td>${esc(c.cargo || "—")}</td><td>${dataBR(c.data_admissao)}</td>
        <td>${esc(({ clt: "CLT", temporario: "Temporário", estagio: "Estágio", aprendiz: "Aprendiz", pj: "PJ", outro: "Outro" })[c.tipo_contrato] || "—")}</td>
        <td>${esc((escalas.find((s) => s.id === c.escala_id) || {}).nome || "Padrão")}</td><td>${moeda(c.salario_base)}</td>
        <td>${c.data_demissao ? "Desligado em " + dataBR(c.data_demissao) : (c.ativo === false ? "Inativo" : "Ativo")}</td></tr>`).join("")
        : '<tr><td colspan="7" class="rt-empty">Nenhum funcionário cadastrado ainda.</td></tr>';
    },
  };

  /* =====================================================================
     ESCALAS E FERIADOS
     ===================================================================== */
  MODULOS.escalas = {
    editando: null,
    iniciar() {
      const raiz = $("x-escalas");
      const dias = [[1, "Seg"], [2, "Ter"], [3, "Qua"], [4, "Qui"], [5, "Sex"], [6, "Sáb"], [0, "Dom"]]
        .map(([v, t]) => `<label class="rt-check"><input type="checkbox" name="esDia" value="${v}" ${v >= 1 && v <= 5 ? "checked" : ""}> ${t}</label>`).join("");
      raiz.innerHTML = `
        <div class="module-card">
          <h2 id="esTitulo">Cadastrar escala de trabalho</h2>
          <p class="rt-note" style="margin:0 0 12px">A escala define os dias de trabalho, horários, intervalo, folgas e as regras de hora extra e banco de horas. Vincule cada funcionário à sua escala na aba Ficha.</p>
          <form id="esForm" class="rt-form" autocomplete="off">
            ${campo("Nome da escala", "esNome", input("esNome", "text", 'maxlength="60" required placeholder="Ex.: Comercial 6x1"'), true)}
            <div class="field wide"><label>Dias de trabalho (os demais são folga)</label><div class="rt-checks">${dias}</div></div>
            ${campo("Entrada", "esEntrada", input("esEntrada", "time", 'value="08:00" required'))}
            ${campo("Saída", "esSaida", input("esSaida", "time", 'value="17:00" required'))}
            ${campo("Intervalo (minutos)", "esInt", input("esInt", "number", 'min="0" max="240" value="60"'))}
            ${campo("Tolerância diária (min)", "esTol", input("esTol", "number", 'min="0" max="30" value="10"'))}
            ${campo("Carga do sábado (h:mm, opcional)", "esSab", input("esSab", "text", 'placeholder="04:00" maxlength="5"'))}
            ${campo("Adicional de hora extra (%)", "esAdd", input("esAdd", "number", 'min="0" max="200" value="50"'))}
            ${campo("Adicional domingo/feriado (%)", "esAddDom", input("esAddDom", "number", 'min="0" max="300" value="100"'))}
            <div class="field wide"><label class="rt-check"><input type="checkbox" id="esBanco" checked> Usar banco de horas (extras viram crédito; faltas de tempo viram débito)</label>
              <label class="rt-check"><input type="checkbox" id="esAuto" checked> Descontar o intervalo automaticamente quando houver só 2 batidas no dia</label></div>
            <div class="field wide"><span class="rt-note" id="esCarga">Carga diária: 8h00</span></div>
            <div class="field"><button class="primary-btn" type="submit" id="esSalvar">Salvar escala</button></div>
            <div class="field"><button class="ghost-btn" type="button" id="esCancelar" hidden>Cancelar edição</button></div>
          </form>
          <div id="esMsg" class="rt-msg" aria-live="polite"></div>
        </div>
        <div class="module-card" style="margin-top:16px"><h2>Escalas cadastradas</h2>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Escala</th><th>Dias</th><th>Horário</th><th>Intervalo</th><th>Carga/dia</th><th>Regras</th><th>Funcionários</th><th></th></tr></thead><tbody id="esLista"></tbody></table></div>
        </div>
        <div class="module-card" style="margin-top:16px">
          <h2>Feriados e folgas coletivas da empresa</h2>
          <p class="rt-note" style="margin:0 0 12px">Os feriados nacionais já são considerados automaticamente. Cadastre aqui os feriados estaduais/municipais e pontes: nesses dias não há previsão de trabalho nem falta.</p>
          <form id="feForm" class="rt-form" autocomplete="off">
            ${campo("Data", "feData", input("feData", "date", "required"))}
            ${campo("Nome", "feNome", input("feNome", "text", 'maxlength="80" required placeholder="Ex.: Aniversário da cidade"'), true)}
            ${campo("Tipo", "feTipo", selectHtml("feTipo", opts([["municipal", "Municipal"], ["estadual", "Estadual"], ["folga_coletiva", "Folga coletiva"]])))}
            <div class="field"><button class="primary-btn" type="submit">Adicionar</button></div>
          </form>
          <div id="feMsg" class="rt-msg" aria-live="polite"></div>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Data</th><th>Dia</th><th>Nome</th><th>Origem</th><th></th></tr></thead><tbody id="feLista"></tbody></table></div>
        </div>`;
      ["esEntrada", "esSaida", "esInt"].forEach((id) => $(id).addEventListener("input", () => this.calcCarga()));
      $("esForm").addEventListener("submit", (e) => { e.preventDefault(); this.salvar(); });
      $("esCancelar").onclick = () => this.limpar();
      $("feForm").addEventListener("submit", (e) => { e.preventDefault(); this.salvarFeriado(); });
    },
    cargaMin() {
      const ent = E.minDeHora($("esEntrada").value), sai = E.minDeHora($("esSaida").value);
      return sai - ent - (Number($("esInt").value) || 0);
    },
    calcCarga() {
      const m = this.cargaMin();
      $("esCarga").textContent = m > 0 ? `Carga diária: ${fmtMin(m)}` : "A saída precisa ser depois da entrada (turnos que viram a noite ainda não são tratados).";
    },
    async abrir() { await carregarBase(); this.lista(); this.listaFeriados(); this.calcCarga(); },
    limpar() {
      this.editando = null; $("esForm").reset();
      document.querySelectorAll('input[name="esDia"]').forEach((c) => { c.checked = Number(c.value) >= 1 && Number(c.value) <= 5; });
      $("esTitulo").textContent = "Cadastrar escala de trabalho"; $("esCancelar").hidden = true; this.calcCarga();
    },
    async salvar() {
      const dias = [...document.querySelectorAll('input[name="esDia"]:checked')].map((c) => Number(c.value));
      const carga = this.cargaMin();
      if (!dias.length) { msg($("esMsg"), "Marque pelo menos um dia de trabalho.", "err"); return; }
      if (!(carga > 0)) { msg($("esMsg"), "A saída precisa ser depois da entrada.", "err"); return; }
      let sab = null;
      if ($("esSab").value.trim()) { sab = horaParaMin($("esSab").value); if (sab === null || sab < 0) { msg($("esMsg"), "Carga do sábado inválida. Use h:mm (ex.: 04:00).", "err"); return; } }
      const dados = {
        nome: $("esNome").value.trim(), dias_semana: dias, entrada: $("esEntrada").value, saida: $("esSaida").value,
        intervalo_minutos: Number($("esInt").value) || 0, minutos_dia: carga, minutos_sabado: sab, tolerancia_minutos: Number($("esTol").value) || 0,
        usa_banco_horas: $("esBanco").checked, desconta_intervalo_auto: $("esAuto").checked,
        adicional_extra_pct: Number($("esAdd").value) || 0, adicional_dom_feriado_pct: Number($("esAddDom").value) || 0,
      };
      $("esSalvar").disabled = true;
      const q = this.editando
        ? await supabaseClient.from("rh_escalas").update(dados).eq("id", this.editando)
        : await supabaseClient.from("rh_escalas").insert({ cliente_id: CLIENTE, ...dados });
      $("esSalvar").disabled = false;
      if (q.error) { console.error(q.error); msg($("esMsg"), erroBanco(q.error), "err"); return; }
      msg($("esMsg"), this.editando ? "Escala atualizada." : "Escala cadastrada.", "ok");
      this.limpar(); await carregarBase(); this.lista();
    },
    editar(id) {
      const s = escalas.find((x) => x.id === id); if (!s) return;
      this.editando = id;
      $("esNome").value = s.nome; $("esEntrada").value = String(s.entrada).slice(0, 5); $("esSaida").value = String(s.saida).slice(0, 5);
      $("esInt").value = s.intervalo_minutos; $("esTol").value = s.tolerancia_minutos; $("esSab").value = s.minutos_sabado != null ? minParaHora(s.minutos_sabado) : "";
      $("esAdd").value = s.adicional_extra_pct; $("esAddDom").value = s.adicional_dom_feriado_pct;
      $("esBanco").checked = !!s.usa_banco_horas; $("esAuto").checked = !!s.desconta_intervalo_auto;
      document.querySelectorAll('input[name="esDia"]').forEach((c) => { c.checked = (s.dias_semana || []).map(Number).includes(Number(c.value)); });
      $("esTitulo").textContent = "Editar escala"; $("esCancelar").hidden = false; this.calcCarga();
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    async excluir(id) {
      const s = escalas.find((x) => x.id === id); if (!s) return;
      const usa = colabs.filter((c) => c.escala_id === id).length;
      if (!confirm(`Excluir a escala "${s.nome}"?` + (usa ? `\n\n${usa} funcionário(s) voltarão para a escala padrão (seg–sex).` : ""))) return;
      const { error } = await supabaseClient.from("rh_escalas").delete().eq("id", id);
      if (error) { msg($("esMsg"), erroBanco(error), "err"); return; }
      await carregarBase(); this.lista(); msg($("esMsg"), "Escala excluída.", "ok");
    },
    lista() {
      const nomesDias = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
      $("esLista").innerHTML = escalas.length ? escalas.map((s) => `
        <tr><td><b>${esc(s.nome)}</b></td><td>${(s.dias_semana || []).map(Number).sort().map((d) => nomesDias[d]).join(" ")}</td>
        <td>${String(s.entrada).slice(0, 5)}–${String(s.saida).slice(0, 5)}</td><td>${s.intervalo_minutos} min</td>
        <td>${fmtMin(s.minutos_dia)}${s.minutos_sabado != null ? ` · sáb ${fmtMin(s.minutos_sabado)}` : ""}</td>
        <td>${s.usa_banco_horas ? "Banco de horas" : "Extras pagas"} · tol. ${s.tolerancia_minutos} min · ${s.adicional_extra_pct}% / ${s.adicional_dom_feriado_pct}%</td>
        <td>${colabs.filter((c) => c.escala_id === s.id).length}</td>
        <td><button type="button" class="rt-mini" data-ed="${s.id}">Editar</button> <button type="button" class="rt-mini danger" data-ex="${s.id}">Excluir</button></td></tr>`).join("")
        : '<tr><td colspan="8" class="rt-empty">Nenhuma escala cadastrada. Sem escala, o sistema usa segunda a sexta com a jornada do funcionário.</td></tr>';
      $("esLista").querySelectorAll("[data-ed]").forEach((b) => (b.onclick = () => this.editar(b.dataset.ed)));
      $("esLista").querySelectorAll("[data-ex]").forEach((b) => (b.onclick = () => this.excluir(b.dataset.ex)));
    },
    async salvarFeriado() {
      const dados = { cliente_id: CLIENTE, data: $("feData").value, nome: $("feNome").value.trim(), tipo: $("feTipo").value };
      const { error } = await supabaseClient.from("rh_feriados").insert(dados);
      if (error) { msg($("feMsg"), error.code === "23505" ? "Já existe um feriado nesta data." : erroBanco(error), "err"); return; }
      $("feForm").reset(); msg($("feMsg"), "Feriado adicionado.", "ok");
      await carregarBase(); this.listaFeriados();
    },
    listaFeriados() {
      const ano = new Date().getFullYear();
      const nac = [...E.feriadosNacionais(ano), ...E.feriadosNacionais(ano + 1)].map(([data, nome]) => ({ data, nome, nacional: true }));
      const todos = [...nac, ...feriadosCad.map((f) => ({ ...f, data: String(f.data).slice(0, 10) }))].filter((f) => f.data >= `${ano}-01-01`).sort((a, b) => (a.data < b.data ? -1 : 1));
      $("feLista").innerHTML = todos.map((f) => `<tr><td>${dataBR(f.data)}</td><td>${dowTxt(f.data)}</td><td>${esc(f.nome)}</td>
        <td>${f.nacional ? "Nacional (automático)" : "Cadastrado"}</td>
        <td>${f.nacional ? "" : `<button type="button" class="rt-mini danger" data-fx="${f.id}">Excluir</button>`}</td></tr>`).join("");
      $("feLista").querySelectorAll("[data-fx]").forEach((b) => (b.onclick = async () => {
        const { error } = await supabaseClient.from("rh_feriados").delete().eq("id", b.dataset.fx);
        if (error) { msg($("feMsg"), erroBanco(error), "err"); return; }
        await carregarBase(); this.listaFeriados();
      }));
    },
  };
  // (continua em rh-extra-2.js: apuração, ocorrências, férias, documentos e relatórios)
  window.__rhExtra.ctx = { CLIENTE, EMPRESA, $, esc, p2, hojeKey, dataBR, dowTxt, moeda, fmtMin, fmtSaldo, msg, erroBanco, horaParaMin, minParaHora, baixarCSV,
    imprimirHTML, paginar, carregarBase, ativos, nomeColab, opcoesColab, dadosPeriodo, apurarColab, campo, input, selectHtml, opts, MODULOS, tabs,
    getColabs: () => colabs, getEscalas: () => escalas, E };
  document.dispatchEvent(new CustomEvent("rh-extra-pronto"));
})();
