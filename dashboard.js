(async () => {
  const ctx = await protegerModulo('dashboard', 'Dashboard');
  if (!ctx) return;

  const $ = id => document.getElementById(id);
  const supabase = window.supabaseClient;

  if (!supabase) {
    console.error('Supabase não inicializado.');
    return;
  }

  if ($('out')) $('out').onclick = sairModulo;

  const CLIENTE_ID = ctx.access.cliente_id;
  const CFG = 'river_dash_' + CLIENTE_ID;

  // =====================================================
  // FONTES DE DADOS
  // =====================================================

  const FONTES = {
    erp: 'erp',
    csv: 'csv',
    api: 'api'
  };

  function obterFonte() {
    const valor = $('mode')?.value || 'erp';

    // Compatibilidade com configuração antiga.
    if (valor === 'supabase') return 'csv';

    return valor;
  }

  function definirFonte(valor) {
    const seletor = $('mode');
    if (!seletor) return;

    const fonte = valor === 'supabase' ? 'csv' : valor;

    if ([FONTES.erp, FONTES.csv, FONTES.api].includes(fonte)) {
      seletor.value = fonte;
    } else {
      seletor.value = FONTES.erp;
    }
  }

  // =====================================================
  // DATAS
  // =====================================================

  const hojeLocal = () => {
    const d = new Date();
    return new Date(
      d.getTime() - d.getTimezoneOffset() * 60000
    ).toISOString().slice(0, 10);
  };

  const deslocar = (data, n) => {
    const d = new Date(data + 'T12:00:00');
    d.setDate(d.getDate() + n);

    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
  };

  const fimPadrao = hojeLocal();

  if ($('dateEnd') && !$('dateEnd').value) {
    $('dateEnd').value = fimPadrao;
  }

  if ($('dateStart') && !$('dateStart').value) {
    $('dateStart').value = deslocar(fimPadrao, -29);
  }

  // =====================================================
  // ESTADO
  // =====================================================

  let current = {
    fonte: 'erp',
    faturamento: 0,
    vendas: 0,
    ticket: null,
    clientes: null,
    produtosTotal: null,
    crescimento: null,
    meta: null,
    labels: [],
    serie: [],
    produtos: [],
    categorias: [],
    custos: null,
    estoque: null,
    periodo: null
  };

  let productPage = 1;
  let productTotalFiltered = 0;
  let productSearchTimer = null;
  let productRequestId = 0;

  let csvRegistros = [];

  const esc = (v = '') =>
    String(v).replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));

  const has = v =>
    v !== null &&
    v !== undefined &&
    v !== '' &&
    Number.isFinite(Number(v));

  const money = v =>
    has(v)
      ? Number(v).toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL'
        })
      : '—';

  const number = v =>
    has(v)
      ? Number(v).toLocaleString('pt-BR')
      : '—';

  const pct = v =>
    has(v)
      ? `${Number(v).toLocaleString('pt-BR', {
          maximumFractionDigits: 1
        })}%`
      : '—';

  function aviso(tipo, texto) {
    const a = $('dashAlert');
    if (!a) return;

    if (!texto) {
      a.hidden = true;
      a.textContent = '';
      return;
    }

    a.hidden = false;
    a.className = 'dash-warn' + (tipo === 'err' ? ' err' : '');
    a.textContent = texto;
  }

  function definirMensagem(texto) {
    if ($('dashMsg')) $('dashMsg').textContent = texto;
  }

  // =====================================================
  // PERÍODO
  // =====================================================

  function periodo() {
    const ini = $('dateStart')?.value;
    const fim = $('dateEnd')?.value;

    if (!ini || !fim) {
      throw new Error('Informe a data inicial e a data final.');
    }

    if (ini > fim) {
      throw new Error(
        'A data inicial não pode ser posterior à data final.'
      );
    }

    const quantidade =
      Math.round(
        (
          new Date(fim + 'T12:00:00') -
          new Date(ini + 'T12:00:00')
        ) / 86400000
      ) + 1;

    if (quantidade > 366) {
      throw new Error(
        'Selecione um período de no máximo 366 dias.'
      );
    }

    return {
      ini,
      fim,
      label:
        new Date(ini + 'T12:00:00').toLocaleDateString('pt-BR') +
        ' até ' +
        new Date(fim + 'T12:00:00').toLocaleDateString('pt-BR')
    };
  }

  // =====================================================
  // NORMALIZAÇÃO
  // =====================================================

  function normalizarProdutos(lista) {
    if (!Array.isArray(lista)) return [];

    return lista.map(p => {
      if (Array.isArray(p)) {
        return {
          nome: p[0] || 'Produto sem nome',
          quantidade: p[1] ?? null,
          codigo: '',
          categoria: '',
          preco: null,
          ativo: true,
          faturamento: null,
          estoque: null
        };
      }

      return {
        id: p.id || p.produto_id || null,
        nome: p.nome || p.name || p.produto || 'Produto sem nome',
        codigo: p.codigo || p.codigo_barras || p.code || '',
        categoria: p.categoria || p.category || '',
        preco: p.preco ?? p.preco_venda ?? p.price ?? null,
        ativo: p.ativo !== false && p.active !== false,
        quantidade:
          p.quantidade ??
          p.quantidade_vendida ??
          p.total ??
          null,
        faturamento: p.faturamento ?? null,
        estoque: p.estoque_atual ?? null,
        cobertura: p.cobertura_dias ?? null,
        situacao: p.situacao || ''
      };
    });
  }

  function normalizarCategorias(lista) {
    if (!Array.isArray(lista)) return [];

    return lista.map(c => {
      if (Array.isArray(c)) {
        return {
          id: null,
          categoria_id: null,
          nome: String(c[0] || 'Sem categoria'),
          total: Number(c[1]) || 0,
          faturamento: null,
          produtos: null
        };
      }

      const id = c.categoria_id || c.id || c.category_id || null;

      return {
        id,
        categoria_id: id,
        nome: String(
          c.nome ||
          c.categoria ||
          c.name ||
          'Sem categoria'
        ),
        total: Number(
          c.total ??
          c.quantidade ??
          c.produtos ??
          c.quantidade_vendida ??
          c.value
        ) || 0,
        faturamento: has(c.faturamento)
          ? Number(c.faturamento)
          : null,
        produtos: has(c.produtos) ? Number(c.produtos) : null
      };
    });
  }

  // =====================================================
  // INDICADORES
  // =====================================================

  function renderKpis(d) {
    if (!$('kpis')) return;

    $('kpis').innerHTML = `
      <div class="dash-kpi">
        <span>Faturamento</span>
        <strong>${money(d.faturamento)}</strong>
        <small>Vendas consideradas no período</small>
      </div>

      <div class="dash-kpi">
        <span>Vendas</span>
        <strong>${number(d.vendas)}</strong>
        <small>Transações não canceladas</small>
      </div>

      <div class="dash-kpi">
        <span>Ticket médio</span>
        <strong>${money(d.ticket)}</strong>
        <small>Faturamento ÷ vendas</small>
      </div>

      <div class="dash-kpi">
        <span>Clientes cadastrados</span>
        <strong>${number(d.clientes)}</strong>
        <small>${
          d.clientes === null
            ? 'Informação não disponível nesta fonte'
            : 'Total disponível no cadastro'
        }</small>
      </div>
    `;
  }

  // =====================================================
  // GRÁFICO
  // =====================================================

  function drawChart(values = [], labels = []) {
    const canvas = $('salesChart');
    if (!canvas || !canvas.parentElement) return;

    const box = canvas.parentElement;
    const ratio = window.devicePixelRatio || 1;
    const w = Math.max(300, box.clientWidth);
    const h = 300;

    canvas.width = w * ratio;
    canvas.height = h * ratio;
    canvas.style.height = h + 'px';

    const c = canvas.getContext('2d');

    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, w, h);

    values = values.map(v => Number(v) || 0);

    if (!values.length) {
      c.fillStyle = '#8395a5';
      c.font = '14px Arial';
      c.textAlign = 'center';
      c.fillText(
        'Sem vendas no período selecionado',
        w / 2,
        h / 2
      );

      if ($('chartLabels')) $('chartLabels').innerHTML = '';
      return;
    }

    const pad = {
      l: 65,
      r: 16,
      t: 18,
      b: 30
    };

    const cw = w - pad.l - pad.r;
    const ch = h - pad.t - pad.b;
    const max = Math.max(...values, 1) * 1.15;

    c.strokeStyle = '#e5edf4';
    c.lineWidth = 1;
    c.font = '11px Arial';
    c.fillStyle = '#8395a5';
    c.textAlign = 'right';

    for (let i = 0; i < 5; i++) {
      const y = pad.t + ch * i / 4;

      c.beginPath();
      c.moveTo(pad.l, y);
      c.lineTo(w - pad.r, y);
      c.stroke();

      c.fillText(
        money(max - max * i / 4),
        pad.l - 7,
        y + 4
      );
    }

    const pts = values.map((v, i) => [
      pad.l + (
        values.length > 1
          ? i / (values.length - 1)
          : 0.5
      ) * cw,
      pad.t + ch - (v / max) * ch
    ]);

    c.strokeStyle = '#1687e8';
    c.lineWidth = 3;
    c.lineJoin = 'round';
    c.beginPath();

    pts.forEach((p, i) =>
      i ? c.lineTo(...p) : c.moveTo(...p)
    );

    c.stroke();

    c.fillStyle = '#1687e8';

    pts.forEach(p => {
      c.beginPath();
      c.arc(p[0], p[1], 3.5, 0, Math.PI * 2);
      c.fill();
    });

    const passo = Math.max(1, Math.ceil(labels.length / 6));

    if ($('chartLabels')) {
      $('chartLabels').style.cssText =
        'display:flex;justify-content:space-between;' +
        'font-size:11px;color:#8395a5;padding:4px 4px 0 65px';

      $('chartLabels').innerHTML = labels
        .filter((_, i) =>
          i % passo === 0 || i === labels.length - 1
        )
        .map(esc)
        .map(x => `<span>${x}</span>`)
        .join('');
    }
  }

  // =====================================================
  // PRODUTOS — PAGINAÇÃO LOCAL
  // =====================================================

  function renderProdutos(produtos) {
    const area = $('products');
    if (!area) return;

    const pesquisa = String(
      $('productSearch')?.value || ''
    ).trim().toLowerCase();

    const porPagina = Number(
      $('productPageSize')?.value || 10
    );

    const filtrados = produtos.filter(p => {
      const nome = String(p.nome || '').toLowerCase();
      const codigo = String(p.codigo || '').toLowerCase();

      return nome.includes(pesquisa) ||
        codigo.includes(pesquisa);
    });

    const total = filtrados.length;
    const totalPaginas = Math.max(1, Math.ceil(total / porPagina));

    productPage = Math.min(productPage, totalPaginas);
    productPage = Math.max(1, productPage);

    const inicio = (productPage - 1) * porPagina;
    const pagina = filtrados.slice(inicio, inicio + porPagina);

    if (!total) {
      area.innerHTML = `
        <div class="dash-empty">
          ${pesquisa
            ? 'Nenhum produto encontrado para essa pesquisa.'
            : 'Nenhum produto cadastrado para esta empresa.'}
        </div>
      `;
    } else {
      area.innerHTML = `
        <div class="dash-product-list">
          ${pagina.map(p => `
            <div class="dash-product-item">
              <div>
                <strong>${esc(p.nome)}</strong>
                <small>
                  ${p.codigo
                    ? 'Código: ' + esc(p.codigo) + ' · '
                    : ''}
                  ${esc(p.categoria || 'Sem categoria')}
                  ·
                  ${p.ativo === false ? 'Inativo' : 'Ativo'}
                  ${
                    p.quantidade !== null &&
                    p.quantidade !== undefined
                      ? ' · Vendidos: ' + number(p.quantidade)
                      : ''
                  }
                  ${
                    p.estoque !== null
                      ? ' · Estoque: ' + number(p.estoque)
                      : ''
                  }
                </small>
              </div>
              <b>${money(p.preco)}</b>
            </div>
          `).join('')}
        </div>
      `;
    }

    if ($('productPageInfo')) {
      $('productPageInfo').textContent = total
        ? `Exibindo ${number(inicio + 1)} a ${number(
            Math.min(inicio + porPagina, total)
          )} de ${number(total)} produtos · Página ${productPage} de ${totalPaginas}`
        : 'Nenhum produto encontrado';
    }

    if ($('productPrev')) {
      $('productPrev').disabled = productPage <= 1;
    }

    if ($('productNext')) {
      $('productNext').disabled = productPage >= totalPaginas;
    }
  }

  // =====================================================
  // CATEGORIAS
  // =====================================================

  function renderCategorias(produtos, categoriasRecebidas = []) {
    const area = $('categories');
    if (!area) return;

    let categorias = [];

    if (categoriasRecebidas.length) {
      categorias = categoriasRecebidas;
    } else {
      const grupos = {};

      produtos.forEach(p => {
        const nome = String(
          p.categoria || 'Sem categoria'
        ).trim() || 'Sem categoria';

        grupos[nome] = (grupos[nome] || 0) + 1;
      });

      categorias = Object.entries(grupos).map(([nome, total]) => ({
        nome,
        total,
        faturamento: null
      }));
    }

    categorias.sort((a, b) => {
      if (a.faturamento !== null && b.faturamento !== null) {
        return b.faturamento - a.faturamento;
      }
      return b.total - a.total;
    });

    if (!categorias.length) {
      area.innerHTML = `
        <div class="dash-empty">
          Ainda não existem categorias disponíveis.
        </div>
      `;
      return;
    }

    const fonteERP = obterFonte() === 'erp';

    area.innerHTML = `
      <div class="dash-category-list">
        ${categorias.map(c => `
          <div class="dash-category-item">
            <span>${esc(c.nome)}</span>
            <strong>${
              fonteERP
                ? money(c.faturamento)
                : number(c.total)
            }</strong>
          </div>
        `).join('')}
      </div>

      <small>
        ${
          fonteERP
            ? 'Faturamento por categoria no período selecionado.'
            : 'Quantidade de produtos por categoria.'
        }
      </small>
    `;
  }

  // =====================================================
  // CUSTOS ERP
  // =====================================================

  function renderCustos(custos) {
    const area = $('costSummary');
    if (!area) return;

    if (!custos) {
      area.innerHTML = `
        <div class="dash-empty">
          Dados de custos não disponíveis nesta fonte.
        </div>
      `;
      return;
    }

    area.innerHTML = `
      <div class="dash-category-list">
        <div class="dash-category-item">
          <span>Faturamento com custo conhecido</span>
          <strong>${money(custos.faturamento_com_custo)}</strong>
        </div>

        <div class="dash-category-item">
          <span>Faturamento sem custo histórico</span>
          <strong>${money(custos.faturamento_sem_custo)}</strong>
        </div>

        <div class="dash-category-item">
          <span>Custo histórico conhecido</span>
          <strong>${money(custos.custo_historico_conhecido)}</strong>
        </div>

        <div class="dash-category-item">
          <span>Margem conhecida</span>
          <strong>${money(custos.margem_conhecida)}</strong>
        </div>

        <div class="dash-category-item">
          <span>Itens com custo</span>
          <strong>${number(custos.itens_com_custo)}</strong>
        </div>

        <div class="dash-category-item">
          <span>Itens sem custo</span>
          <strong>${number(custos.itens_sem_custo)}</strong>
        </div>
      </div>

      <small>
        ${
          custos.margem_completa
            ? 'Todos os itens possuem custo histórico.'
            : 'Margem parcial: existem itens sem custo histórico. Não representa a margem total da empresa.'
        }
      </small>
    `;
  }

  // =====================================================
  // ALERTAS DE ESTOQUE ERP
  // =====================================================

  function renderEstoque(estoque) {
  const alertas = estoque?.alertas || {};

  const grupos = [
    {
      id: 'productsWithoutSales',
      titulo: 'Produtos sem vendas',
      lista: alertas.sem_vendas || []
    },
    {
      id: 'productsOutOfStock',
      titulo: 'Produtos sem estoque',
      lista: alertas.sem_estoque || []
    },
    {
      id: 'productsNegativeStock',
      titulo: 'Estoque negativo',
      lista: alertas.estoque_negativo || []
    },
    {
      id: 'productsRuptureRisk',
      titulo: 'Risco de ruptura',
      lista: alertas.risco_ruptura || []
    }
  ];

  grupos.forEach(grupo => {
    const area = $(grupo.id);
    if (!area) return;

    area.innerHTML = `
      <strong>${number(grupo.lista.length)}</strong>
      <small>${esc(grupo.titulo)}</small>
    `;
  });

  const tabela = $('stockAlertsTable');
  if (!tabela) return;

  const todos = [
    ...(alertas.estoque_negativo || []),
    ...(alertas.sem_estoque || []),
    ...(alertas.risco_ruptura || [])
  ];

  const unicos = Array.from(
    new Map(
      todos.map(p => [
        String(p.produto_id || p.produto || ''),
        p
      ])
    ).values()
  );

  const situacaoTexto = p => {
    const situacoes = {
      estoque_negativo: 'Estoque negativo',
      sem_estoque: 'Sem estoque',
      ruptura_critica: 'Ruptura crítica',
      ruptura_atencao: 'Atenção à ruptura',
      abaixo_minimo: 'Abaixo do mínimo'
    };

    return situacoes[p.situacao] || 'Verificar estoque';
  };

  if (tabela.tagName === 'TBODY') {
    const colunas = Math.max(
      1,
      tabela.closest('table')?.querySelectorAll('thead th').length || 4
    );

    if (!unicos.length) {
      tabela.innerHTML = `
        <tr>
          <td colspan="${colunas}">
            Nenhum alerta de estoque identificado.
          </td>
        </tr>
      `;
      return;
    }

    tabela.innerHTML = unicos.map(p => `
      <tr>
        <td>${esc(p.produto || 'Produto sem nome')}</td>
        <td>${esc(p.categoria || 'Sem categoria')}</td>
        <td>${number(p.estoque_atual)}</td>
        <td>${esc(situacaoTexto(p))}</td>
      </tr>
    `).join('');

    return;
  }

  if (!unicos.length) {
    tabela.innerHTML = `
      <div class="dash-empty">
        Nenhum alerta de estoque identificado.
      </div>
    `;
    return;
  }

  tabela.innerHTML = `
    <div class="dash-product-list">
      ${unicos.map(p => `
        <div class="dash-product-item">
          <div>
            <strong>${esc(p.produto || 'Produto sem nome')}</strong>
            <small>
              ${esc(p.categoria || 'Sem categoria')}
              · ${esc(situacaoTexto(p))}
            </small>
          </div>

          <div style="text-align:right">
            <strong>${number(p.estoque_atual)}</strong>
            <small>
              ${
                has(p.cobertura_dias)
                  ? `${number(p.cobertura_dias)} dias de cobertura`
                  : 'Sem média de vendas'
              }
            </small>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

  // =====================================================
  // RESUMO DETALHADO
  // =====================================================

  function renderDetalhes(d) {
    if (!$('details')) return;

    $('details').innerHTML = `
      <div>
        <span>Faturamento no período</span>
        <b>${money(d.faturamento)}</b>
      </div>

      <div>
        <span>Vendas consideradas</span>
        <b>${number(d.vendas)}</b>
      </div>

      <div>
        <span>Ticket médio</span>
        <b>${money(d.ticket)}</b>
      </div>

      <div>
        <span>Clientes cadastrados</span>
        <b>${number(d.clientes)}</b>
      </div>

      <div>
        <span>Produtos cadastrados</span>
        <b>${number(d.produtosTotal)}</b>
      </div>
    `;
  }

  // =====================================================
  // RENDERIZAÇÃO GERAL
  // =====================================================

  function render(d, label) {
    current = {
      ...current,
      ...d
    };

    renderKpis(d);
    drawChart(d.serie, d.labels);

    if ($('chartTotal')) {
      $('chartTotal').textContent = money(d.faturamento);
    }

    if ($('chartPeriod')) {
      $('chartPeriod').textContent = label;
    }

    renderDetalhes(d);

    if (d.fonte === 'erp') {
      renderCategorias([], d.categorias || []);
      renderProdutos(d.produtos || []);
      renderCustos(d.custos);
      renderEstoque(d.estoque);
    } else {
      renderProdutos(d.produtos || []);
      renderCategorias(
        d.produtos || [],
        d.categorias || []
      );
      renderCustos(null);
      renderEstoque(null);
    }

    preencherFiltrosAnalise();
  }

  // =====================================================
  // CONFIGURAÇÕES
  // =====================================================

  function salvarCfg() {
    try {
      localStorage.setItem(CFG, JSON.stringify({
        mode: obterFonte(),
        endpoint: $('endpoint')?.value.trim() || '',
        dateStart: $('dateStart')?.value || '',
        dateEnd: $('dateEnd')?.value || ''
      }));
    } catch (e) {
      console.warn('Não foi possível salvar configurações.', e);
    }
  }

  function lerCfg() {
    try {
      const c = JSON.parse(
        localStorage.getItem(CFG) || '{}'
      );

      if (c.mode) definirFonte(c.mode);

      if (c.endpoint && $('endpoint')) {
        $('endpoint').value = c.endpoint;
      }

      if (c.dateStart && $('dateStart')) {
        $('dateStart').value = c.dateStart;
      }

      if (c.dateEnd && $('dateEnd')) {
        $('dateEnd').value = c.dateEnd;
      }
    } catch (e) {
      console.warn('Não foi possível ler configurações.', e);
    }
  }

  async function carregarFonteAdministrada() {
    try {
      const { data: config, error: configError } = await supabase
        .from('dashboard_config')
        .select('modo_dados,ativo')
        .eq('cliente_id', CLIENTE_ID)
        .maybeSingle();
      if (configError) throw configError;

      if (config?.ativo && config.modo_dados) {
        const modo = String(config.modo_dados).toUpperCase();
        const mapa = { ERP: 'erp', API: 'api', CSV: 'csv', MANUAL: 'csv' };
        if (mapa[modo]) definirFonte(mapa[modo]);

        const { data: fonte, error: fonteError } = await supabase
          .from('dashboard_fontes')
          .select('tipo,endpoint,ativo')
          .eq('cliente_id', CLIENTE_ID)
          .eq('ativo', true)
          .maybeSingle();
        if (fonteError) throw fonteError;
        if (fonte?.tipo === 'API' && fonte.endpoint && $('endpoint')) {
          $('endpoint').value = fonte.endpoint;
        }
        if ($('dashboardSourceField')) $('dashboardSourceField').hidden = true;
        if ($('dashboardEndpointField')) $('dashboardEndpointField').hidden = true;
        return true;
      }
    } catch (e) {
      console.warn('Não foi possível carregar a fonte administrada; mantendo compatibilidade local:', e);
    }
    // Compatibilidade temporária para clientes ainda não configurados pelo administrador.
    return false;
  }

  function ajustarCampos() {
    const fonte = obterFonte();
    const api = fonte === 'api';

    if ($('endpoint')) $('endpoint').disabled = !api;

    document.querySelectorAll('.api-field').forEach(x => {
      x.style.display = api ? '' : 'none';
    });
  }

  // =====================================================
  // FONTE 1 — ERP RIVER TECH
  // =====================================================

  async function buscarERP(ini, fim) {
  const { data, error } =
    await supabase.functions.invoke('dashboard-erp', {
      body: {
        data_inicio: ini,
        data_fim: fim
      }
    });

    if (error) {
    console.error('Erro da Edge Function:', error);
    throw new Error(
      error.message || 'Falha ao consultar a integração ERP.'
    );
  }

  if (!data || data.sucesso !== true) {
    throw new Error(
      data?.erro ||
      'O ERP não confirmou a consulta dos dados.'
    );
  }

  if (!data.resumo || !Array.isArray(data.vendas_por_dia)) {
    throw new Error(
      'A resposta da integração ERP está incompleta.'
    );
  }

  // Vendas por produto no período selecionado.
  const desempenho = data.produtos?.desempenho || [];

  const vendasPorProduto = new Map(
    desempenho.map(p => [
      String(p.produto_id),
      p
    ])
  );

  // Cadastro e estoque atual dos produtos.
  const produtosEstoque = data.estoque?.produtos || [];

  const produtosMap = new Map();

  produtosEstoque.forEach(p => {
    const id = String(p.produto_id || p.id || '');

    if (!id) return;

    const venda = vendasPorProduto.get(id) || {};

    produtosMap.set(id, {
      id,
      nome: p.produto || p.nome || venda.produto || 'Produto sem nome',
      codigo: p.codigo || venda.codigo || '',
      categoria: p.categoria || venda.categoria || 'Sem categoria',
      preco: has(p.preco_venda) ? Number(p.preco_venda) : null,
      ativo: p.ativo !== false,
      quantidade: has(venda.quantidade_vendida)
        ? Number(venda.quantidade_vendida)
        : 0,
      faturamento: has(venda.faturamento)
        ? Number(venda.faturamento)
        : 0,
      estoque: has(p.estoque_atual)
        ? Number(p.estoque_atual)
        : null,
      cobertura: has(p.cobertura_dias)
        ? Number(p.cobertura_dias)
        : null,
      situacao: p.situacao || ''
    });
  });

  // Mantém produtos vendidos mesmo se não vierem na lista de estoque.
  desempenho.forEach(p => {
    const id = String(p.produto_id || '');

    if (!id || produtosMap.has(id)) return;

    produtosMap.set(id, {
      id,
      nome: p.produto || 'Produto sem nome',
      codigo: p.codigo || '',
      categoria: p.categoria || 'Sem categoria',
      preco: null,
      ativo: true,
      quantidade: Number(p.quantidade_vendida || 0),
      faturamento: Number(p.faturamento || 0),
      estoque: null,
      cobertura: null,
      situacao: ''
    });
  });

  const produtos = Array.from(produtosMap.values());

  const categorias = (data.categorias || []).map(c => ({
    id: c.categoria_id || c.id || null,
    categoria_id: c.categoria_id || c.id || null,
    nome: c.categoria || c.nome || 'Sem categoria',
    total: Number(c.quantidade_vendida || c.total || 0),
    faturamento: Number(c.faturamento || 0),
    produtos: Number(c.produtos || 0)
  }));

  const vendas = Number(data.resumo.quantidade_vendas || 0);
  const faturamento = Number(data.resumo.faturamento || 0);

  const serie = data.vendas_por_dia.map(
    item => Number(item.faturamento || 0)
  );

  const labels = data.vendas_por_dia.map(item =>
    new Date(item.dia + 'T12:00:00').toLocaleDateString(
      'pt-BR',
      {
        day: '2-digit',
        month: '2-digit'
      }
    )
  );

  return {
    fonte: 'erp',
    faturamento,
    vendas,
    ticket: vendas ? faturamento / vendas : null,
    clientes: null,

    produtosTotal: Number(
      data.produtos?.quantidade_cadastrada ?? produtos.length
    ),

    crescimento: null,
    meta: null,
    labels,
    serie,
    produtos,
    categorias,
    custos: data.custos || null,
    estoque: data.estoque || null,
    periodo: data.periodo || null,
    vendasDetalhadas: data.vendas || [],
    vendasPorDia: data.vendas_por_dia || [],
    dadosOriginais: data
  };
}

  // =====================================================
  // FONTE 2 — CSV / BANCO DO DASHBOARD
  // =====================================================

  async function buscarCSV(ini, fim) {
    const fimExclusivo = deslocar(fim, 1);

    let vendas = [];
    let inicio = 0;
    const lote = 1000;

    // VENDAS
    while (true) {
      const { data, error } = await supabase
        .from('dashboard_vendas')
        .select('data_venda,valor_total,status,quantidade_itens')
        .eq('cliente_id', CLIENTE_ID)
        .gte('data_venda', ini)
        .lt('data_venda', fimExclusivo)
        .order('data_venda', { ascending: true })
        .range(inicio, inicio + lote - 1);

      if (error) throw error;

      if (data?.length) vendas.push(...data);

      if (!data || data.length < lote) break;

      inicio += lote;

      if (inicio > 100000) {
        throw new Error(
          'Consulta muito extensa. Reduza o intervalo de datas.'
        );
      }
    }

    // CLIENTES
    const {
      count: clientes,
      error: erroClientes
    } = await supabase
      .from('dashboard_clientes_comerciais')
      .select('id', {
        count: 'exact',
        head: true
      })
      .eq('cliente_id', CLIENTE_ID);

    if (erroClientes) throw erroClientes;

    // PRODUTOS
    const {
      count: produtosTotal,
      error: erroProdutos
    } = await supabase
      .from('dashboard_produtos')
      .select('id', {
        count: 'exact',
        head: true
      })
      .eq('cliente_id', CLIENTE_ID);

    if (erroProdutos) throw erroProdutos;

    // CATEGORIAS
    const {
      data: categoriasData,
      error: erroCategorias
    } = await supabase.rpc(
      'dashboard_produtos_por_categoria',
      {
        p_cliente_id: CLIENTE_ID
      }
    );

    if (erroCategorias) throw erroCategorias;

    const categorias = normalizarCategorias(
      categoriasData || []
    );

    const cancelados = [
      'CANCELADA',
      'CANCELADO',
      'CANCELED',
      'CANCELLED',
      'ESTORNADA',
      'ESTORNADO'
    ];

    const validas = vendas.filter(v =>
      !cancelados.includes(
        String(v.status || '').trim().toUpperCase()
      )
    );

    const faturamento = validas.reduce(
      (s, v) => s + Number(v.valor_total || 0),
      0
    );

    const contagem = validas.length;

    const dias = [];

    for (let d = ini; d <= fim; d = deslocar(d, 1)) {
      dias.push(d);
    }

    const porDia = new Map(dias.map(d => [d, 0]));

    validas.forEach(v => {
      const dia = String(v.data_venda || '').slice(0, 10);

      if (porDia.has(dia)) {
        porDia.set(
          dia,
          porDia.get(dia) + Number(v.valor_total || 0)
        );
      }
    });

    return {
      fonte: 'csv',
      faturamento,
      vendas: contagem,
      ticket: contagem ? faturamento / contagem : null,
      clientes: clientes ?? null,
      produtosTotal: produtosTotal ?? null,
      crescimento: null,
      meta: null,

      labels: dias.map(d =>
        new Date(d + 'T12:00:00').toLocaleDateString(
          'pt-BR',
          {
            day: '2-digit',
            month: '2-digit'
          }
        )
      ),

      serie: dias.map(d => porDia.get(d)),
      produtos: [],
      categorias,
      custos: null,
      estoque: null
    };
  }

  // =====================================================
  // FONTE 3 — API EXTERNA
  // =====================================================

  function montarUrl(base, ini, fim) {
    let u;

    try {
      u = new URL(base);
    } catch {
      throw new Error('Endereço de API inválido.');
    }

    if (u.protocol !== 'https:') {
      throw new Error('Use um endpoint HTTPS.');
    }

    u.searchParams.set('data_inicio', ini);
    u.searchParams.set('data_fim', fim);

    return u.toString();
  }

  async function buscarApi(ini, fim) {
    const url = montarUrl(
      $('endpoint').value.trim(),
      ini,
      fim
    );

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);

    try {
      const r = await fetch(url, {
        headers: {
          Accept: 'application/json'
        },
        signal: ctl.signal,
        cache: 'no-store'
      });

      if (!r.ok) {
        throw new Error(`A API respondeu HTTP ${r.status}.`);
      }

      return await r.json();

    } catch (e) {
      if (e.name === 'AbortError') {
        throw new Error(
          'A API demorou mais de 15 segundos para responder.'
        );
      }

      throw e;

    } finally {
      clearTimeout(timer);
    }
  }

  function prepararDadosApi(raw) {
    if (
      !raw ||
      !Number.isFinite(Number(raw.faturamento)) ||
      !Number.isFinite(Number(raw.vendas)) ||
      !Array.isArray(raw.serie)
    ) {
      throw new Error(
        'A API precisa retornar faturamento, vendas e serie.'
      );
    }

    const produtos = normalizarProdutos(raw.produtos || []);
    const categorias = normalizarCategorias(raw.categorias || []);

    const d = {
      fonte: 'api',
      faturamento: Number(raw.faturamento),
      vendas: Number(raw.vendas),

      ticket: has(raw.ticket)
        ? Number(raw.ticket)
        : (
            Number(raw.vendas)
              ? Number(raw.faturamento) / Number(raw.vendas)
              : null
          ),

      clientes: raw.clientes ?? null,
      produtosTotal: raw.produtosTotal ?? produtos.length,
      crescimento: raw.crescimento ?? null,
      meta: raw.meta ?? null,

      labels: Array.isArray(raw.labels)
        ? raw.labels.map(String)
        : [],

      serie: raw.serie.map(Number),
      produtos,
      categorias,
      custos: null,
      estoque: null
    };

    if (d.labels.length !== d.serie.length) {
      throw new Error(
        'A quantidade de labels precisa corresponder à série.'
      );
    }

    if (d.serie.some(v => !Number.isFinite(v))) {
      throw new Error(
        'A série da API contém valores inválidos.'
      );
    }

    return d;
  }

  // =====================================================
  // ATUALIZAÇÃO
  // =====================================================

  async function atualizar() {
    const btn = $('load');

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Atualizando...';
    }

    aviso();

    try {
      const p = periodo();
      const fonte = obterFonte();

      productPage = 1;

      let d;

      if (fonte === 'erp') {
        d = await buscarERP(p.ini, p.fim);

        definirMensagem(
          'Dados reais da integração River Tech ERP'
        );

      } else if (fonte === 'csv') {
        d = await buscarCSV(p.ini, p.fim);

        definirMensagem(
          'Dados importados para o banco do Dashboard'
        );

      } else if (fonte === 'api') {
        if (!$('endpoint')?.value.trim()) {
          throw new Error(
            'Informe o endpoint da API externa.'
          );
        }

        const raw = await buscarApi(p.ini, p.fim);

        d = prepararDadosApi(raw);

        definirMensagem('Dados recebidos da API externa');

      } else {
        throw new Error('Fonte de dados não reconhecida.');
      }

      render(d, p.label);

      if (fonte === 'csv') {
        carregarPaginaProdutos();
      }

      if (!d.vendas) {
        aviso(
          'warn',
          'Nenhuma venda válida foi encontrada nesse intervalo. Os indicadores estão zerados porque não há registros elegíveis.'
        );
      }

      if (fonte === 'erp' && d.dadosOriginais?.limites) {
        const limites = d.dadosOriginais.limites;

        if (
          limites.vendas_atingido ||
          limites.itens_atingido
        ) {
          aviso(
            'err',
            'A consulta atingiu o limite de registros da integração. Os resultados podem estar incompletos. Será necessário implementar paginação no servidor.'
          );
        }
      }

      salvarCfg();

    } catch (e) {
      console.error('Erro ao atualizar Dashboard:', e);

      aviso(
        'err',
        e.message || 'Falha ao consultar os dados.'
      );

      definirMensagem('Falha na atualização');

    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '↻ Atualizar';
      }
    }
  }

  // =====================================================
  // PAGINAÇÃO DE PRODUTOS CSV
  // =====================================================

  async function carregarPaginaProdutos() {
    const requestId = ++productRequestId;

    const area = $('products');
    if (!area) return;

    const pesquisaOriginal = String(
      $('productSearch')?.value || ''
    ).trim();

    const pesquisa = pesquisaOriginal
      .replace(/[,%()_*\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const porPagina = Number(
      $('productPageSize')?.value || 10
    );

    const inicio = (productPage - 1) * porPagina;
    const fim = inicio + porPagina - 1;

    area.innerHTML = `
      <div class="dash-empty">
        Carregando produtos do banco...
      </div>
    `;

    if ($('productPageInfo')) {
      $('productPageInfo').textContent =
        'Consultando banco de dados...';
    }

    if ($('productPrev')) $('productPrev').disabled = true;
    if ($('productNext')) $('productNext').disabled = true;

    try {
      let consulta = supabase
        .from('dashboard_produtos')
        .select('id,nome,codigo,categoria,preco,ativo', {
          count: 'exact'
        })
        .eq('cliente_id', CLIENTE_ID);

      if (pesquisa) {
        const termo = `%${pesquisa}%`;

        consulta = consulta.or(
          `nome.ilike.${termo},codigo.ilike.${termo}`
        );
      }

      const { data, error, count } = await consulta
        .order('nome', { ascending: true })
        .order('id', { ascending: true })
        .range(inicio, fim);

      if (error) throw error;

      if (requestId !== productRequestId) return;

      productTotalFiltered = count ?? 0;

      const produtos = normalizarProdutos(data || []);

      const totalPaginas = Math.max(
        1,
        Math.ceil(productTotalFiltered / porPagina)
      );

      if (productPage > totalPaginas) {
        productPage = totalPaginas;
        return carregarPaginaProdutos();
      }

      if (!productTotalFiltered) {
        area.innerHTML = `
          <div class="dash-empty">
            ${pesquisaOriginal
              ? 'Nenhum produto encontrado para essa pesquisa.'
              : 'Nenhum produto cadastrado para esta empresa.'}
          </div>
        `;

        if ($('productPageInfo')) {
          $('productPageInfo').textContent =
            'Nenhum produto encontrado';
        }

        if ($('productPrev')) $('productPrev').disabled = true;
        if ($('productNext')) $('productNext').disabled = true;

        current.produtos = [];
        return;
      }

      area.innerHTML = `
        <div class="dash-product-list">
          ${produtos.map(p => `
            <div class="dash-product-item">
              <div>
                <strong>${esc(p.nome)}</strong>
                <small>
                  ${p.codigo ? 'Código: ' + esc(p.codigo) + ' · ' : ''}
                  ${esc(p.categoria || 'Sem categoria')}
                  · ${p.ativo === false ? 'Inativo' : 'Ativo'}
                </small>
              </div>
              <b>${money(p.preco)}</b>
            </div>
          `).join('')}
        </div>
      `;

      current.produtos = produtos;

      if ($('productPageInfo')) {
        $('productPageInfo').textContent =
          `Exibindo ${number(inicio + 1)} a ${number(
            Math.min(inicio + produtos.length, productTotalFiltered)
          )} de ${number(productTotalFiltered)} produtos · Página ${productPage} de ${totalPaginas}`;
      }

      if ($('productPrev')) {
        $('productPrev').disabled = productPage <= 1;
      }

      if ($('productNext')) {
        $('productNext').disabled = productPage >= totalPaginas;
      }

    } catch (e) {
      if (requestId !== productRequestId) return;

      console.error('Erro ao carregar produtos:', e);

      area.innerHTML = `
        <div class="dash-empty">
          Não foi possível carregar os produtos.
        </div>
      `;

      aviso(
        'err',
        'Erro ao consultar produtos no banco: ' +
        (e.message || 'Falha na consulta.')
      );
    }
  }

  // =====================================================
  // EVENTOS PRINCIPAIS
  // =====================================================

  if ($('load')) $('load').onclick = atualizar;

  if ($('mode')) {
    $('mode').addEventListener('change', () => {
      productPage = 1;
      ajustarCampos();
      salvarCfg();
      atualizar();
    });
  }

  if ($('dateStart')) {
    $('dateStart').addEventListener('change', salvarCfg);
  }

  if ($('dateEnd')) {
    $('dateEnd').addEventListener('change', salvarCfg);
  }

  if ($('productSearch')) {
    $('productSearch').addEventListener('input', () => {
      productPage = 1;

      if (obterFonte() === 'csv') {
        clearTimeout(productSearchTimer);

        productSearchTimer = setTimeout(
          carregarPaginaProdutos,
          350
        );

      } else {
        renderProdutos(current.produtos || []);
      }
    });
  }

  if ($('productPageSize')) {
    $('productPageSize').addEventListener('change', () => {
      productPage = 1;

      if (obterFonte() === 'csv') {
        carregarPaginaProdutos();
      } else {
        renderProdutos(current.produtos || []);
      }
    });
  }

  if ($('productPrev')) {
    $('productPrev').addEventListener('click', () => {
      if (productPage <= 1) return;

      productPage--;

      if (obterFonte() === 'csv') {
        carregarPaginaProdutos();
      } else {
        renderProdutos(current.produtos || []);
      }
    });
  }

  if ($('productNext')) {
    $('productNext').addEventListener('click', () => {
      if (obterFonte() === 'csv') {
        const porPagina = Number(
          $('productPageSize')?.value || 10
        );

        const totalPaginas = Math.max(
          1,
          Math.ceil(productTotalFiltered / porPagina)
        );

        if (productPage < totalPaginas) {
          productPage++;
          carregarPaginaProdutos();
        }

      } else {
        const porPagina = Number(
          $('productPageSize')?.value || 10
        );

        const pesquisa = String(
          $('productSearch')?.value || ''
        ).trim().toLowerCase();

        const total = (current.produtos || []).filter(p =>
          String(p.nome || '').toLowerCase().includes(pesquisa) ||
          String(p.codigo || '').toLowerCase().includes(pesquisa)
        ).length;

        const totalPaginas = Math.max(
          1,
          Math.ceil(total / porPagina)
        );

        if (productPage < totalPaginas) {
          productPage++;
          renderProdutos(current.produtos || []);
        }
      }
    });
  }

  // =====================================================
  // PERÍODOS RÁPIDOS
  // =====================================================

  document.querySelectorAll('[data-range]').forEach(b => {
    b.addEventListener('click', () => {
      const fim = hojeLocal();
      const r = b.dataset.range;

      let ini = fim;

      if (r === 'today') {
        ini = fim;

      } else if (['7', '30', '90'].includes(r)) {
        ini = deslocar(fim, -(Number(r) - 1));

      } else if (r === 'month') {
        ini = `${fim.slice(0, 7)}-01`;

      } else if (r === 'year') {
        ini = `${fim.slice(0, 4)}-01-01`;
      }

      $('dateStart').value = ini;
      $('dateEnd').value = fim;

      atualizar();
    });
  });

  // =====================================================
  // COPY JSON — OPCIONAL
  // =====================================================

  if ($('copyJson')) {
    $('copyJson').onclick = async () => {
      try {
        const exemplo = $('jsonExemplo');

        if (!exemplo) {
          throw new Error('Exemplo JSON não encontrado.');
        }

        await navigator.clipboard.writeText(
          exemplo.textContent
        );

        $('copyJson').textContent = 'Copiado!';

      } catch (e) {
        aviso(
          'err',
          'Não foi possível copiar o exemplo.'
        );
      }
    };
  }

  window.addEventListener('resize', () => {
    drawChart(current.serie, current.labels);
  });

  // =====================================================
  // IMPORTAÇÃO CSV
  // =====================================================

  const csvCampos = {
    VENDA: [
      'identificador_externo',
      'data_venda',
      'numero_venda',
      'valor_bruto',
      'desconto',
      'acrescimo',
      'valor_total',
      'status',
      'quantidade_itens'
    ],

    PRODUTO: [
      'identificador_externo',
      'codigo',
      'nome',
      'categoria',
      'preco',
      'custo',
      'ativo'
    ],

    CLIENTE: [
      'identificador_externo',
      'nome',
      'documento',
      'telefone',
      'email',
      'ativo'
    ]
  };

  function atualizarCamposCsv() {
    if (!$('importType')) return;

    const tipo = String(
      $('importType').value || ''
    ).trim().toUpperCase();

    if ($('csvFields')) {
      $('csvFields').textContent =
        csvCampos[tipo]?.join(', ') ||
        'Tipo não reconhecido';
    }

    if ($('csvPreview')) $('csvPreview').hidden = true;
    if ($('csvResult')) $('csvResult').hidden = true;

    csvRegistros = [];
  }

  function separarCsv(texto) {
    texto = texto.replace(/^\uFEFF/, '');

    const primeiraLinha = texto
      .split(/\r?\n/)
      .find(linha => linha.trim() !== '');

    if (!primeiraLinha) {
      throw new Error('O arquivo CSV está vazio.');
    }

    const virgulas = (primeiraLinha.match(/,/g) || []).length;
    const pontosVirgulas = (primeiraLinha.match(/;/g) || []).length;

    const delimitador =
      pontosVirgulas > virgulas ? ';' : ',';

    texto = texto.split(/\r?\n/).map(linha => {
      linha = linha.trim();

      if (
        linha.startsWith('"') &&
        linha.endsWith('"') &&
        linha.substring(1, linha.length - 1).includes(delimitador)
      ) {
        linha = linha.substring(1, linha.length - 1);
      }

      return linha;
    }).join('\n');

    const linhas = [];
    let linha = [];
    let campo = '';
    let dentroAspas = false;

    for (let i = 0; i < texto.length; i++) {
      const caractere = texto[i];
      const proximo = texto[i + 1];

      if (caractere === '"') {
        if (dentroAspas && proximo === '"') {
          campo += '"';
          i++;
        } else {
          dentroAspas = !dentroAspas;
        }

      } else if (
        caractere === delimitador &&
        !dentroAspas
      ) {
        linha.push(campo.trim());
        campo = '';

      } else if (
        (caractere === '\n' || caractere === '\r') &&
        !dentroAspas
      ) {
        if (caractere === '\r' && proximo === '\n') i++;

        linha.push(campo.trim());
        campo = '';

        if (linha.some(valor => valor !== '')) {
          linhas.push(linha);
        }

        linha = [];

      } else {
        campo += caractere;
      }
    }

    linha.push(campo.trim());

    if (linha.some(valor => valor !== '')) {
      linhas.push(linha);
    }

    if (dentroAspas) {
      throw new Error('O CSV contém aspas não fechadas.');
    }

    return linhas;
  }

  function converterValor(valor, campo) {
    if (valor === undefined || valor === null) return null;

    valor = String(valor).trim();

    if (valor === '') return null;

    const numericos = [
      'valor_bruto',
      'desconto',
      'acrescimo',
      'valor_total',
      'preco',
      'custo',
      'quantidade_itens'
    ];

    if (numericos.includes(campo)) {
      let n = valor.replace(/[R$\s]/g, '');

      if (n.includes(',') && n.includes('.')) {
        n = n.replace(/\./g, '').replace(',', '.');
      } else {
        n = n.replace(',', '.');
      }

      const resultado = Number(n);

      if (!Number.isFinite(resultado)) {
        throw new Error(
          `Valor numérico inválido no campo ${campo}.`
        );
      }

      return resultado;
    }

    if (campo === 'ativo') {
      const v = valor.toLowerCase();

      if (['true', '1', 'sim', 'ativo'].includes(v)) {
        return true;
      }

      if (['false', '0', 'nao', 'não', 'inativo'].includes(v)) {
        return false;
      }

      throw new Error(
        'Use sim/não ou true/false no campo ativo.'
      );
    }

    return valor;
  }

  function prepararCsv(texto) {
    const linhas = separarCsv(texto);

    if (linhas.length < 2) {
      throw new Error(
        'O arquivo precisa ter cabeçalho e pelo menos um registro.'
      );
    }

    const tipo = String(
      $('importType').value || ''
    ).trim().toUpperCase();

    const permitidos = csvCampos[tipo];

    if (!permitidos) {
      throw new Error('Tipo de importação inválido: ' + tipo);
    }

    const normalizarCabecalho = valor =>
      String(valor)
        .replace(/^\uFEFF/, '')
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    const cabecalhos = linhas[0].map(normalizarCabecalho);

    if (new Set(cabecalhos).size !== cabecalhos.length) {
      throw new Error(
        'Existem nomes de colunas repetidos no cabeçalho.'
      );
    }

    const desconhecidos = cabecalhos.filter(
      c => !permitidos.includes(c)
    );

    if (desconhecidos.length) {
      throw new Error(
        'Colunas não reconhecidas: ' +
        desconhecidos.join(', ') +
        '. Tipo identificado: ' + tipo +
        '. Campos aceitos: ' + permitidos.join(', ')
      );
    }

    if (!cabecalhos.includes('nome') && tipo !== 'VENDA') {
      throw new Error('A coluna nome é obrigatória.');
    }

    if (
      tipo === 'VENDA' &&
      !cabecalhos.includes('valor_total') &&
      !cabecalhos.includes('valor_bruto')
    ) {
      throw new Error('Informe valor_total ou valor_bruto.');
    }

    const registros = [];

    for (let i = 1; i < linhas.length; i++) {
      if (linhas[i].length !== cabecalhos.length) {
        throw new Error(
          `A linha ${i + 1} possui quantidade de colunas diferente do cabeçalho.`
        );
      }

      const registro = {};

      cabecalhos.forEach((campo, indice) => {
        registro[campo] = converterValor(
          linhas[i][indice],
          campo
        );
      });

      if (!registro.identificador_externo) {
        delete registro.identificador_externo;
      }

      registros.push(registro);
    }

    if (registros.length > 1000) {
      throw new Error(
        'O arquivo ultrapassa o limite de 1.000 registros por importação.'
      );
    }

    return registros;
  }

  function mostrarPreview(registros) {
    const tipo = String(
      $('importType').value || ''
    ).trim().toUpperCase();

    const colunas = csvCampos[tipo].filter(
      c => registros.some(r => r[c] !== undefined)
    );

    if ($('csvSummary')) {
      $('csvSummary').textContent =
        `${registros.length} registros encontrados. Confira os dados antes de importar.`;
    }

    const tabela = $('csvTable');

    if (!tabela) {
      throw new Error('Tabela de pré-visualização CSV não encontrada.');
    }

    tabela.querySelector('thead').innerHTML =
      '<tr>' +
      colunas.map(c => `<th>${esc(c)}</th>`).join('') +
      '</tr>';

    tabela.querySelector('tbody').innerHTML =
      registros.slice(0, 10).map(r =>
        '<tr>' +
        colunas.map(c =>
          `<td>${esc(
            r[c] === null || r[c] === undefined ? '' : r[c]
          )}</td>`
        ).join('') +
        '</tr>'
      ).join('');

    $('csvPreview').hidden = false;
  }

  if ($('importType')) {
    $('importType').addEventListener(
      'change',
      atualizarCamposCsv
    );
  }

  if ($('previewCsv')) {
    $('previewCsv').onclick = async () => {
      const arquivo = $('csvFile')?.files?.[0];

      if ($('csvResult')) $('csvResult').hidden = true;

      if (!arquivo) {
        aviso('err', 'Selecione um arquivo CSV.');
        return;
      }

      if (arquivo.size > 5 * 1024 * 1024) {
        aviso('err', 'O arquivo ultrapassa o limite de 5 MB.');
        return;
      }

      try {
        const texto = await arquivo.text();

        csvRegistros = prepararCsv(texto);

        mostrarPreview(csvRegistros);

        aviso();

      } catch (e) {
        csvRegistros = [];

        if ($('csvPreview')) $('csvPreview').hidden = true;

        aviso('err', e.message);
      }
    };
  }

  if ($('cancelCsv')) {
    $('cancelCsv').onclick = () => {
      csvRegistros = [];

      if ($('csvPreview')) $('csvPreview').hidden = true;
      if ($('csvFile')) $('csvFile').value = '';
      if ($('csvResult')) $('csvResult').hidden = true;

      aviso();
    };
  }

  if ($('confirmCsv')) {
    $('confirmCsv').onclick = async () => {
      if (!csvRegistros.length) return;

      const btn = $('confirmCsv');

      btn.disabled = true;
      btn.textContent = 'Importando...';

      try {
        const { data, error } = await supabase.rpc(
          'dashboard_importar_lote',
          {
            p_tipo: String(
              $('importType').value
            ).trim().toUpperCase(),

            p_registros: csvRegistros
          }
        );

        if (error) throw error;

        if (!data || data.sucesso !== true) {
          throw new Error(
            data?.mensagem ||
            'O servidor não confirmou a importação.'
          );
        }

        if ($('csvResult')) {
          $('csvResult').hidden = false;
          $('csvResult').className = 'dash-warn';

          $('csvResult').textContent =
            `Importação concluída. ` +
            `Total: ${data.total_processado}. ` +
            `Inseridos: ${data.inseridos}. ` +
            `Atualizados: ${data.atualizados}. ` +
            `Erros: ${data.erros}.`;

          if (
            data.detalhes_erros &&
            data.detalhes_erros.length
          ) {
            const lista = document.createElement('ul');

            data.detalhes_erros.forEach(item => {
              const li = document.createElement('li');

              li.textContent =
                `Linha ${item.linha}: ${item.erro}`;

              lista.appendChild(li);
            });

            $('csvResult').appendChild(lista);
          }
        }

        csvRegistros = [];

        if ($('csvPreview')) $('csvPreview').hidden = true;
        if ($('csvFile')) $('csvFile').value = '';

        // A importação permanece independente do ERP.
        // Só atualiza o painel automaticamente se a fonte CSV estiver selecionada.
        if (obterFonte() === 'csv') {
          await atualizar();
        }

      } catch (e) {
        console.error('Erro na importação CSV:', e);

        if ($('csvResult')) {
          $('csvResult').hidden = false;
          $('csvResult').className = 'dash-warn err';

          $('csvResult').textContent =
            'Não foi possível concluir a importação: ' +
            e.message;
        }

      } finally {
        btn.disabled = false;
        btn.textContent = 'Confirmar importação';
      }
    };
  }


  // =====================================================
  // METAS, CALENDÁRIO, DESEMPENHO, EVOLUÇÃO E RELATÓRIOS
  // Complementos isolados: não alteram rotinas do ERP/PDV.
  // =====================================================

  const fmtData = d => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR');
  const primeiroDiaMes = d => d.slice(0, 7) + '-01';
  const ultimoDiaMes = d => {
    const x = new Date(d.slice(0, 7) + '-01T12:00:00');
    x.setMonth(x.getMonth() + 1, 0);
    return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
  };
  const diasEntre = (a,b) => {
    const out=[];
    for(let d=a; d<=b; d=deslocar(d,1)) out.push(d);
    return out;
  };
  let metaAtual = null;
  let calendarioAtual = [];
  let excecoesAtuais = [];

  function montarCalendarioUI() {
    const painel = $('goalSettingsPanel');
    if (!painel || $('dashboardCalendarPanel')) return;
    const wrap = document.createElement('section');
    wrap.id = 'dashboardCalendarPanel';
    wrap.className = 'dashboard-calendar-panel';
    wrap.innerHTML = `
      <div class="dashboard-subsection-heading">
        <div><h3>Dias e horários de funcionamento</h3>
        <small>As metas diárias consideram somente os dias em que a loja funciona.</small></div>
      </div>
      <div class="dashboard-table-wrap"><table class="dashboard-table">
        <thead><tr><th>Dia</th><th>Funcionamento</th><th>Abertura</th><th>Fechamento</th></tr></thead>
        <tbody id="calendarWeekRows"></tbody>
      </table></div>
      <div class="calendar-exception-form">
        <h3>Exceções e feriados</h3>
        <div class="dashboard-form-grid">
          <div class="field"><label for="calendarExceptionDate">Data</label><input type="date" id="calendarExceptionDate"></div>
          <div class="field"><label for="calendarExceptionType">Funcionamento</label><select id="calendarExceptionType"><option value="closed">Fechado</option><option value="open">Aberto em horário especial</option></select></div>
          <div class="field"><label for="calendarExceptionOpen">Abertura</label><input type="time" id="calendarExceptionOpen" value="08:00"></div>
          <div class="field"><label for="calendarExceptionClose">Fechamento</label><input type="time" id="calendarExceptionClose" value="18:00"></div>
          <div class="field"><label for="calendarExceptionDescription">Descrição</label><input type="text" id="calendarExceptionDescription" maxlength="120" placeholder="Feriado, inventário..."></div>
        </div>
        <button type="button" class="secondary" id="addCalendarException">Adicionar exceção</button>
        <div id="calendarExceptionList"></div>
      </div>`;
    painel.querySelector('.goal-settings-content')?.appendChild(wrap);
  }

  const diasSemana = ['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];

  async function carregarCalendario() {
    const {data,error}=await supabase.from('dashboard_calendario_funcionamento')
      .select('id,cliente_id,dia_semana,ativo,horario_abertura,horario_fechamento')
      .eq('cliente_id',CLIENTE_ID).order('dia_semana');
    if(error) throw error;
    calendarioAtual=data||[];
    const body=$('calendarWeekRows');
    if(body) body.innerHTML=diasSemana.map((dia,i)=>{
      const r=calendarioAtual.find(x=>Number(x.dia_semana)===i)||{};
      return `<tr data-weekday="${i}">
        <td>${dia}</td>
        <td><label class="calendar-switch"><input type="checkbox" class="calendar-active" ${r.ativo?'checked':''}> Aberto</label></td>
        <td><input type="time" class="calendar-open" value="${esc(r.horario_abertura||'08:00')}"></td>
        <td><input type="time" class="calendar-close" value="${esc(r.horario_fechamento||'18:00')}"></td>
      </tr>`;
    }).join('');
    if(body && !$('saveCalendar')) {
      const btn=document.createElement('button'); btn.type='button'; btn.id='saveCalendar'; btn.className='primary-btn'; btn.textContent='Salvar dias e horários';
      body.closest('.dashboard-table-wrap')?.after(btn);
      btn.addEventListener('click',()=>salvarCalendario().catch(e=>aviso('err',e.message)));
    }
    await carregarExcecoes();
  }

  async function salvarCalendario() {
    const rows=[...document.querySelectorAll('#calendarWeekRows tr')];
    const registros=rows.map(tr=>{
      const ativo=tr.querySelector('.calendar-active').checked;
      const abertura=tr.querySelector('.calendar-open').value;
      const fechamento=tr.querySelector('.calendar-close').value;
      if(ativo && (!abertura||!fechamento||abertura>=fechamento)) throw new Error('Confira os horários: abertura deve ser anterior ao fechamento.');
      return {cliente_id:CLIENTE_ID,dia_semana:Number(tr.dataset.weekday),ativo,horario_abertura:ativo?abertura:null,horario_fechamento:ativo?fechamento:null};
    });
    const {error}=await supabase.from('dashboard_calendario_funcionamento').upsert(registros,{onConflict:'cliente_id,dia_semana'});
    if(error) throw error;
    await carregarCalendario(); aviso('', 'Calendário de funcionamento salvo.');
  }

  async function carregarExcecoes() {
    const {data,error}=await supabase.from('dashboard_calendario_excecoes')
      .select('id,data_excecao,fechado,horario_abertura,horario_fechamento,descricao')
      .eq('cliente_id',CLIENTE_ID).order('data_excecao');
    if(error) throw error;
    excecoesAtuais=data||[];
    const box=$('calendarExceptionList');
    if(box) box.innerHTML=excecoesAtuais.length ? excecoesAtuais.map(e=>`
      <div class="calendar-exception-item"><span><b>${fmtData(e.data_excecao)}</b> — ${e.fechado?'Fechado':`${esc(e.horario_abertura)} às ${esc(e.horario_fechamento)}`} ${e.descricao?`· ${esc(e.descricao)}`:''}</span>
      <button type="button" class="secondary calendar-delete-exception" data-id="${esc(e.id)}">Excluir</button></div>`).join('') : '<p class="dash-help-text">Nenhuma exceção cadastrada.</p>';
    box?.querySelectorAll('.calendar-delete-exception').forEach(btn=>btn.addEventListener('click',async()=>{
      const {error}=await supabase.from('dashboard_calendario_excecoes').delete().eq('id',btn.dataset.id).eq('cliente_id',CLIENTE_ID);
      if(error){aviso('err',error.message);return;} await carregarExcecoes(); await atualizarMetasVisuais();
    }));
  }

  async function adicionarExcecao() {
    const data=$('calendarExceptionDate')?.value;
    const fechado=$('calendarExceptionType')?.value==='closed';
    const abertura=$('calendarExceptionOpen')?.value;
    const fechamento=$('calendarExceptionClose')?.value;
    if(!data) throw new Error('Informe a data da exceção.');
    if(!fechado && (!abertura||!fechamento||abertura>=fechamento)) throw new Error('Informe um horário especial válido.');
    const registro={cliente_id:CLIENTE_ID,data_excecao:data,fechado,horario_abertura:fechado?null:abertura,horario_fechamento:fechado?null:fechamento,descricao:$('calendarExceptionDescription')?.value?.trim()||null};
    const {error}=await supabase.from('dashboard_calendario_excecoes').upsert(registro,{onConflict:'cliente_id,data_excecao'});
    if(error) throw error;
    $('calendarExceptionDate').value=''; $('calendarExceptionDescription').value='';
    await carregarExcecoes(); await atualizarMetasVisuais();
  }

  function diaAberto(data) {
    const ex=excecoesAtuais.find(e=>e.data_excecao===data);
    if(ex) return !ex.fechado;
    const dia=new Date(data+'T12:00:00').getDay();
    return !!calendarioAtual.find(x=>Number(x.dia_semana)===dia)?.ativo;
  }

  async function carregarMeta(mes) {
    const {data,error}=await supabase.from('dashboard_metas_mensais')
      .select('id,meta_valor,observacao,mes_referencia')
      .eq('cliente_id',CLIENTE_ID).eq('mes_referencia',mes).maybeSingle();
    if(error) throw error;
    metaAtual=data||null;
    const cats=$('goalDepartments');
    if(!cats) return;
    const categorias=(current.categorias||[]).filter(c=>c.id||c.categoria_id);
    if(categorias.length) {
      let aloc=[];
      if(metaAtual) {
        const q=await supabase.from('dashboard_metas_categorias').select('categoria_id,percentual').eq('meta_id',metaAtual.id);
        if(q.error) throw q.error; aloc=q.data||[];
      }
      cats.innerHTML=categorias.map(c=>{
        const id=c.categoria_id||c.id; const p=aloc.find(x=>x.categoria_id===id)?.percentual ?? (100/categorias.length);
        return `<label class="goal-department-row"><span>${esc(c.nome)}</span><span><input class="goal-category-percent" type="number" min="0" max="100" step="0.01" data-category-id="${esc(id)}" value="${Number(p).toFixed(2)}"> %</span></label>`;
      }).join('');
    } else {
      cats.innerHTML='<div class="goal-department-row"><span>Sem categorias cadastradas. A meta será integralmente da loja (100%).</span><b>100%</b></div>';
    }
    if($('generalMonthlyGoal')) $('generalMonthlyGoal').value=metaAtual?.meta_valor??'';
    if($('goalMonth')) $('goalMonth').value=mes.slice(0,7);
    atualizarTotalPercentual();
  }

  function atualizarTotalPercentual() {
    const inputs=[...document.querySelectorAll('.goal-category-percent')];
    const total=inputs.reduce((s,i)=>s+(Number(i.value)||0),0);
    if($('goalPercentageTotal')) $('goalPercentageTotal').textContent=pct(total);
    if($('goalPercentageStatus')) $('goalPercentageStatus').textContent=inputs.length?(Math.abs(total-100)<0.01?'Distribuição válida':'A soma deve totalizar 100%'):'Meta integral da loja: 100%';
  }

  async function salvarMeta() {
    const mes=$('goalMonth')?.value;
    const valor=Number($('generalMonthlyGoal')?.value);
    if(!mes||!Number.isFinite(valor)||valor<=0) throw new Error('Informe mês e valor de meta mensal maior que zero.');
    const mesRef=mes+'-01';
    const inputs=[...document.querySelectorAll('.goal-category-percent')];
    const total=inputs.reduce((s,i)=>s+(Number(i.value)||0),0);
    if(inputs.length && Math.abs(total-100)>=0.01) throw new Error('A distribuição por categoria precisa totalizar 100%.');
    const {data,error}=await supabase.from('dashboard_metas_mensais').upsert({cliente_id:CLIENTE_ID,mes_referencia:mesRef,meta_valor:valor},{onConflict:'cliente_id,mes_referencia'}).select('id').single();
    if(error) throw error;
    const metaId=data.id;
    const {error:delError}=await supabase.from('dashboard_metas_categorias').delete().eq('meta_id',metaId);
    if(delError) throw delError;
    if(inputs.length) {
      const rows=inputs.map(i=>({meta_id:metaId,categoria_id:i.dataset.categoryId,percentual:Number(i.value)||0}));
      const {error:insError}=await supabase.from('dashboard_metas_categorias').insert(rows);
      if(insError) throw insError;
    }
    await atualizarMetasVisuais(); aviso('', 'Meta mensal salva com sucesso.');
  }

  async function atualizarMetasVisuais() {
    if(!$('monthlyGoalValue')) return;
    const hoje=hojeLocal();
    if($('goalMonth') && !$('goalMonth').value) $('goalMonth').value=hoje.slice(0,7);
    const mes=($('goalMonth')?.value||hoje.slice(0,7))+'-01';
    const fim=ultimoDiaMes(mes);
    const dataRef=hoje<mes?mes:(hoje>fim?fim:hoje);
    await carregarMeta(mes);
    const meta=Number(metaAtual?.meta_valor||0);
    if(!meta) {
      $('monthlyGoalValue').textContent='—'; $('monthlyGoalMonth').textContent=new Date(mes+'T12:00:00').toLocaleDateString('pt-BR',{month:'long',year:'numeric'});
      ['monthlyGoalPercent','monthlyGoalRealized','monthlyGoalRemaining','dailyGoalValue','expectedGoalValue','todaySalesValue'].forEach(id=>{if($(id)) $(id).textContent='—';});
      if($('monthlyGoalProgress')) $('monthlyGoalProgress').style.width='0%';
      return;
    }
    const inicio=mes, datas=diasEntre(inicio,fim);
    const abertos=datas.filter(d=>diaAberto(d));
    const passados=abertos.filter(d=>d<=dataRef).length;
    const restantes=abertos.filter(d=>d>=dataRef).length;
    let dadosMes;
    if(obterFonte()==='erp') dadosMes=await buscarERP(inicio,fim);
    else if(obterFonte()==='csv') dadosMes=await buscarCSV(inicio,fim);
    else dadosMes=await buscarApi(inicio,fim);
    const realizado=Number(dadosMes.faturamento||0);
    const serieHoje=(dadosMes.vendasPorDia||[]).find(x=>x.dia===hoje);
    const hojeLabel=new Date(hoje+'T12:00:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'});
    const hojeIdx=(dadosMes.labels||[]).findIndex(l=>l===hojeLabel);
    const hojeVendas=mes===primeiroDiaMes(hoje)
      ? Number(serieHoje?.faturamento ?? (hojeIdx>=0 ? dadosMes.serie[hojeIdx] : 0))
      : 0;
    const esperado=abertos.length?meta*(passados/abertos.length):0;
    const restante=Math.max(0,meta-realizado);
    const metaDia=restantes?restante/restantes:0;
    const progresso=Math.min(100,realizado/meta*100);
    $('monthlyGoalValue').textContent=money(meta);
    $('monthlyGoalMonth').textContent=new Date(mes+'T12:00:00').toLocaleDateString('pt-BR',{month:'long',year:'numeric'});
    $('monthlyGoalPercent').textContent=pct(progresso);
    $('monthlyGoalRealized').textContent=money(realizado);
    $('monthlyGoalRemaining').textContent=money(restante);
    $('dailyGoalValue').textContent=diaAberto(dataRef)?money(metaDia):'Loja fechada';
    $('expectedGoalValue').textContent=money(esperado);
    $('todaySalesValue').textContent=money(hojeVendas);
    $('monthlyGoalProgress').style.width=progresso+'%';
    if($('monthlyGoalProgress').setAttribute) $('monthlyGoalProgress').setAttribute('aria-valuenow',String(progresso));
  }

  function chartCanvas(canvas,labels,series) {
    if(!canvas) return;
    const ctx=canvas.getContext('2d'); if(!ctx) return;
    const w=canvas.clientWidth||600,h=canvas.clientHeight||260,dpr=window.devicePixelRatio||1;
    canvas.width=w*dpr; canvas.height=h*dpr; ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h);
    const max=Math.max(1,...series.flatMap(s=>s.values||[]));
    const pad={l:48,r:12,t:16,b:34}, cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;
    ctx.strokeStyle='#e4ebf2';ctx.fillStyle='#65788b';ctx.font='11px system-ui';
    for(let i=0;i<4;i++){const y=pad.t+ch*i/3;ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(w-pad.r,y);ctx.stroke();}
    series.forEach((s,si)=>{
      ctx.strokeStyle=si?'#f28b36':'#1476bd';ctx.lineWidth=2.5;ctx.beginPath();
      (s.values||[]).forEach((v,i)=>{const x=pad.l+(labels.length<=1?0:i*cw/(labels.length-1));const y=pad.t+ch-(Number(v)||0)/max*ch;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});
      ctx.stroke();
    });
    const step=Math.max(1,Math.ceil(labels.length/7));
    labels.forEach((l,i)=>{if(i%step===0||i===labels.length-1){const x=pad.l+(labels.length<=1?0:i*cw/(labels.length-1));ctx.fillText(String(l),Math.max(0,x-12),h-10);}});
  }

  async function carregarDesempenho() {
    const dataRef=$('performanceDate')?.value||hojeLocal();
    const catId=$('performanceDepartment')?.value||'';
    const inicioMes=dataRef.slice(0,7)+'-01';
    const anteriorMes=new Date(dataRef+'T12:00:00'); anteriorMes.setMonth(anteriorMes.getMonth()-1);
    const dataAnteriorMes=`${anteriorMes.getFullYear()}-${String(anteriorMes.getMonth()+1).padStart(2,'0')}-${String(Math.min(Number(dataRef.slice(8,10)),new Date(anteriorMes.getFullYear(),anteriorMes.getMonth()+1,0).getDate())).padStart(2,'0')}`;
    const dataAno=String(Number(dataRef.slice(0,4))-1)+dataRef.slice(4);
    const fimMesAtual=dataRef;
    const [atual,ant,ano]=await Promise.all([
      obterDados(dataRef,dataRef),obterDados(dataAnteriorMes,dataAnteriorMes),obterDados(dataAno,dataAno)
    ]);
    const valor=d=>catId?(d.categorias||[]).find(c=>(c.categoria_id||c.id)===catId)?.faturamento||0:d.faturamento||0;
    const v=valor(atual),vm=valor(ant),va=valor(ano);
    const metaDia=await metaDiariaPara(dataRef,catId);
    $('performanceKpis').innerHTML=[
      ['Vendas do dia',money(v),'Resultado realizado'],
      ['Meta do dia',money(metaDia),'Meta ajustada pelos dias restantes'],
      ['Variação mensal',pct(vm?((v-vm)/vm*100):null),`Comparado a ${fmtData(dataAnteriorMes)}`],
      ['Variação anual',pct(va?((v-va)/va*100):null),`Comparado a ${fmtData(dataAno)}`]
    ].map(x=>`<div class="module-card dashboard-kpi"><small>${x[0]}</small><strong>${x[1]}</strong><span>${x[2]}</span></div>`).join('');
    $('performanceComparison').innerHTML=[
      ['Faturamento diário',v,vm,va],
      ['Diferença vs mês anterior',v-vm,null,null],
      ['Diferença vs ano anterior',v-va,null,null]
    ].map(r=>`<tr><td>${r[0]}</td><td>${money(r[1])}</td><td>${r[2]===null?'—':money(r[2])}</td><td>${r[3]===null?'—':money(r[3])}</td><td>${r[2]===null?'—':pct(r[2]?((r[1]-r[2])/r[2]*100):null)}</td></tr>`).join('');
    const monthData=await obterDados(inicioMes,fimMesAtual);
    const daily=(monthData.vendasPorDia||[]);
    chartCanvas($('performanceChart'),daily.map(x=>x.dia.slice(8,10)),[{values:daily.map(x=>x.faturamento)}]);
    const cats=(monthData.categorias||[]);
    const linhasCats=await Promise.all(cats.map(async c=>{
      const id=c.categoria_id||c.id;
      const alvo=await metaDiariaPara(dataRef,id);
      const realizadoDia=Number((atual.categorias||[]).find(x=>(x.categoria_id||x.id)===id)?.faturamento||0);
      const diferenca=realizadoDia-Number(alvo||0);
      return `<tr><td>${esc(c.nome)}</td><td>${alvo===null?'—':money(alvo)}</td><td>${money(realizadoDia)}</td><td>${money(diferenca)}</td><td>${alvo===null?'Sem meta':realizadoDia>=alvo?'Meta atingida':'Abaixo da meta'}</td></tr>`;
    }));
    $('performanceDepartments').innerHTML=linhasCats.join('')||'<tr><td colspan="5">Não há dados por categoria neste período.</td></tr>';
  }

  async function metaDiariaPara(dataRef,catId) {
    const mes=dataRef.slice(0,7)+'-01';
    const {data,error}=await supabase.from('dashboard_metas_mensais').select('id,meta_valor').eq('cliente_id',CLIENTE_ID).eq('mes_referencia',mes).maybeSingle();
    if(error) throw error; if(!data) return null;
    let percentual=100;
    if(catId) {
      const q=await supabase.from('dashboard_metas_categorias').select('percentual').eq('meta_id',data.id).eq('categoria_id',catId).maybeSingle();
      if(q.error) throw q.error; percentual=Number(q.data?.percentual||0);
    }
    const ini=mes,fim=ultimoDiaMes(dataRef),ds=diasEntre(ini,fim),ab=ds.filter(d=>diaAberto(d)),rest=ab.filter(d=>d>=dataRef).length;
    const mesDados=await obterDados(ini,fim);
    const realizado=catId
      ? Number((mesDados.categorias||[]).find(c=>(c.categoria_id||c.id)===catId)?.faturamento||0)
      : Number(mesDados.faturamento||0);
    const restante=Math.max(0,Number(data.meta_valor)*percentual/100-realizado);
    return rest?restante/rest:null;
  }

  async function obterDados(ini,fim) {
    if(obterFonte()==='erp') return buscarERP(ini,fim);
    if(obterFonte()==='csv') return buscarCSV(ini,fim);
    return buscarApi(ini,fim);
  }

  async function carregarEvolucao() {
    const a=$('evolutionStart1')?.value,b=$('evolutionEnd1')?.value,c=$('evolutionStart2')?.value,d=$('evolutionEnd2')?.value;
    if(!a||!b||!c||!d||a>b||c>d) throw new Error('Informe dois períodos válidos.');
    const nivel=$('evolutionLevel')?.value||'geral',catId=$('evolutionDepartment')?.value||'',prodId=$('evolutionProduct')?.value||'';
    const [p1,p2]=await Promise.all([obterDados(a,b),obterDados(c,d)]);
    const valor=(x)=>{
      if(nivel==='departamento') return (x.categorias||[]).find(z=>(z.categoria_id||z.id)===catId)?.faturamento||0;
      if(nivel==='produto') return (x.produtos||[]).find(z=>String(z.id)===String(prodId))?.faturamento||0;
      return x.faturamento||0;
    };
    const v1=valor(p1),v2=valor(p2),dif=v2-v1,variacao=v1?dif/v1*100:null;
    $('evolutionKpis').innerHTML=[
      ['Total do período 1',money(v1)],['Total do período 2',money(v2)],['Diferença em R$',money(dif)],['Variação percentual',pct(variacao)]
    ].map(x=>`<div class="module-card dashboard-kpi"><small>${x[0]}</small><strong>${x[1]}</strong><span>Comparação dos períodos</span></div>`).join('');
    const labels=['Período 1','Período 2'];
    chartCanvas($('evolutionChart'),labels,[{values:[v1,v2]}]);
    $('evolutionDetails').innerHTML=`<tr><td>${nivel==='geral'?'Empresa':nivel==='departamento'?'Categoria':'Produto selecionado'}</td><td>${money(v1)}</td><td>${money(v2)}</td><td>${money(dif)}</td><td>${pct(variacao)}</td></tr>`;
  }

  function preencherFiltrosAnalise() {
    const cats=(current.categorias||[]).filter(c=>c.id||c.categoria_id);
    ['performanceDepartment','evolutionDepartment'].forEach(id=>{
      const el=$(id); if(!el)return; const val=el.value;
      el.innerHTML='<option value="">Todas as categorias</option>'+cats.map(c=>`<option value="${esc(c.categoria_id||c.id)}">${esc(c.nome)}</option>`).join('');
      if(cats.some(c=>(c.categoria_id||c.id)===val)) el.value=val;
    });
    const prod=$('evolutionProduct');
    if(prod){const val=prod.value;prod.innerHTML='<option value="">Selecione um produto</option>'+(current.produtos||[]).map(p=>`<option value="${esc(p.id||'')}">${esc(p.nome)}</option>`).join('');if((current.produtos||[]).some(p=>String(p.id)===val))prod.value=val;}
  }

  function exportarCSV() {
    const area=document.querySelector('[data-dashboard-area]:not([hidden])')?.dataset.dashboardArea||'live';
    let rows=[];
    if(area==='live') rows=[['Indicador','Valor'],['Faturamento',current.faturamento],['Vendas',current.vendas],['Ticket médio',current.ticket??''],...(current.produtos||[]).map(p=>['Produto: '+p.nome,p.faturamento??''])];
    else if(area==='performance') rows=[['Indicador','Valor'],...Array.from($('performanceKpis')?.children||[]).map(x=>[x.querySelector('small')?.textContent||'',x.querySelector('strong')?.textContent||''])];
    else if(area==='evolution') rows=[['Indicador','Valor'],...Array.from($('evolutionKpis')?.children||[]).map(x=>[x.querySelector('small')?.textContent||'',x.querySelector('strong')?.textContent||''])];
    else rows=[['Tipo','Registros'],[$('importType')?.value||'',csvRegistros.length]];
    const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');
    const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`river-dashboard-${area}-${hojeLocal()}.csv`;a.click();URL.revokeObjectURL(url);
  }

  montarCalendarioUI();
  if($('goalMonth') && !$('goalMonth').value) $('goalMonth').value=hojeLocal().slice(0,7);
  if($('performanceDate') && !$('performanceDate').value) $('performanceDate').value=hojeLocal();
  const dataInicioPadrao=deslocar(hojeLocal(),-29);
  ['evolutionStart1','evolutionEnd1','evolutionStart2','evolutionEnd2'].forEach((id,i)=>{if($(id)&&!$(id).value)$(id).value=i<2?(i===0?dataInicioPadrao:hojeLocal()):(i===2?deslocar(dataInicioPadrao,-30):deslocar(hojeLocal(),-30));});
  $('goalMonth')?.addEventListener('change',()=>carregarMeta($('goalMonth').value+'-01').catch(e=>aviso('err',e.message)));
  $('goalDepartments')?.addEventListener('input',atualizarTotalPercentual);
  $('saveGoalSettings')?.addEventListener('click',()=>salvarMeta().catch(e=>aviso('err',e.message)));
  $('addCalendarException')?.addEventListener('click',()=>adicionarExcecao().catch(e=>aviso('err',e.message)));
  $('loadPerformance')?.addEventListener('click',()=>carregarDesempenho().catch(e=>aviso('err',e.message)));
  $('loadEvolution')?.addEventListener('click',()=>carregarEvolucao().catch(e=>aviso('err',e.message)));
  $('exportCsv')?.addEventListener('click',exportarCSV);
  $('exportPdf')?.addEventListener('click',()=>window.print());
  $('printReport')?.addEventListener('click',()=>window.print());

  // =====================================================
  // INICIALIZAÇÃO
  // =====================================================

  lerCfg();
  await carregarFonteAdministrada();

  // Caso o HTML ainda tenha o valor antigo "supabase",
  // ele é convertido para CSV.
  if ($('mode') && $('mode').value === 'supabase') {
    $('mode').value = 'csv';
  }

  ajustarCampos();
  atualizarCamposCsv();

  // Fonte inicial ERP, caso o seletor esteja preparado.
  if ($('mode') && !['erp', 'csv', 'api'].includes($('mode').value)) {
    $('mode').value = 'erp';
  }

  await atualizar();

  try {
    await carregarCalendario();
    await atualizarMetasVisuais();
  } catch (e) {
    console.warn('Metas/calendário ainda não disponíveis:', e);
    aviso('err', 'Não foi possível carregar metas ou calendário: ' + e.message);
  }

})();