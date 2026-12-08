import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,x-client-info,apikey,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function mockPayload(inicio: string, fim: string) {
  const labels: string[] = [];
  const serie: number[] = [];
  const start = new Date(`${inicio}T12:00:00`);
  const end = new Date(`${fim}T12:00:00`);
  for (let d = new Date(start); d <= end && labels.length < 62; d.setDate(d.getDate() + 1)) {
    labels.push(d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }));
    serie.push([125, 210, 175, 290, 240, 330, 195][labels.length % 7]);
  }
  const faturamento = serie.reduce((a, b) => a + b, 0);
  const vendas = Math.max(1, Math.round(faturamento / 85));
  return {
    origem: "SIMULADOR_PROTHEUS_COMPATIVEL",
    faturamento, vendas, ticket: faturamento / vendas,
    clientes: 18, produtosTotal: 4, crescimento: 8.4,
    labels, serie,
    produtos: [
      { id: "SIM-001", nome: "Produto demonstração A", quantidade: 14, faturamento: 980 },
      { id: "SIM-002", nome: "Produto demonstração B", quantidade: 9, faturamento: 720 },
      { id: "SIM-003", nome: "Produto demonstração C", quantidade: 7, faturamento: 490 },
      { id: "SIM-004", nome: "Produto demonstração D", quantidade: 5, faturamento: 350 },
    ],
    categorias: [
      { id: "CAT-01", nome: "Mercearia", total: 18, faturamento: 1260 },
      { id: "CAT-02", nome: "Bebidas", total: 17, faturamento: 1280 },
    ],
  };
}


