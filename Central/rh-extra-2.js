/* River Tech Central V26 — Controle RH ampliado, parte 2:
   Apuração e banco de horas, Ocorrências, Férias, Documentos e Relatórios.
   Carregado depois do rh-extra.js (que monta a base e as abas). */
(async () => {
  if (!(window.__rhExtra && window.__rhExtra.ctx)) {
    await new Promise((ok) => document.addEventListener("rh-extra-pronto", ok, { once: true }));
  }
  const X = window.__rhExtra.ctx;
  const { CLIENTE, EMPRESA, $, esc, p2, hojeKey, dataBR, dowTxt, moeda, fmtMin, fmtSaldo, msg, erroBanco, horaParaMin, minParaHora,
    baixarCSV, imprimirHTML, paginar, carregarBase, ativos, nomeColab, opcoesColab, dadosPeriodo, apurarColab, campo, input, selectHtml, opts,
    MODULOS, tabs, E } = X;
  const colabs = () => X.getColabs();
  const escalas = () => X.getEscalas();
  const mesInicio = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-01`; };
  const mesFim = () => { const d = new Date(); return E.diaKey(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };

  const STATUS = {
    ok: ["Normal", "ok"], extra: ["Hora extra", "extra"], devendo: ["Saldo negativo", "devendo"], falta: ["Falta", "falta"], abonado: ["Falta justificada", "abonado"],
    pendencia: ["Pendência", "pend"], andamento: ["Em andamento", "info"], folga: ["Folga", "neutro"], feriado: ["Feriado", "neutro"], ferias: ["Férias", "info"],
    afastamento: ["Afastado", "info"], folga_trabalhada: ["Folga trabalhada", "extra"], futuro: ["", "neutro"], fora_vinculo: ["Fora do vínculo", "neutro"],
  };
  const chip = (s) => `<span class="rh-chip rh-${(STATUS[s] || ["", "neutro"])[1]}">${esc((STATUS[s] || [s])[0])}</span>`;
  const saldoHtml = (m) => `<span class="${m < 0 ? "rh-neg" : m > 0 ? "rh-pos" : ""}">${fmtSaldo(m)}</span>`;

  /* =====================================================================
     APURAÇÃO E BANCO DE HORAS
     ===================================================================== */
  MODULOS.apuracao = {
    ultimo: null,
    iniciar() {
      $("x-apuracao").innerHTML = `
        <div class="module-card">
          <h2>Apuração de horas</h2>
          <p class="rt-note" style="margin:0 0 12px">Cruza o ponto digital com a escala, feriados, férias e ocorrências para calcular horas trabalhadas, extras, faltas, atrasos e o banco de horas.</p>
          <div class="rt-toolbar">
            <div class="field grow"><label for="apCol">Funcionário</label>${selectHtml("apCol", "")}</div>
            <div class="field"><label for="apDe">De</label>${input("apDe", "date")}</div>
            <div class="field"><label for="apAte">Até</label>${input("apAte", "date")}</div>
            <button class="primary-btn" id="apGerar" type="button">Apurar</button>
          </div>
          <div id="apMsg" class="rt-msg" aria-live="polite"></div>
          <div id="apEscala" class="rt-note"></div>
          <div id="apKpis" class="rh-kpis"></div>
          <div class="rt-table-wrap" id="apTabelaBox" hidden><table class="rt-table"><thead><tr><th>Data</th><th>Dia</th><th>Batidas</th><th class="n">Previsto</th><th class="n">Trabalhado</th><th class="n">Saldo</th><th>Situação</th><th>Observações</th></tr></thead><tbody id="apLista"></tbody></table></div>
        </div>
        <div class="module-card" style="margin-top:16px">
          <h2>Banco de horas</h2>
          <div id="bcResumo" class="rh-kpis"></div>
          <form id="bcForm" class="rt-form" autocomplete="off">
            ${campo("Tipo de lançamento", "bcTipo", selectHtml("bcTipo", opts([["compensacao", "Compensação (folga que abate o saldo)"], ["pagamento", "Horas pagas em folha"], ["ajuste", "Ajuste manual (+ ou −)"], ["saldo_inicial", "Saldo inicial (+ ou −)"]])))}
            ${campo("Data", "bcData", input("bcData", "date", "required"))}
            ${campo("Horas (h:mm)", "bcHoras", input("bcHoras", "text", 'required placeholder="08:00" maxlength="7"'))}
            ${campo("Descrição", "bcDesc", input("bcDesc", "text", 'maxlength="120" placeholder="Ex.: folga dia 12/12"'), true)}
            <div class="field"><button class="primary-btn" type="submit">Lançar</button></div>
          </form>
          <p class="rt-note" id="bcAjuda"></p>
          <div id="bcMsg" class="rt-msg" aria-live="polite"></div>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Data</th><th>Tipo</th><th class="n">Horas</th><th>Descrição</th><th></th></tr></thead><tbody id="bcLista"></tbody></table></div>
        </div>`;
      $("apDe").value = mesInicio(); $("apAte").value = hojeKey() < mesFim() ? hojeKey() : mesFim(); $("bcData").value = hojeKey();
      $("apGerar").onclick = () => this.gerar();
      $("apCol").addEventListener("change", () => this.gerar());
      $("bcTipo").addEventListener("change", () => this.ajudaLancamento());
      $("bcForm").addEventListener("submit", (e) => { e.preventDefault(); this.lancar(); });
      this.ajudaLancamento();
    },
    async abrir() {
      await carregarBase();
      const atual = $("apCol").value;
      $("apCol").innerHTML = opcoesColab(true);
      if (colabs().some((c) => c.id === atual)) $("apCol").value = atual;
      if ($("apCol").value && !this.ultimo) this.gerar();
    },
    ajudaLancamento() {
      const t = $("bcTipo").value;
      $("bcAjuda").textContent = t === "compensacao" ? "Compensação e pagamento diminuem o saldo: digite só as horas (ex.: 08:00)."
        : t === "pagamento" ? "Horas pagas em folha saem do banco: digite só as horas (ex.: 02:30)."
        : "Use o sinal: +02:00 aumenta e -02:00 diminui o saldo.";
    },
    async gerar() {
      const id = $("apCol").value, de = $("apDe").value, ate = $("apAte").value;
      if (!id) { msg($("apMsg"), "Escolha o funcionário.", "err"); return; }
      if (!de || !ate || ate < de) { msg($("apMsg"), "Informe um período válido.", "err"); return; }
      if (E.paraData(ate) - E.paraData(de) > 400 * 86400000) { msg($("apMsg"), "Período máximo: 13 meses.", "err"); return; }
      msg($("apMsg"), "Apurando…");
      try {
        const c = colabs().find((x) => x.id === id);
        const d = await dadosPeriodo(de, ate, id);
        const r = apurarColab(c, de, ate, d);
        this.ultimo = { c, de, ate, d, ...r };
        this.desenhar();
        msg($("apMsg"), "");
      } catch (e) { console.error(e); msg($("apMsg"), erroBanco(e), "err"); }
    },
    desenhar() {
      const { c, ap, banco, escala, d } = this.ultimo, R = ap.resumo;
      $("apEscala").textContent = `Escala: ${escala.nome}${escala._padrao ? " (nenhuma escala vinculada na Ficha — considerando segunda a sexta)" : ""} · carga ${fmtMin(escala.minutos_dia)}/dia · tolerância ${escala.tolerancia_minutos} min · ${escala.usa_banco_horas ? "banco de horas" : "extras pagas"}`;
      const k = (r, v, cls = "") => `<div class="rh-kpi ${cls}"><span>${r}</span><strong>${v}</strong></div>`;
      $("apKpis").innerHTML =
        k("Trabalhadas", fmtMin(R.trabalhado)) + k("Previstas", fmtMin(R.previsto)) +
        k("Horas extras", fmtMin(R.extras50 + R.extras100), "k-extra") + k("Extras a pagar", fmtMin(R.extrasAPagar)) +
        k("Faltas", `${R.faltas}${R.faltasJustificadas ? ` <small>+${R.faltasJustificadas} just.</small>` : ""}`, R.faltas ? "k-falta" : "") +
        k("Atrasos", `${R.atrasos} <small>${fmtMin(R.atrasoMin)}</small>`, R.atrasos ? "k-atraso" : "") +
        k("Pendências", R.pendencias, R.pendencias ? "k-pend" : "");
      $("apTabelaBox").hidden = false;
      $("apLista").innerHTML = ap.dias.filter((x) => x.status !== "fora_vinculo").map((x) => {
        const obs = [x.feriado ? "🎌 " + x.feriado : "", ...x.ocorrencias.map((t) => ({ falta_justificada: "falta justificada", atestado: "atestado", atraso_justificado: "atraso justificado", folga_compensada: "folga compensada", advertencia: "advertência", suspensao: "suspensão" }[t] || t.replace(/_/g, " "))),
          x.atraso ? `atraso ${fmtMin(x.atraso)}` : "", x.nota].filter(Boolean).join(" · ");
        return `<tr class="rh-linha-${(STATUS[x.status] || ["", "neutro"])[1]}"><td>${dataBR(x.data)}</td><td>${dowTxt(x.data)}</td>
          <td>${x.batidas.join(" · ") || "—"}</td><td class="n">${x.previsto ? fmtMin(x.previsto) : "—"}</td><td class="n">${x.trabalhado ? fmtMin(x.trabalhado) : "—"}</td>
          <td class="n">${["ok", "extra", "devendo"].includes(x.status) ? saldoHtml(x.saldo) : (x.extra100 ? `<span class="rh-pos">+${fmtMin(x.extra100)} (100%)</span>` : "—")}</td>
          <td>${chip(x.status)}</td><td>${esc(obs)}</td></tr>`;
      }).join("");
      const dd = (n, v, cls = "") => `<div class="rh-kpi ${cls}"><span>${n}</span><strong>${v}</strong></div>`;
      $("bcResumo").innerHTML = escala.usa_banco_horas
        ? dd("Saldo anterior", saldoHtml(banco.anterior)) + dd("Variação do período", saldoHtml(banco.variacao)) + dd("Compensações/ajustes", saldoHtml(banco.lancamentos)) + dd("Saldo final", saldoHtml(banco.final), "k-final")
        : `<p class="rt-note">Esta escala não usa banco de horas: as horas extras ficam “a pagar” e as faltas de tempo são descontadas. Os lançamentos manuais abaixo continuam valendo.</p>` + dd("Saldo dos lançamentos", saldoHtml(banco.anterior + banco.lancamentos));
      this.listaLancamentos();
    },
    listaLancamentos() {
      const { c, d } = this.ultimo;
      const ls = d.lancamentos.filter((l) => l.colaborador_id === c.id).sort((a, b) => (a.data < b.data ? 1 : -1)).slice(0, 100);
      const T = { saldo_inicial: "Saldo inicial", compensacao: "Compensação", ajuste: "Ajuste", pagamento: "Horas pagas" };
      $("bcLista").innerHTML = ls.length ? ls.map((l) => `<tr><td>${dataBR(l.data)}</td><td>${T[l.tipo] || l.tipo}</td><td class="n">${saldoHtml(l.minutos)}</td><td>${esc(l.descricao || "")}</td>
        <td><button type="button" class="rt-mini danger" data-bx="${l.id}">Excluir</button></td></tr>`).join("")
        : '<tr><td colspan="5" class="rt-empty">Nenhum lançamento para este funcionário.</td></tr>';
      $("bcLista").querySelectorAll("[data-bx]").forEach((b) => (b.onclick = async () => {
        if (!confirm("Excluir este lançamento do banco de horas?")) return;
        const { error } = await supabaseClient.from("rh_banco_horas").delete().eq("id", b.dataset.bx);
        if (error) { msg($("bcMsg"), erroBanco(error), "err"); return; }
        await this.gerar();
      }));
    },
    async lancar() {
      if (!this.ultimo) { msg($("bcMsg"), "Apure um funcionário primeiro.", "err"); return; }
      const tipo = $("bcTipo").value;
      let min = horaParaMin($("bcHoras").value);
      if (min === null || min === 0) { msg($("bcMsg"), "Informe as horas no formato h:mm (ex.: 02:30).", "err"); return; }
      if (tipo === "compensacao" || tipo === "pagamento") min = -Math.abs(min);
      const { error } = await supabaseClient.from("rh_banco_horas").insert({
        cliente_id: CLIENTE, colaborador_id: this.ultimo.c.id, data: $("bcData").value, minutos: min, tipo, descricao: $("bcDesc").value.trim() || null });
      if (error) { console.error(error); msg($("bcMsg"), erroBanco(error), "err"); return; }
      const fora = $("bcData").value > this.ultimo.ate;
      $("bcHoras").value = ""; $("bcDesc").value = "";
      await this.gerar();
      msg($("bcMsg"), fora
        ? `Lançamento registrado. Como a data é posterior ao fim do período apurado (${dataBR(this.ultimo.ate)}), ele só entra no saldo quando o período incluir essa data.`
        : "Lançamento registrado.", fora ? "" : "ok");
    },
  };

  /* =====================================================================
     OCORRÊNCIAS (faltas, atestados, advertências, afastamentos)
     ===================================================================== */
  const TIPOS_OC = {
    falta_justificada: ["Falta justificada", "faltas"], atraso_justificado: ["Atraso justificado", "faltas"], folga_compensada: ["Folga compensada", "faltas"],
    atestado: ["Atestado médico", "atestados"], advertencia: ["Advertência", "advertencias"], suspensao: ["Suspensão", "advertencias"],
    afastamento_doenca: ["Afastamento por doença", "afastamentos"], afastamento_acidente: ["Afastamento por acidente", "afastamentos"],
    licenca_maternidade: ["Licença-maternidade", "afastamentos"], licenca_paternidade: ["Licença-paternidade", "afastamentos"],
    afastamento_outro: ["Outro afastamento", "afastamentos"], observacao: ["Observação", "faltas"],
  };
  MODULOS.ocorr = {
    filtro: "todas", lista: [],
    iniciar() {
      const grupos = [["Faltas e atrasos", ["falta_justificada", "atraso_justificado", "folga_compensada"]], ["Atestados", ["atestado"]],
        ["Advertências", ["advertencia", "suspensao"]], ["Afastamentos", ["afastamento_doenca", "afastamento_acidente", "licenca_maternidade", "licenca_paternidade", "afastamento_outro"]], ["Outros", ["observacao"]]];
      $("x-ocorr").innerHTML = `
        <div class="module-card">
          <h2>Registrar ocorrência</h2>
          <p class="rt-note" style="margin:0 0 12px">Justificativas de falta, atestados, atrasos abonados, advertências e afastamentos. Falta justificada, atestado e folga compensada abonam o dia na apuração; afastamentos suspendem a previsão de trabalho no período.</p>
          <form id="ocForm" class="rt-form" autocomplete="off">
            ${campo("Funcionário", "ocCol", selectHtml("ocCol", "", "required"), true)}
            ${campo("Tipo", "ocTipo", selectHtml("ocTipo", grupos.map(([g, ts]) => `<optgroup label="${g}">${ts.map((t) => `<option value="${t}">${TIPOS_OC[t][0]}</option>`).join("")}</optgroup>`).join("")))}
            ${campo("Data / início", "ocIni", input("ocIni", "date", "required"))}
            ${campo("Término (opcional)", "ocFim", input("ocFim", "date"))}
            <div class="field" id="ocMinBox" hidden><label for="ocMin">Minutos abonados</label>${input("ocMin", "number", 'min="1" max="1440" placeholder="30"')}</div>
            ${campo("Descrição / justificativa", "ocDesc", input("ocDesc", "text", 'maxlength="300"'), true)}
            <div class="field"><button class="primary-btn" type="submit">Registrar</button></div>
          </form>
          <div id="ocMsg" class="rt-msg" aria-live="polite"></div>
        </div>
        <div class="module-card" style="margin-top:16px">
          <h2>Faltas sem justificativa (mês atual)</h2>
          <p class="rt-note" style="margin:0 0 10px">Dias previstos em que o funcionário não bateu ponto e que ainda não têm justificativa.</p>
          <div class="actions"><button class="ghost-btn" type="button" id="ocDetectar">Verificar faltas do mês</button></div>
          <div id="ocFaltas"></div>
        </div>
        <div class="module-card" style="margin-top:16px">
          <div class="rt-toolbar"><h2 style="margin:0;flex:1">Histórico</h2>
            <div class="field"><label for="ocFiltroCol">Funcionário</label>${selectHtml("ocFiltroCol", "")}</div></div>
          <div class="rt-chips" id="ocChips"></div>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Funcionário</th><th>Tipo</th><th>Período</th><th>Descrição</th><th>Situação</th><th></th></tr></thead><tbody id="ocLista"></tbody></table></div>
        </div>`;
      $("ocTipo").addEventListener("change", () => { $("ocMinBox").hidden = $("ocTipo").value !== "atraso_justificado"; });
      $("ocIni").value = hojeKey();
      $("ocForm").addEventListener("submit", (e) => { e.preventDefault(); this.registrar(); });
      $("ocDetectar").onclick = () => this.detectarFaltas();
      $("ocFiltroCol").addEventListener("change", () => this.carregar());
      const chips = [["todas", "Todas"], ["faltas", "Faltas e atrasos"], ["atestados", "Atestados"], ["advertencias", "Advertências"], ["afastamentos", "Afastamentos"]];
      $("ocChips").innerHTML = chips.map(([v, t]) => `<button type="button" class="rt-mini${v === "todas" ? " on" : ""}" data-f="${v}">${t}</button>`).join("");
      $("ocChips").querySelectorAll("button").forEach((b) => (b.onclick = () => {
        this.filtro = b.dataset.f;
        $("ocChips").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        this.desenhar();
      }));
    },
    async abrir() {
      await carregarBase();
      const a = $("ocCol").value, b = $("ocFiltroCol").value;
      $("ocCol").innerHTML = opcoesColab(true); $("ocFiltroCol").innerHTML = opcoesColab(false, true);
      if (a) $("ocCol").value = a; if (b) $("ocFiltroCol").value = b;
      await this.carregar();
    },
    async carregar() {
      let q = supabaseClient.from("rh_ocorrencias").select("*").eq("cliente_id", CLIENTE).order("data_inicio", { ascending: false }).limit(300);
      if ($("ocFiltroCol").value) q = q.eq("colaborador_id", $("ocFiltroCol").value);
      const { data, error } = await q;
      if (error) { console.error(error); msg($("ocMsg"), erroBanco(error), "err"); this.lista = []; }
      else this.lista = data || [];
      this.desenhar();
    },
    situacao(o) {
      if (!E.TIPOS_AFASTAMENTO.includes(o.tipo)) return "—";
      const hoje = hojeKey(), ini = String(o.data_inicio).slice(0, 10), fim = o.data_fim ? String(o.data_fim).slice(0, 10) : null;
      if (ini > hoje) return "Programado";
      if (!fim || fim >= hoje) return fim ? `Em andamento (volta em ${dataBR(E.somaDias(fim, 1))})` : "Em aberto";
      return "Encerrado";
    },
    desenhar() {
      const itens = this.lista.filter((o) => this.filtro === "todas" || (TIPOS_OC[o.tipo] || [])[1] === this.filtro);
      $("ocLista").innerHTML = itens.length ? itens.map((o) => `<tr><td>${esc(nomeColab(o.colaborador_id))}</td><td>${esc((TIPOS_OC[o.tipo] || [o.tipo])[0])}${o.minutos ? ` (${o.minutos} min)` : ""}</td>
        <td>${dataBR(o.data_inicio)}${o.data_fim ? " a " + dataBR(o.data_fim) : ""}</td><td>${esc(o.descricao || "")}</td><td>${esc(this.situacao(o))}</td>
        <td><button type="button" class="rt-mini danger" data-ox="${o.id}">Excluir</button></td></tr>`).join("")
        : '<tr><td colspan="6" class="rt-empty">Nenhuma ocorrência registrada.</td></tr>';
      $("ocLista").querySelectorAll("[data-ox]").forEach((b) => (b.onclick = async () => {
        if (!confirm("Excluir esta ocorrência?")) return;
        const { error } = await supabaseClient.from("rh_ocorrencias").delete().eq("id", b.dataset.ox);
        if (error) { msg($("ocMsg"), erroBanco(error), "err"); return; }
        await this.carregar();
      }));
    },
    async registrar() {
      const tipo = $("ocTipo").value, ini = $("ocIni").value, fim = $("ocFim").value || null;
      if (fim && fim < ini) { msg($("ocMsg"), "O término não pode ser antes do início.", "err"); return; }
      if (tipo === "atraso_justificado" && !Number($("ocMin").value)) { msg($("ocMsg"), "Informe quantos minutos de atraso serão abonados.", "err"); return; }
      const dados = { cliente_id: CLIENTE, colaborador_id: $("ocCol").value, tipo, data_inicio: ini, data_fim: fim,
        minutos: tipo === "atraso_justificado" ? Number($("ocMin").value) : null, descricao: $("ocDesc").value.trim() || null };
      const { error } = await supabaseClient.from("rh_ocorrencias").insert(dados);
      if (error) { console.error(error); msg($("ocMsg"), erroBanco(error), "err"); return; }
      $("ocDesc").value = ""; $("ocFim").value = ""; $("ocMin").value = "";
      msg($("ocMsg"), "Ocorrência registrada.", "ok");
      await this.carregar();
    },
    async detectarFaltas() {
      const box = $("ocFaltas"); box.innerHTML = '<p class="rt-note">Verificando…</p>';
      const de = mesInicio(), ate = hojeKey() < mesFim() ? E.somaDias(hojeKey(), -1) : mesFim();
      if (ate < de) { box.innerHTML = '<p class="rt-note">Ainda não há dias fechados neste mês.</p>'; return; }
      try {
        const d = await dadosPeriodo(de, ate, null);
        const achadas = [];
        ativos().forEach((c) => apurarColab(c, de, ate, d).ap.dias.filter((x) => x.status === "falta").forEach((x) => achadas.push({ c, x })));
        box.innerHTML = achadas.length
          ? `<div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Funcionário</th><th>Data</th><th>Dia</th><th></th></tr></thead><tbody>${achadas.map((a, i) => `<tr><td>${esc(a.c.nome)}</td><td>${dataBR(a.x.data)}</td><td>${dowTxt(a.x.data)}</td><td><button type="button" class="rt-mini" data-j="${i}">Justificar</button></td></tr>`).join("")}</tbody></table></div>`
          : '<p class="rt-msg ok">Nenhuma falta sem justificativa neste mês. 👏</p>';
        box.querySelectorAll("[data-j]").forEach((b) => (b.onclick = () => {
          const a = achadas[Number(b.dataset.j)];
          $("ocCol").value = a.c.id; $("ocTipo").value = "falta_justificada"; $("ocIni").value = a.x.data; $("ocFim").value = "";
          $("ocMinBox").hidden = true; $("ocDesc").focus(); window.scrollTo({ top: 0, behavior: "smooth" });
        }));
      } catch (e) { console.error(e); box.innerHTML = `<p class="rt-msg err">${erroBanco(e)}</p>`; }
    },
  };

  /* =====================================================================
     FÉRIAS
     ===================================================================== */
  MODULOS.ferias = {
    lista: [],
    iniciar() {
      $("x-ferias").innerHTML = `
        <div class="module-card">
          <h2>Situação das férias</h2>
          <p class="rt-note" style="margin:0 0 12px">Períodos aquisitivos (12 meses de trabalho) e concessivos (12 meses seguintes para conceder as férias), calculados pela data de admissão da Ficha. Férias vencidas podem gerar pagamento em dobro: confirme com o contador.</p>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Funcionário</th><th>Período aquisitivo</th><th>Conceder até</th><th>Situação</th><th></th></tr></thead><tbody id="fsLista"></tbody></table></div>
        </div>
        <div class="module-card" style="margin-top:16px">
          <h2 id="fsTitulo">Programar férias</h2>
          <form id="fsForm" class="rt-form" autocomplete="off">
            ${campo("Funcionário", "fsCol", selectHtml("fsCol", "", "required"), true)}
            ${campo("Período aquisitivo", "fsPer", selectHtml("fsPer", "", "required"), true)}
            ${campo("Início das férias", "fsIni", input("fsIni", "date", "required"))}
            ${campo("Dias", "fsDias", selectHtml("fsDias", opts([[30, "30 dias"], [20, "20 dias"], [15, "15 dias"], [14, "14 dias"], [10, "10 dias"], [5, "5 dias"]])))}
            ${campo("Término", "fsFim", input("fsFim", "date", "readonly"))}
            <div class="field wide"><label class="rt-check"><input type="checkbox" id="fsAbono"> Abono pecuniário (vender 10 dias)</label></div>
            ${campo("Observação", "fsObs", input("fsObs", "text", 'maxlength="200"'), true)}
            <div class="field"><button class="primary-btn" type="submit">Salvar férias</button></div>
          </form>
          <p class="rt-note">O fracionamento permite até 3 períodos, um deles com 14 dias ou mais e nenhum com menos de 5 dias.</p>
          <div id="fsMsg" class="rt-msg" aria-live="polite"></div>
        </div>
        <div class="module-card" style="margin-top:16px"><h2>Férias programadas e gozadas</h2>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Funcionário</th><th>Período aquisitivo</th><th>Gozo</th><th>Dias</th><th>Situação</th><th></th></tr></thead><tbody id="fsGozo"></tbody></table></div></div>`;
      $("fsCol").addEventListener("change", () => this.periodos());
      ["fsIni", "fsDias"].forEach((id) => $(id).addEventListener("input", () => this.fim()));
      $("fsForm").addEventListener("submit", (e) => { e.preventDefault(); this.salvar(); });
    },
    async abrir() { await carregarBase(); await this.carregar(); const a = $("fsCol").value; $("fsCol").innerHTML = opcoesColab(true); if (a) $("fsCol").value = a; this.periodos(); },
    async carregar() {
      const { data, error } = await supabaseClient.from("rh_ferias").select("*").eq("cliente_id", CLIENTE).order("gozo_inicio", { ascending: false });
      if (error) { console.error(error); msg($("fsMsg"), erroBanco(error), "err"); this.lista = []; } else this.lista = data || [];
      this.desenhar();
    },
    statusReal(f) {
      if (f.status === "cancelada") return "cancelada";
      const h = hojeKey(), ini = String(f.gozo_inicio || "").slice(0, 10), fim = String(f.gozo_fim || "").slice(0, 10);
      if (ini && fim) { if (h >= ini && h <= fim) return "em_gozo"; if (h > fim) return "concluida"; }
      return f.status;
    },
    diasDoPeriodo(colabId, aqIni) {
      return this.lista.filter((f) => f.colaborador_id === colabId && String(f.aquisitivo_inicio).slice(0, 10) === aqIni && f.status !== "cancelada")
        .reduce((s, f) => s + (Number(f.dias) || 0) + (f.abono_pecuniario ? 10 : 0), 0);
    },
    desenhar() {
      const hoje = hojeKey(), linhas = [];
      ativos().filter((c) => c.data_admissao && !c.data_demissao).forEach((c) => {
        E.periodosFerias(c.data_admissao, hoje).forEach((p) => {
          if (!p.completo) return;
          const usados = this.diasDoPeriodo(c.id, p.aquisitivo_inicio);
          const vencida = p.concessivo_fim < hoje && usados < 30;
          const aVencer = !vencida && usados < 30 && E.paraData(p.concessivo_fim) - E.paraData(hoje) <= 90 * 86400000;
          if (usados >= 30) return;
          linhas.push({ c, p, usados, st: vencida ? ["VENCIDA", "falta"] : aVencer ? ["Vence em breve", "pend"] : usados > 0 ? [`Parcial (${usados}/30 dias)`, "extra"] : ["A programar", "info"] });
        });
      });
      linhas.sort((a, b) => (a.p.concessivo_fim < b.p.concessivo_fim ? -1 : 1));
      $("fsLista").innerHTML = linhas.length ? linhas.map((l, i) => `<tr><td>${esc(l.c.nome)}</td><td>${dataBR(l.p.aquisitivo_inicio)} a ${dataBR(l.p.aquisitivo_fim)}</td>
        <td>${dataBR(l.p.concessivo_fim)}</td><td><span class="rh-chip rh-${l.st[1]}">${l.st[0]}</span></td>
        <td><button type="button" class="rt-mini" data-p="${i}">Programar</button></td></tr>`).join("")
        : '<tr><td colspan="5" class="rt-empty">Nenhuma férias pendente. (Preencha a data de admissão na aba Ficha para calcular os períodos.)</td></tr>';
      $("fsLista").querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => {
        const l = linhas[Number(b.dataset.p)];
        $("fsCol").value = l.c.id; this.periodos(l.p.aquisitivo_inicio);
        $("fsIni").focus(); window.scrollTo({ top: $("fsForm").offsetTop - 120, behavior: "smooth" });
      }));
      const ST = { programada: "Programada", em_gozo: "Em gozo", concluida: "Concluída", cancelada: "Cancelada" };
      $("fsGozo").innerHTML = this.lista.length ? this.lista.map((f) => {
        const st = this.statusReal(f);
        return `<tr><td>${esc(nomeColab(f.colaborador_id))}</td><td>${dataBR(f.aquisitivo_inicio)} a ${dataBR(f.aquisitivo_fim)}</td>
        <td>${f.gozo_inicio ? dataBR(f.gozo_inicio) + " a " + dataBR(f.gozo_fim) : "—"}</td><td>${f.dias || "—"}${f.abono_pecuniario ? " + abono" : ""}</td><td>${ST[st] || st}</td>
        <td>${st !== "cancelada" ? `<button type="button" class="rt-mini" data-c="${f.id}">Cancelar</button> ` : ""}<button type="button" class="rt-mini danger" data-x="${f.id}">Excluir</button></td></tr>`;
      }).join("") : '<tr><td colspan="6" class="rt-empty">Nenhuma férias registrada.</td></tr>';
      $("fsGozo").querySelectorAll("[data-c]").forEach((b) => (b.onclick = async () => {
        const { error } = await supabaseClient.from("rh_ferias").update({ status: "cancelada" }).eq("id", b.dataset.c);
        if (error) { msg($("fsMsg"), erroBanco(error), "err"); return; } await this.carregar();
      }));
      $("fsGozo").querySelectorAll("[data-x]").forEach((b) => (b.onclick = async () => {
        if (!confirm("Excluir este registro de férias?")) return;
        const { error } = await supabaseClient.from("rh_ferias").delete().eq("id", b.dataset.x);
        if (error) { msg($("fsMsg"), erroBanco(error), "err"); return; } await this.carregar();
      }));
    },
    periodos(selecionar) {
      const c = colabs().find((x) => x.id === $("fsCol").value);
      const ps = c && c.data_admissao ? E.periodosFerias(c.data_admissao, hojeKey()).filter((p) => p.completo) : [];
      $("fsPer").innerHTML = ps.length ? ps.map((p) => `<option value="${p.aquisitivo_inicio}|${p.aquisitivo_fim}|${p.concessivo_fim}">${dataBR(p.aquisitivo_inicio)} a ${dataBR(p.aquisitivo_fim)} (conceder até ${dataBR(p.concessivo_fim)})</option>`).join("")
        : '<option value="">Sem período completo (informe a admissão na Ficha)</option>';
      if (selecionar) { const op = [...$("fsPer").options].find((o) => o.value.startsWith(selecionar)); if (op) $("fsPer").value = op.value; }
    },
    fim() {
      const ini = $("fsIni").value, dias = Number($("fsDias").value);
      $("fsFim").value = ini ? E.somaDias(ini, dias - 1) : "";
    },
    async salvar() {
      const col = $("fsCol").value, per = $("fsPer").value.split("|"), ini = $("fsIni").value, dias = Number($("fsDias").value);
      if (!col || per.length < 3 || !per[0]) { msg($("fsMsg"), "Escolha o funcionário e o período aquisitivo.", "err"); return; }
      this.fim();
      const fim = $("fsFim").value;
      const mesmos = this.lista.filter((f) => f.colaborador_id === col && String(f.aquisitivo_inicio).slice(0, 10) === per[0] && f.status !== "cancelada");
      const abono = $("fsAbono").checked;
      if (mesmos.length >= 3) { msg($("fsMsg"), "Cada período aquisitivo pode ser dividido em no máximo 3 partes.", "err"); return; }
      if (mesmos.reduce((s, f) => s + (Number(f.dias) || 0), 0) + dias > 30) { msg($("fsMsg"), "Os dias deste período aquisitivo passariam de 30.", "err"); return; }
      if (abono && (dias > 20 || mesmos.some((f) => f.abono_pecuniario))) { msg($("fsMsg"), "O abono de 10 dias exige gozar até 20 dias e só pode ser usado uma vez no período.", "err"); return; }
      if (!mesmos.length && dias < 14 && dias !== 30) { /* a primeira parte pode ser menor; a regra de 14 dias é conferida no conjunto */ }
      const choque = this.lista.find((f) => f.colaborador_id === col && f.status !== "cancelada" && f.gozo_inicio && !(fim < String(f.gozo_inicio).slice(0, 10) || ini > String(f.gozo_fim).slice(0, 10)));
      if (choque) { msg($("fsMsg"), `Estas datas se sobrepõem a outras férias (${dataBR(choque.gozo_inicio)} a ${dataBR(choque.gozo_fim)}).`, "err"); return; }
      const { error } = await supabaseClient.from("rh_ferias").insert({ cliente_id: CLIENTE, colaborador_id: col, aquisitivo_inicio: per[0], aquisitivo_fim: per[1],
        concessivo_fim: per[2], gozo_inicio: ini, gozo_fim: fim, dias, abono_pecuniario: abono, status: "programada", observacao: $("fsObs").value.trim() || null });
      if (error) { console.error(error); msg($("fsMsg"), erroBanco(error), "err"); return; }
      msg($("fsMsg"), "Férias programadas. Nos dias de gozo não há previsão de trabalho nem falta.", "ok");
      $("fsIni").value = ""; $("fsFim").value = ""; $("fsObs").value = ""; $("fsAbono").checked = false;
      await this.carregar();
    },
  };

  /* =====================================================================
     DOCUMENTOS
     ===================================================================== */
  const TIPOS_DOC = { contrato: "Contrato", advertencia: "Advertência", atestado: "Atestado", exame: "Exame (ASO)", documento_pessoal: "Documento pessoal", recibo: "Recibo / holerite", outro: "Outro" };
  const MAX_ARQ = 10 * 1024 * 1024;
  const EXT_OK = ["pdf", "jpg", "jpeg", "png", "doc", "docx", "xls", "xlsx"];
  MODULOS.docs = {
    lista: [],
    iniciar() {
      $("x-docs").innerHTML = `
        <div class="module-card">
          <h2>Enviar documento</h2>
          <p class="rt-note" style="margin:0 0 12px">Contratos, advertências, atestados e demais arquivos do funcionário. Ficam em área privada, visíveis só para o seu cliente. Limite de 10 MB (PDF, imagem, Word ou Excel).</p>
          <form id="dcForm" class="rt-form" autocomplete="off">
            ${campo("Funcionário", "dcCol", selectHtml("dcCol", "", "required"), true)}
            ${campo("Tipo", "dcTipo", selectHtml("dcTipo", opts(Object.entries(TIPOS_DOC))))}
            ${campo("Data do documento", "dcData", input("dcData", "date"))}
            ${campo("Título", "dcTitulo", input("dcTitulo", "text", 'maxlength="120" required placeholder="Ex.: Contrato de experiência"'), true)}
            ${campo("Observação", "dcObs", input("dcObs", "text", 'maxlength="200"'), true)}
            ${campo("Arquivo", "dcArq", input("dcArq", "file", 'accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx"'), true)}
            <div class="field"><button class="primary-btn" type="submit" id="dcEnviar">Enviar</button></div>
          </form>
          <div id="dcMsg" class="rt-msg" aria-live="polite"></div>
        </div>
        <div class="module-card" style="margin-top:16px">
          <div class="rt-toolbar"><h2 style="margin:0;flex:1">Arquivo de documentos</h2>
            <div class="field"><label for="dcFiltroCol">Funcionário</label>${selectHtml("dcFiltroCol", "")}</div>
            <div class="field"><label for="dcFiltroTipo">Tipo</label>${selectHtml("dcFiltroTipo", '<option value="">Todos</option>' + opts(Object.entries(TIPOS_DOC)))}</div></div>
          <div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Funcionário</th><th>Tipo</th><th>Título</th><th>Data</th><th>Arquivo</th><th></th></tr></thead><tbody id="dcLista"></tbody></table></div>
        </div>`;
      $("dcData").value = hojeKey();
      $("dcForm").addEventListener("submit", (e) => { e.preventDefault(); this.enviar(); });
      ["dcFiltroCol", "dcFiltroTipo"].forEach((id) => $(id).addEventListener("change", () => this.desenhar()));
    },
    async abrir() {
      await carregarBase();
      const a = $("dcCol").value, b = $("dcFiltroCol").value;
      $("dcCol").innerHTML = opcoesColab(true); $("dcFiltroCol").innerHTML = opcoesColab(false, true);
      if (a) $("dcCol").value = a; if (b) $("dcFiltroCol").value = b;
      const { data, error } = await supabaseClient.from("rh_documentos").select("*").eq("cliente_id", CLIENTE).order("created_at", { ascending: false }).limit(500);
      if (error) { console.error(error); msg($("dcMsg"), erroBanco(error), "err"); this.lista = []; } else this.lista = data || [];
      this.desenhar();
    },
    desenhar() {
      const fc = $("dcFiltroCol").value, ft = $("dcFiltroTipo").value;
      const itens = this.lista.filter((d) => (!fc || d.colaborador_id === fc) && (!ft || d.tipo === ft));
      $("dcLista").innerHTML = itens.length ? itens.map((d) => `<tr><td>${esc(nomeColab(d.colaborador_id))}</td><td>${esc(TIPOS_DOC[d.tipo] || d.tipo)}</td>
        <td><b>${esc(d.titulo)}</b>${d.observacao ? `<br><small>${esc(d.observacao)}</small>` : ""}</td><td>${dataBR(d.data_documento)}</td>
        <td>${d.arquivo_path ? esc(d.arquivo_nome || "arquivo") + ` <small>(${Math.max(1, Math.round((d.arquivo_tamanho || 0) / 1024))} KB)</small>` : "—"}</td>
        <td>${d.arquivo_path ? `<button type="button" class="rt-mini" data-b="${d.id}">Abrir</button> ` : ""}<button type="button" class="rt-mini danger" data-x="${d.id}">Excluir</button></td></tr>`).join("")
        : '<tr><td colspan="6" class="rt-empty">Nenhum documento encontrado.</td></tr>';
      $("dcLista").querySelectorAll("[data-b]").forEach((b) => (b.onclick = () => this.abrirArquivo(b.dataset.b)));
      $("dcLista").querySelectorAll("[data-x]").forEach((b) => (b.onclick = () => this.excluir(b.dataset.x)));
    },
    async enviar() {
      const col = $("dcCol").value, arq = $("dcArq").files && $("dcArq").files[0];
      const dados = { cliente_id: CLIENTE, colaborador_id: col, tipo: $("dcTipo").value, titulo: $("dcTitulo").value.trim(),
        data_documento: $("dcData").value || null, observacao: $("dcObs").value.trim() || null };
      if (arq) {
        const ext = (arq.name.split(".").pop() || "").toLowerCase();
        if (!EXT_OK.includes(ext)) { msg($("dcMsg"), "Tipo de arquivo não permitido. Use PDF, imagem, Word ou Excel.", "err"); return; }
        if (arq.size > MAX_ARQ) { msg($("dcMsg"), "O arquivo passa de 10 MB.", "err"); return; }
        const seguro = arq.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
        const caminho = `${CLIENTE}/${col}/${Date.now()}-${seguro}`;
        $("dcEnviar").disabled = true; msg($("dcMsg"), "Enviando arquivo…");
        const up = await supabaseClient.storage.from("rh-documentos").upload(caminho, arq, { contentType: arq.type || undefined, upsert: false });
        if (up.error) { $("dcEnviar").disabled = false; console.error(up.error); msg($("dcMsg"), "Não foi possível enviar o arquivo. Confira se o bucket “rh-documentos” foi criado pela migração V26.2.", "err"); return; }
        Object.assign(dados, { arquivo_path: caminho, arquivo_nome: arq.name.slice(0, 120), arquivo_tipo: arq.type || ext, arquivo_tamanho: arq.size });
      }
      const { error } = await supabaseClient.from("rh_documentos").insert(dados);
      $("dcEnviar").disabled = false;
      if (error) {
        if (dados.arquivo_path) await supabaseClient.storage.from("rh-documentos").remove([dados.arquivo_path]);
        console.error(error); msg($("dcMsg"), erroBanco(error), "err"); return;
      }
      $("dcTitulo").value = ""; $("dcObs").value = ""; $("dcArq").value = "";
      msg($("dcMsg"), "Documento salvo.", "ok");
      await this.abrir();
    },
    async abrirArquivo(id) {
      const d = this.lista.find((x) => x.id === id); if (!d || !d.arquivo_path) return;
      const { data, error } = await supabaseClient.storage.from("rh-documentos").createSignedUrl(d.arquivo_path, 90);
      if (error || !data) { console.error(error); msg($("dcMsg"), "Não foi possível abrir o arquivo.", "err"); return; }
      window.open(data.signedUrl, "_blank", "noopener");
    },
    async excluir(id) {
      const d = this.lista.find((x) => x.id === id); if (!d) return;
      if (!confirm(`Excluir "${d.titulo}"? O arquivo também será apagado.`)) return;
      if (d.arquivo_path) await supabaseClient.storage.from("rh-documentos").remove([d.arquivo_path]);
      const { error } = await supabaseClient.from("rh_documentos").delete().eq("id", id);
      if (error) { msg($("dcMsg"), erroBanco(error), "err"); return; }
      await this.abrir(); msg($("dcMsg"), "Documento excluído.", "ok");
    },
  };

  /* =====================================================================
     RELATÓRIOS
     ===================================================================== */
  MODULOS.rel = {
    atual: null,
    iniciar() {
      $("x-rel").innerHTML = `
        <div class="module-card">
          <h2>Relatórios</h2>
          <div class="rt-toolbar">
            <div class="field grow"><label for="rlTipo">Relatório</label>${selectHtml("rlTipo", opts([["espelho", "Espelho de ponto"], ["frequencia", "Frequência (faltas e atrasos)"], ["extras", "Horas extras"], ["banco", "Banco de horas"], ["ferias", "Férias e vencimentos"]]))}</div>
            <div class="field grow"><label for="rlCol">Funcionário</label>${selectHtml("rlCol", "")}</div>
            <div class="field"><label for="rlDe">De</label>${input("rlDe", "date")}</div>
            <div class="field"><label for="rlAte">Até</label>${input("rlAte", "date")}</div>
            <button class="primary-btn" id="rlGerar" type="button">Gerar</button>
          </div>
          <div id="rlMsg" class="rt-msg" aria-live="polite"></div>
          <div class="actions" id="rlAcoes" hidden><button class="ghost-btn" id="rlImprimir" type="button">🖨 Imprimir / salvar em PDF</button><button class="ghost-btn" id="rlCsv" type="button">⬇ Exportar CSV</button></div>
          <div id="rlSaida"></div>
        </div>`;
      $("rlDe").value = mesInicio(); $("rlAte").value = hojeKey() < mesFim() ? hojeKey() : mesFim();
      $("rlGerar").onclick = () => this.gerar();
      $("rlImprimir").onclick = () => this.atual && imprimirHTML(this.atual.titulo, this.atual.impressao);
      $("rlCsv").onclick = () => this.atual && baixarCSV(this.atual.arquivo, this.atual.csv);
      $("rlTipo").addEventListener("change", () => { $("rlCol").disabled = $("rlTipo").value === "ferias"; });
    },
    async abrir() { await carregarBase(); const a = $("rlCol").value; $("rlCol").innerHTML = opcoesColab(true, true); if (a) $("rlCol").value = a; },
    async gerar() {
      const tipo = $("rlTipo").value, de = $("rlDe").value, ate = $("rlAte").value, col = $("rlCol").value;
      if (tipo !== "ferias" && (!de || !ate || ate < de)) { msg($("rlMsg"), "Informe um período válido.", "err"); return; }
      msg($("rlMsg"), "Gerando…");
      try {
        const lista = col ? ativos().concat(colabs().filter((c) => c.id === col && c.ativo === false)).filter((c) => c.id === col) : ativos();
        const rotuloPeriodo = `${dataBR(de)} a ${dataBR(ate)}`;
        let r;
        if (tipo === "ferias") r = this.relFerias();
        else {
          const d = await dadosPeriodo(de, ate, col || null);
          const calc = lista.map((c) => ({ c, ...apurarColab(c, de, ate, d) }));
          r = { espelho: () => this.relEspelho(calc, rotuloPeriodo), frequencia: () => this.relFrequencia(calc, rotuloPeriodo),
            extras: () => this.relExtras(calc, rotuloPeriodo), banco: () => this.relBanco(calc, rotuloPeriodo) }[tipo]();
        }
        this.atual = r;
        $("rlSaida").innerHTML = r.tela; $("rlAcoes").hidden = false; msg($("rlMsg"), "");
      } catch (e) { console.error(e); msg($("rlMsg"), erroBanco(e), "err"); }
    },
    cab(titulo, periodo) { return `<h1>${esc(EMPRESA)}</h1><div class="sub">${esc(titulo)}${periodo ? " — " + periodo : ""} · emitido em ${new Date().toLocaleString("pt-BR")}</div>`; },
    tabela(cabs, linhas, numericas = []) {
      return `<div class="rt-table-wrap"><table class="rt-table"><thead><tr>${cabs.map((h, i) => `<th class="${numericas.includes(i) ? "n" : ""}">${h}</th>`).join("")}</tr></thead><tbody>${linhas.map((l) => `<tr>${l.map((c, i) => `<td class="${numericas.includes(i) ? "n" : ""}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    },
    montar(titulo, periodo, arquivo, cabs, linhas, num, textoLinhas) {
      const tab = this.tabela(cabs, linhas, num);
      return { titulo, arquivo, tela: tab, impressao: this.cab(titulo, periodo) + tab.replace("rt-table-wrap", "w").replace(/class="rt-table"/, ""),
        csv: [cabs.map((h) => h.replace(/<[^>]+>/g, "")), ...(textoLinhas || linhas).map((l) => l.map((c) => String(c).replace(/<[^>]+>/g, "")))] };
    },
    relEspelho(calc, periodo) {
      if (!calc.length) throw new Error("Nenhum funcionário para o relatório.");
      const csv = [["Funcionário", "Data", "Dia", "Batidas", "Previsto", "Trabalhado", "Saldo", "Situação", "Observações"]];
      const bloco = calc.map(({ c, ap, banco, escala }) => {
        const R = ap.resumo;
        const linhas = ap.dias.filter((x) => x.status !== "fora_vinculo").map((x) => {
          const obs = [x.feriado ? x.feriado : "", ...x.ocorrencias.map((t) => (TIPOS_OC[t] || [t])[0]), x.atraso ? "atraso " + fmtMin(x.atraso) : ""].filter(Boolean).join(" · ");
          const saldo = ["ok", "extra", "devendo"].includes(x.status) ? fmtSaldo(x.saldo) : (x.extra100 ? "+" + fmtMin(x.extra100) + " (100%)" : "");
          csv.push([c.nome, dataBR(x.data), dowTxt(x.data), x.batidas.join(" "), x.previsto ? fmtMin(x.previsto) : "", x.trabalhado ? fmtMin(x.trabalhado) : "", saldo, (STATUS[x.status] || [x.status])[0], obs]);
          return [dataBR(x.data), dowTxt(x.data), x.batidas.join(" · ") || "—", x.previsto ? fmtMin(x.previsto) : "—", x.trabalhado ? fmtMin(x.trabalhado) : "—", saldo || "—", esc((STATUS[x.status] || [x.status])[0]), esc(obs)];
        });
        const cabs = ["Data", "Dia", "Batidas", "Previsto", "Trabalhado", "Saldo", "Situação", "Observações"];
        const tot = `<p><b>Totais:</b> trabalhadas ${fmtMin(R.trabalhado)} · previstas ${fmtMin(R.previsto)} · extras ${fmtMin(R.extras50 + R.extras100)} · faltas ${R.faltas} (+${R.faltasJustificadas} justificadas) · atrasos ${R.atrasos} (${fmtMin(R.atrasoMin)}) · saldo do banco no período ${fmtSaldo(banco.variacao)}${R.pendencias ? ` · <b>${R.pendencias} dia(s) com pendência</b>` : ""}</p>`;
        return { c, escala, cabs, linhas, tot };
      });
      const tela = bloco.map((b) => `<h3>${esc(b.c.nome)} <small>${esc(b.c.cargo || "")} · escala ${esc(b.escala.nome)}</small></h3>${this.tabela(b.cabs, b.linhas, [3, 4, 5])}<p class="rt-note">${b.tot.replace(/<\/?p>/g, "")}</p>`).join("");
      const impressao = this.cab("Espelho de ponto", periodo) + bloco.map((b, i) => `<h2>${esc(b.c.nome)} — ${esc(b.c.cargo || "")}</h2><div class="sub">Escala: ${esc(b.escala.nome)}</div>
        <table><thead><tr>${b.cabs.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${b.linhas.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>${b.tot}
        <div class="assin"><div>${esc(b.c.nome)}</div><div>Responsável pelo RH</div></div>${i < bloco.length - 1 ? '<div class="quebra"></div>' : ""}`).join("");
      return { titulo: "Espelho de ponto", arquivo: "espelho-de-ponto.csv", tela, impressao, csv };
    },
    relFrequencia(calc, periodo) {
      const linhas = calc.map(({ c, ap }) => { const R = ap.resumo; const base = R.diasTrabalhados + R.faltas; return [esc(c.nome), R.diasTrabalhados, R.faltas, R.faltasJustificadas, R.atrasos, fmtMin(R.atrasoMin), R.afastados, R.ferias, R.pendencias, base ? Math.round((R.diasTrabalhados / base) * 100) + "%" : "—"]; });
      return this.montar("Frequência", periodo, "frequencia.csv", ["Funcionário", "Dias trab.", "Faltas", "Justificadas", "Atrasos", "Tempo de atraso", "Dias afastado", "Dias de férias", "Pendências", "Assiduidade"], linhas, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    },
    relExtras(calc, periodo) {
      const linhas = calc.map(({ c, ap, escala }) => {
        const R = ap.resumo, h50 = R.extras50 - 0, h100 = R.extras100;
        const valorHora = c.salario_base ? Number(c.salario_base) / 220 : null;
        const estim = valorHora ? (R.extrasAPagar - R.extras100) / 60 * valorHora * (1 + escala.adicional_extra_pct / 100) + R.extras100 / 60 * valorHora * (1 + escala.adicional_dom_feriado_pct / 100) : null;
        return [esc(c.nome), fmtMin(h50), fmtMin(h100), fmtMin(R.extrasNoBanco), fmtMin(R.extrasAPagar), estim !== null ? moeda(estim) : "—"];
      });
      const r = this.montar("Horas extras", periodo, "horas-extras.csv", ["Funcionário", `Extras (adicional da escala)`, "Folga/domingo/feriado (100%)", "Foram para o banco", "A pagar (minutos totais)", "Valor estimado a pagar"], linhas, [1, 2, 3, 4, 5]);
      r.tela += '<p class="rt-note">Valor estimado = salário base ÷ 220 h × horas × (1 + adicional). É uma estimativa para conferência: o cálculo oficial é feito pela folha de pagamento.</p>';
      r.impressao += "<p>Valor estimado = salário base ÷ 220 h × horas × (1 + adicional). Estimativa para conferência; o cálculo oficial é da folha.</p>";
      return r;
    },
    relBanco(calc, periodo) {
      const linhas = calc.map(({ c, banco, escala }) => [esc(c.nome), escala.usa_banco_horas ? "Sim" : "Não", fmtSaldo(banco.anterior), fmtSaldo(banco.variacao), fmtSaldo(banco.lancamentos), fmtSaldo(banco.final)]);
      return this.montar("Banco de horas", periodo, "banco-de-horas.csv", ["Funcionário", "Usa banco", "Saldo anterior", "Variação no período", "Compensações/ajustes", "Saldo final"], linhas, [2, 3, 4, 5]);
    },
    relFerias() {
      const hoje = hojeKey(), linhas = [];
      ativos().forEach((c) => {
        if (!c.data_admissao) { linhas.push([esc(c.nome), "—", "—", "Sem data de admissão"]); return; }
        E.periodosFerias(c.data_admissao, hoje).filter((p) => p.completo).forEach((p) => {
          const usados = MODULOS.ferias.diasDoPeriodo(c.id, p.aquisitivo_inicio);
          const st = usados >= 30 ? "Regularizado" : p.concessivo_fim < hoje ? "VENCIDA" : "A programar" + (usados ? ` (${usados}/30 dias)` : "");
          linhas.push([esc(c.nome), `${dataBR(p.aquisitivo_inicio)} a ${dataBR(p.aquisitivo_fim)}`, dataBR(p.concessivo_fim), st]);
        });
      });
      return this.montar("Férias e vencimentos", "", "ferias.csv", ["Funcionário", "Período aquisitivo", "Conceder até", "Situação"], linhas, []);
    },
  };
  // as férias precisam estar carregadas para o relatório de vencimentos
  const abrirOriginal = MODULOS.rel.abrir.bind(MODULOS.rel);
  MODULOS.rel.abrir = async function () { await abrirOriginal(); if (!MODULOS.ferias.lista.length) await MODULOS.ferias.carregar().catch(() => {}); };
  document.dispatchEvent(new CustomEvent("rh-extra-2-pronto"));
})();
