/* River Tech Central V26 — motor de apuração do Controle RH.
   Recebe o ponto digital (rh_registros), a escala, as ocorrências e os feriados e devolve,
   dia a dia: horas trabalhadas, previstas, saldo, extras, faltas, atrasos e pendências.
   Não acessa o banco nem a tela: pode ser testado sozinho. Datas são textos "AAAA-MM-DD".

   REGRAS (CLT simplificada — confirme com o contador antes de usar para folha):
   - Dia previsto = dia de trabalho da escala, exceto feriado, férias e afastamento.
   - Horas trabalhadas = soma dos pares entrada→saída (a entrada define o dia).
   - Só 2 batidas no dia e escala com intervalo automático: desconta o intervalo se trabalhou > 6h.
   - Tolerância diária (padrão 10 min): saldo dentro da tolerância vira zero.
   - Falta justificada / atestado / folga compensada abonam o dia; atraso justificado abona minutos.
   - Falta sem justificativa NÃO entra no banco de horas (é desconto em folha).
   - Saldo positivo: crédito no banco (ou extra a pagar, se a escala não usa banco de horas).
   - Trabalho em dia previsto de folga/domingo/feriado: extra a pagar com adicional de 100% (configurável).
   - Dias com batida faltando ficam como "pendência" e não entram em nenhum total até serem ajustados. */