async function fetchDummyJson(path: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`https://dummyjson.com${path}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} em ${path}`);
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Tempo limite excedido em ${path}`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function validDate(s: unknown) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ ok: false, message: "Não autenticado." }, 401);

    const userClient = createClient(url, anon, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return json({ ok: false, message: "Sessão inválida." }, 401);

    const db = createClient(url, service, { auth: { persistSession: false } });
    const body = await req.json();
    const action = String(body.action || "");

    // Simulador é deliberadamente isolado: não grava fonte, não altera integração
    // e não ativa a API. Pode ser executado pelo administrador autenticado.
    if (action === "simulate") {
      const { data: perfil } = await userClient.from("perfis")
        .select("tipo,ativo").eq("id", user.id).single();
      if (perfil?.tipo !== "admin" || perfil.ativo !== true)
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);
      const inicio = validDate(body.data_inicio) ? body.data_inicio : new Date().toISOString().slice(0, 10);
      const fim = validDate(body.data_fim) ? body.data_fim : inicio;
      if (fim < inicio) return json({ ok: false, message: "Período inválido." }, 400);
      return json({ ok: true, modo: "SIMULACAO", dados: mockPayload(inicio, fim),
        aviso: "Dados fictícios para validação do formato. Nenhuma integração real foi consultada ou ativada." });
    }

    // Teste real de conectividade com API externa. Somente GET em host fixo,
    // sem gravar dados, sem alterar fontes ativas e sem tocar no vínculo ERP.
    if (action === "test_dummyjson") {
      const { data: perfil } = await userClient.from("perfis")
        .select("tipo,ativo").eq("id", user.id).single();
      if (perfil?.tipo !== "admin" || perfil.ativo !== true)
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);

      const clienteId = String(body.cliente_id || "");
      if (!clienteId) return json({ ok: false, message: "Selecione um cliente da Central." }, 400);
      const { data: cliente, error: clienteError } = await db.from("clientes")
        .select("id,nome,ativo").eq("id", clienteId).maybeSingle();
      if (clienteError || !cliente) return json({ ok: false, message: "Cliente da Central não encontrado." }, 404);
      if (cliente.ativo !== true) return json({ ok: false, message: "O cadastro do cliente está inativo." }, 409);

      const startedAt = Date.now();
      const specs = [
        { key: "conectividade", label: "Conectividade", path: "/test" },
        { key: "produtos", label: "Produtos e estoque", path: "/products?limit=10" },
        { key: "carrinhos", label: "Vendas simuladas", path: "/carts?limit=10" },
      ];
      const results = await Promise.all(specs.map(async (spec) => {
        try {
          const payload = await fetchDummyJson(spec.path);
          if (spec.key === "produtos" && !Array.isArray(payload?.products))
            throw new Error("Formato inesperado: lista products ausente.");
          if (spec.key === "carrinhos" && !Array.isArray(payload?.carts))
            throw new Error("Formato inesperado: lista carts ausente.");
          return { ...spec, ok: true, payload };
        } catch (error) {
          return { ...spec, ok: false, error: error instanceof Error ? error.message : "Falha na consulta." };
        }
      }));

      const productResult = results.find(x => x.key === "produtos");
      const cartResult = results.find(x => x.key === "carrinhos");
      const products = productResult?.ok ? productResult.payload : null;
      const carts = cartResult?.ok ? cartResult.payload : null;
      const allOk = results.every(x => x.ok);
      const cartSample = Array.isArray(carts?.carts) ? carts.carts : [];
      const productSample = Array.isArray(products?.products) ? products.products : [];
      const resumo = {
        produtos_disponiveis_na_api: Number(products?.total || 0),
        produtos_recebidos_na_amostra: productSample.length,
        carrinhos_disponiveis_na_api: Number(carts?.total || 0),
        carrinhos_recebidos_na_amostra: cartSample.length,
        quantidade_itens_na_amostra_de_carrinhos: cartSample.reduce((sum: number, cart: any) => sum + Number(cart?.totalQuantity || 0), 0),
        valor_total_amostra_carrinhos: Number(cartSample.reduce((sum: number, cart: any) => sum + Number(cart?.discountedTotal ?? cart?.total ?? 0), 0).toFixed(2)),
      };
      return json({
        ok: allOk,
        modo: "TESTE_API_EXTERNA",
        cliente: { id: cliente.id, nome: cliente.nome },
        provedor: "DUMMYJSON",
        endpoint_base: "https://dummyjson.com",
        duracao_ms: Date.now() - startedAt,
        testes: results.map(({ key, label, path, ok, error }) => ({ recurso: key, nome: label, endpoint: path, ok, ...(error ? { erro: error } : {}) })),
        resumo,
        amostras: {
          primeiro_produto: productSample[0] ? { id: productSample[0].id, nome: productSample[0].title, categoria: productSample[0].category, preco: productSample[0].price, estoque: productSample[0].stock } : null,
          primeiro_carrinho: cartSample[0] ? { id: cartSample[0].id, total: cartSample[0].total, total_com_desconto: cartSample[0].discountedTotal, quantidade_itens: cartSample[0].totalQuantity } : null,
        },
        aviso: "Teste real somente de leitura. Os valores são dados fictícios da DummyJSON, não representam vendas da Danila nem valores em reais. A API de carrinhos não fornece data de venda para filtrar períodos. Nenhuma configuração, fonte ativa ou vínculo ERP foi alterado.",
      }, allOk ? 200 : 502);
    }

    // Prévia de mapeamento: leitura somente, sem persistir produtos ou alterar fontes.
    if (action === "preview_dummyjson_mapping") {
      const { data: perfil } = await userClient.from("perfis")
        .select("tipo,ativo").eq("id", user.id).single();
      if (perfil?.tipo !== "admin" || perfil.ativo !== true)
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);

      const clienteId = String(body.cliente_id || "");
      if (!clienteId) return json({ ok: false, message: "Selecione um cliente da Central." }, 400);
      const { data: cliente, error: clienteError } = await db.from("clientes")
        .select("id,nome,ativo").eq("id", clienteId).maybeSingle();
      if (clienteError || !cliente) return json({ ok: false, message: "Cliente da Central não encontrado." }, 404);
      if (cliente.ativo !== true) return json({ ok: false, message: "O cadastro do cliente está inativo." }, 409);

      const startedAt = Date.now();
      const payload = await fetchDummyJson("/products?limit=10");
      if (!Array.isArray(payload?.products))
        return json({ ok: false, message: "A DummyJSON retornou um formato de produtos inesperado." }, 502);

      const products = payload.products.map((p: any) => ({
        origem: "DUMMYJSON",
        id_externo: p?.id ?? null,
        nome: String(p?.title ?? ""),
        descricao: String(p?.description ?? ""),
        categoria: String(p?.category ?? ""),
        marca: p?.brand == null ? null : String(p.brand),
        sku: p?.sku == null ? null : String(p.sku),
        preco_api: Number.isFinite(Number(p?.price)) ? Number(p.price) : null,
        estoque_api: Number.isFinite(Number(p?.stock)) ? Number(p.stock) : null,
        disponibilidade: String(p?.availabilityStatus ?? ""),
        imagem_url: String(p?.thumbnail ?? ""),
      }));
      return json({
        ok: true,
        modo: "PREVIA_MAPEAMENTO",
        cliente: { id: cliente.id, nome: cliente.nome },
        provedor: "DUMMYJSON",
        total_disponivel_na_api: Number(payload.total || 0),
        registros_recebidos: products.length,
        duracao_ms: Date.now() - startedAt,
        campos: [
          { externo: "id", padrao_river_tech: "id_externo", tipo: "identificador" },
          { externo: "title", padrao_river_tech: "nome", tipo: "texto" },
          { externo: "description", padrao_river_tech: "descricao", tipo: "texto" },
          { externo: "category", padrao_river_tech: "categoria", tipo: "texto" },
          { externo: "brand", padrao_river_tech: "marca", tipo: "texto opcional" },
          { externo: "sku", padrao_river_tech: "sku", tipo: "código externo" },
          { externo: "price", padrao_river_tech: "preco_api", tipo: "decimal sem moeda presumida" },
          { externo: "stock", padrao_river_tech: "estoque_api", tipo: "quantidade informada pela API" },
          { externo: "availabilityStatus", padrao_river_tech: "disponibilidade", tipo: "texto" },
          { externo: "thumbnail", padrao_river_tech: "imagem_url", tipo: "URL" },
        ],
        produtos: products,
        aviso: "Prévia somente de leitura. Valores e estoque são dados fictícios da DummyJSON. Nenhum produto foi gravado e nenhum dado, fonte ativa ou vínculo ERP foi alterado.",
      });
    }

    // Consulta de cliente: valida vínculo/contrato antes de devolver dados.
    if (action === "read") {
      const { data: access, error: accessError } = await userClient.rpc("meu_cliente_id");
      if (accessError || !access) return json({ ok: false, message: "Cliente não identificado." }, 403);
      const clienteId = String(access);
      const { data: allowed, error: allowedError } = await userClient.rpc("cliente_acesso_valido");
      if (allowedError || allowed !== true) return json({ ok: false, message: "Acesso ao Dashboard indisponível." }, 403);

      const { data: cfg } = await db.from("dashboard_config")
        .select("modo_dados,ativo").eq("cliente_id", clienteId).maybeSingle();
      if (!cfg?.ativo || cfg.modo_dados !== "API")
        return json({ ok: false, message: "A fonte API não está ativada para este cliente." }, 409);

      // A chamada real será habilitada somente quando a configuração criptografada,
      // o mapeamento e a validação SSRF estiverem concluídos na etapa de ativação.
      return json({ ok: false, message: "A fonte API está cadastrada, mas o conector real ainda não foi ativado. Faça o teste administrativo antes da ativação." }, 501);
    }

    return json({ ok: false, message: "Ação não reconhecida." }, 400);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Erro interno." }, 500);
  }
});