(function (raiz) {
  const MAX_TURNO = 16 * 60;
  const p2 = (n) => String(n).padStart(2, "0");
  const diaKey = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const horaTxt = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const paraData = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d, 12, 0, 0); };
  const somaDias = (k, n) => { const d = paraData(k); d.setDate(d.getDate() + n); return diaKey(d); };
  const minDeHora = (t) => { const [h, m] = String(t || "00:00").split(":").map(Number); return h * 60 + (m || 0); };
  const dowDe = (k) => paraData(k).getDay();
  const TIPOS_AFASTAMENTO = ["afastamento_doenca", "afastamento_acidente", "licenca_maternidade", "licenca_paternidade", "afastamento_outro"];
  const TIPOS_ABONO_TOTAL = ["falta_justificada", "atestado", "folga_compensada"];

  // Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher)
  function pascoa(ano) {
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(ano, mes - 1, dia, 12, 0, 0);
  }

  function feriadosNacionais(ano) {
    const mapa = new Map();
    const fixo = (mm, dd, nome) => mapa.set(`${ano}-${p2(mm)}-${p2(dd)}`, nome);
    fixo(1, 1, "Confraternização Universal"); fixo(4, 21, "Tiradentes"); fixo(5, 1, "Dia do Trabalho");
    fixo(9, 7, "Independência do Brasil"); fixo(10, 12, "Nossa Senhora Aparecida"); fixo(11, 2, "Finados");
    fixo(11, 15, "Proclamação da República"); fixo(12, 25, "Natal");
    if (ano >= 2024) fixo(11, 20, "Consciência Negra");
    const sexta = pascoa(ano); sexta.setDate(sexta.getDate() - 2);
    mapa.set(diaKey(sexta), "Sexta-feira Santa");
    return mapa;
  }

  // Une feriados nacionais (de todos os anos do período) com os cadastrados pela empresa.
  function mapaFeriados(de, ate, cadastrados) {
    const mapa = new Map();
    for (let a = Number(de.slice(0, 4)); a <= Number(ate.slice(0, 4)); a++) feriadosNacionais(a).forEach((v, k) => mapa.set(k, v));
    (cadastrados || []).forEach((f) => mapa.set(String(f.data).slice(0, 10), f.nome));
    return mapa;
  }

  // Sem escala cadastrada: segunda a sexta, carga = jornada do colaborador.
  function escalaPadrao(colab) {
    const min = Number(colab && colab.jornada_minutos) || 480;
    return {
      id: null, nome: "Padrão (seg–sex)", dias_semana: [1, 2, 3, 4, 5], entrada: "08:00", saida: "17:00",
      intervalo_minutos: 60, minutos_dia: min, minutos_sabado: null, tolerancia_minutos: 10,
      desconta_intervalo_auto: true, usa_banco_horas: true, adicional_extra_pct: 50, adicional_dom_feriado_pct: 100, _padrao: true,
    };
  }
  const escalaDoColab = (colab, escalas) =>
    (colab && colab.escala_id && (escalas || []).find((e) => e.id === colab.escala_id)) || escalaPadrao(colab);

  // Pareia entradas e saídas (mesma lógica do acompanhamento existente), guardando as batidas de cada dia.
  function parearDias(regsOrdenados) {
    const dias = {};
    const dia = (k) => dias[k] || (dias[k] = { batidas: [], trab: 0, pares: 0, anom: new Set(), primeiraEntrada: null });
    let aberto = null;
    for (const r of regsOrdenados) {
      const k = diaKey(r.t);
      const d = dia(k);
      d.batidas.push(horaTxt(r.t));
      if (r.tipo === "entrada") {
        if (aberto) dia(diaKey(aberto.t)).anom.add("saida_faltando");
        aberto = r;
        if (!d.primeiraEntrada) d.primeiraEntrada = r.t;
      } else {
        if (!aberto) { d.anom.add("entrada_faltando"); continue; }
        const diff = (r.t - aberto.t) / 60000;
        if (diff > MAX_TURNO) { dia(diaKey(aberto.t)).anom.add("saida_faltando"); d.anom.add("entrada_faltando"); aberto = null; continue; }
        const dd = dia(diaKey(aberto.t));
        dd.trab += diff; dd.pares += 1;
        aberto = null;
      }
    }
    if (aberto) {
      const dd = dia(diaKey(aberto.t));
      dd.anom.add((Date.now() - aberto.t) / 60000 < MAX_TURNO ? "em_andamento" : "saida_faltando");
    }
    return dias;
  }

  /**
   * apurar({ colab, escala, de, ate, registros, ocorrencias, feriados, ferias, hoje })
   *  registros: [{ registrado_em, tipo, cancelado }]   ocorrencias: linhas de rh_ocorrencias
   *  feriados: Map (use mapaFeriados)                  ferias: linhas de rh_ferias
   */
  function apurar(o) {
    const colab = o.colab, escala = o.escala || escalaDoColab(colab, []);
    const hoje = o.hoje || diaKey(new Date());
    const tol = Number(escala.tolerancia_minutos) || 0;
    const dowTrab = (escala.dias_semana || []).map(Number);
    const admissao = colab.data_admissao ? String(colab.data_admissao).slice(0, 10) : null;
    const demissao = colab.data_demissao ? String(colab.data_demissao).slice(0, 10) : null;

    const regs = (o.registros || [])
      .filter((r) => !r.cancelado && (r.colaborador_id === undefined || r.colaborador_id === colab.id))
      .map((r) => ({ ...r, t: new Date(r.registrado_em) }))
      .sort((a, b) => a.t - b.t);
    const pares = parearDias(regs);

    const ocors = (o.ocorrencias || []).filter((x) => x.colaborador_id === colab.id);
    const feriasLista = (o.ferias || []).filter((x) => x.colaborador_id === colab.id && x.status !== "cancelada" && x.gozo_inicio && x.gozo_fim);
    const cobre = (x, k) => {
      const ini = String(x.data_inicio).slice(0, 10);
      const fim = x.data_fim ? String(x.data_fim).slice(0, 10) : (TIPOS_AFASTAMENTO.includes(x.tipo) ? "9999-12-31" : ini);
      return k >= ini && k <= fim;
    };

    const dias = [];
    const R = { previsto: 0, trabalhado: 0, saldoBanco: 0, creditos: 0, debitos: 0, extras50: 0, extras100: 0, extrasNoBanco: 0, extrasAPagar: 0,
      faltas: 0, faltasMin: 0, faltasJustificadas: 0, atrasos: 0, atrasoMin: 0, pendencias: 0, diasTrabalhados: 0, folgasTrabalhadas: 0, afastados: 0, ferias: 0, feriados: 0 };

    for (let k = o.de; k <= o.ate; k = somaDias(k, 1)) {
      const dow = dowDe(k);
      const linha = { data: k, dow, status: "folga", previsto: 0, trabalhado: 0, abono: 0, saldo: 0, atraso: 0, extra50: 0, extra100: 0,
        batidas: [], ocorrencias: [], feriado: null, nota: "" };

      if ((admissao && k < admissao) || (demissao && k > demissao)) { linha.status = "fora_vinculo"; dias.push(linha); continue; }

      const par = pares[k];
      if (par) linha.batidas = par.batidas;
      const occ = ocors.filter((x) => cobre(x, k));
      linha.ocorrencias = occ.map((x) => x.tipo);
      const afast = occ.find((x) => TIPOS_AFASTAMENTO.includes(x.tipo));
      const fer = feriasLista.find((f) => k >= String(f.gozo_inicio).slice(0, 10) && k <= String(f.gozo_fim).slice(0, 10));
      const feriado = o.feriados ? o.feriados.get(k) : null;
      linha.feriado = feriado || null;

      const prevBase = dowTrab.includes(dow) ? (dow === 6 && escala.minutos_sabado != null ? Number(escala.minutos_sabado) : Number(escala.minutos_dia)) : 0;
      const previsto = (afast || fer || feriado) ? 0 : prevBase;
      linha.previsto = previsto;

      if (k > hoje) { linha.status = "futuro"; dias.push(linha); continue; }

      if (par && (par.anom.has("saida_faltando") || par.anom.has("entrada_faltando"))) { linha.status = "pendencia"; R.pendencias++; dias.push(linha); continue; }
      if (par && par.anom.has("em_andamento")) { linha.status = "andamento"; dias.push(linha); continue; }

      let trab = par ? par.trab : 0;
      if (trab > 0 && escala.desconta_intervalo_auto && Number(escala.intervalo_minutos) > 0 && par.pares === 1 && trab > 360) {
        trab -= Number(escala.intervalo_minutos);
        linha.nota = "intervalo descontado automaticamente";
      }
      trab = Math.max(0, Math.round(trab));
      linha.trabalhado = trab;

      const abonoTotal = occ.some((x) => TIPOS_ABONO_TOTAL.includes(x.tipo));
      const abonoAtraso = occ.filter((x) => x.tipo === "atraso_justificado").reduce((s, x) => s + (Number(x.minutos) || 0), 0);

      if (previsto === 0) {
        if (trab > 0) {
          // trabalhou em folga, domingo, feriado, férias ou afastamento
          linha.status = "folga_trabalhada";
          linha.extra100 = trab;
          R.extras100 += trab; R.extrasAPagar += trab; R.folgasTrabalhadas++; R.trabalhado += trab; R.diasTrabalhados++;
        } else if (afast) { linha.status = "afastamento"; R.afastados++; }
        else if (fer) { linha.status = "ferias"; R.ferias++; }
        else if (feriado) { linha.status = "feriado"; R.feriados++; }
        else linha.status = "folga";
        dias.push(linha);
        continue;
      }

      // dia previsto de trabalho
      R.previsto += previsto;
      if (trab === 0) {
        if (abonoTotal) { linha.status = "abonado"; linha.abono = previsto; R.faltasJustificadas++; }
        else { linha.status = "falta"; R.faltas++; R.faltasMin += previsto; }
        dias.push(linha);
        continue;
      }

      R.trabalhado += trab; R.diasTrabalhados++;
      const falta = Math.max(0, previsto - trab);
      const abono = abonoTotal ? falta : Math.min(abonoAtraso, falta);
      linha.abono = abono;
      let net = trab + abono - previsto;
      if (Math.abs(net) <= tol) net = 0;
      linha.saldo = net;

      // atraso: primeira entrada depois do horário da escala + tolerância
      if (par.primeiraEntrada && !abonoTotal) {
        const min = par.primeiraEntrada.getHours() * 60 + par.primeiraEntrada.getMinutes();
        const atraso = min - minDeHora(escala.entrada) - abonoAtraso;
        if (atraso > tol) { linha.atraso = atraso; R.atrasos++; R.atrasoMin += atraso; }
      }

      if (net > 0) {
        linha.extra50 = net; R.extras50 += net; R.creditos += net;
        if (escala.usa_banco_horas) { R.extrasNoBanco += net; R.saldoBanco += net; } else { R.extrasAPagar += net; }
        linha.status = "extra";
      } else if (net < 0) {
        R.debitos += -net;
        if (escala.usa_banco_horas) R.saldoBanco += net;
        linha.status = "devendo";
      } else linha.status = "ok";
      dias.push(linha);
    }

    return { dias, resumo: R, escala };
  }

  // Saldo do banco: lançamentos manuais antes do período (saldo anterior) + variação + lançamentos do período
  function bancoDeHoras(apuracao, lancamentos, de, ate) {
    const ls = lancamentos || [];
    const anterior = ls.filter((l) => String(l.data).slice(0, 10) < de).reduce((s, l) => s + l.minutos, 0);
    const noPeriodo = ls.filter((l) => { const d = String(l.data).slice(0, 10); return d >= de && d <= ate; }).reduce((s, l) => s + l.minutos, 0);
    const variacao = apuracao.resumo.saldoBanco;
    return { anterior, variacao, lancamentos: noPeriodo, final: anterior + variacao + noPeriodo };
  }

  // Períodos de férias: aquisitivo (12 meses a partir da admissão) e concessivo (12 meses seguintes).
  function periodosFerias(admissao, hoje) {
    if (!admissao) return [];
    const adm = String(admissao).slice(0, 10);
    const out = [];
    for (let i = 0; i < 60; i++) {
      const ini = adicionarAnos(adm, i);
      const fimAq = somaDias(adicionarAnos(adm, i + 1), -1);
      if (ini > hoje) break;
      out.push({ aquisitivo_inicio: ini, aquisitivo_fim: fimAq, concessivo_fim: somaDias(adicionarAnos(adm, i + 2), -1), completo: fimAq < hoje });
    }
    return out;
  }
  function adicionarAnos(k, n) {
    const [y, m, d] = k.split("-").map(Number);
    const dt = new Date(y + n, m - 1, d, 12, 0, 0);
    if (dt.getMonth() !== m - 1) dt.setDate(0); // 29/02 em ano não bissexto
    return diaKey(dt);
  }

  const fmtMin = (m) => { m = Math.round(m); return `${Math.floor(Math.abs(m) / 60)}h${p2(Math.abs(m) % 60)}`; };
  const fmtSaldo = (m) => { m = Math.round(m); return m === 0 ? "0h00" : `${m > 0 ? "+" : "-"}${fmtMin(m)}`; };

  raiz.RhEngine = { apurar, bancoDeHoras, periodosFerias, feriadosNacionais, mapaFeriados, escalaPadrao, escalaDoColab, parearDias,
    somaDias, diaKey, paraData, fmtMin, fmtSaldo, minDeHora, TIPOS_AFASTAMENTO };
})(typeof window !== "undefined" ? window : globalThis);
