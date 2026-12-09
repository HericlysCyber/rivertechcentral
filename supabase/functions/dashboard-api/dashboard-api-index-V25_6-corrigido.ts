import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,x-client-info,apikey,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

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
    faturamento,
    vendas,
    ticket: faturamento / vendas,
    clientes: 18,
    produtosTotal: 4,
    crescimento: 8.4,
    labels,
    serie,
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

// Verifica o endereço antes de realizar uma requisição externa.
// Nesta primeira versão, aceitamos domínios HTTPS públicos,
// bloqueando endereços locais e destinos privados conhecidos.
function validateExternalEndpoint(value: string): URL {
  let endpoint: URL;

  try {
    endpoint = new URL(value);
  } catch {
    throw new Error("O endpoint cadastrado não é uma URL válida.");
  }

  if (endpoint.protocol !== "https:") {
    throw new Error("A API externa precisa utilizar HTTPS.");
  }

  if (endpoint.username || endpoint.password) {
    throw new Error("Não informe credenciais diretamente na URL.");
  }

  if (!endpoint.hostname || endpoint.hostname.length > 253) {
    throw new Error("Domínio do endpoint inválido.");
  }

  const hostname = endpoint.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  const blockedHosts = [
    "localhost",
    "metadata.google.internal",
    "metadata.google",
    "metadata",
  ];

  if (
    blockedHosts.includes(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("O endpoint aponta para um endereço local ou reservado.");
  }

  // Não aceitar IPs literais nesta primeira versão.
  // Isso evita acesso direto a endereços privados por meio da URL.
  if (
    /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) ||
    hostname.includes(":")
  ) {
    throw new Error("Utilize o domínio HTTPS público da API, não um IP direto.");
  }

  if (hostname === "0.0.0.0" || hostname.endsWith(".invalid")) {
    throw new Error("Domínio não permitido.");
  }

  return endpoint;
}

// Faz a leitura de um endpoint público.
// Não envia credenciais, não segue redirecionamentos e limita o tempo
// e o tamanho da resposta recebida.
async function fetchUniversalEndpoint(endpoint: URL) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(endpoint.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      signal: controller.signal,
      redirect: "error",
    });

    if (!response.ok) {
      throw new Error(`A API respondeu com HTTP ${response.status}.`);
    }

    const contentType = response.headers.get("content-type") || "";

    if (!/application\/json|application\/[^;]+\+json/i.test(contentType)) {
      throw new Error(
        `A resposta não é JSON. Content-Type recebido: ${contentType || "não informado"}.`,
      );
    }

    const contentLength = Number(response.headers.get("content-length") || 0);

    if (contentLength > 2 * 1024 * 1024) {
      throw new Error("A resposta ultrapassa o limite de 2 MB deste teste.");
    }

    const responseText = await response.text();

    if (new TextEncoder().encode(responseText).length > 2 * 1024 * 1024) {
      throw new Error("A resposta ultrapassa o limite de 2 MB deste teste.");
    }

    let payload: any;

    try {
      payload = JSON.parse(responseText);
    } catch {
      throw new Error("A API respondeu, mas o conteúdo não é um JSON válido.");
    }

    return {
      payload,
      statusHttp: response.status,
      contentType,
      tamanhoBytes: new TextEncoder().encode(responseText).length,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Tempo limite de 15 segundos excedido na consulta à API.");
    }

    if (error instanceof TypeError) {
      throw new Error("Não foi possível estabelecer conexão com o endpoint externo.");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

// Identifica uma lista de registros em estruturas JSON comuns.
// Exemplos: products[], data[], items[], results[], records[].
function inspectJsonPayload(payload: any) {
  const candidateKeys = [
    "data",
    "items",
    "results",
    "records",
    "products",
    "produtos",
    "sales",
    "vendas",
    "customers",
    "clientes",
    "orders",
    "pedidos",
    "stock",
    "estoque",
  ];

  let records: any[] | null = null;
  let recordsPath = "";

  if (Array.isArray(payload)) {
    records = payload;
    recordsPath = "$";
  } else if (payload && typeof payload === "object") {
    for (const key of candidateKeys) {
      if (Array.isArray(payload[key])) {
        records = payload[key];
        recordsPath = `$.${key}`;
        break;
      }
    }

    // Também verifica listas dentro de data ou result.
    if (!records) {
      for (const parentKey of ["data", "result", "response"]) {
        const parent = payload[parentKey];

        if (!parent || typeof parent !== "object" || Array.isArray(parent)) {
          continue;
        }

        for (const key of candidateKeys) {
          if (Array.isArray(parent[key])) {
            records = parent[key];
            recordsPath = `$.${parentKey}.${key}`;
            break;
          }
        }

        if (records) break;
      }
    }
  }

  const sample = records?.[0] ?? null;

  const fields =
    sample && typeof sample === "object" && !Array.isArray(sample)
      ? Object.keys(sample).slice(0, 60)
      : payload && typeof payload === "object" && !Array.isArray(payload)
        ? Object.keys(payload).slice(0, 60)
        : [];

  return {
    formato: Array.isArray(payload) ? "LISTA" : typeof payload,
    caminho_lista: recordsPath || null,
    lista_identificada: records !== null,
    quantidade_registros: records?.length ?? null,
    campos_identificados: fields,
    amostra: records
      ? records.slice(0, 3)
      : payload && typeof payload === "object"
        ? payload
        : { valor: payload },
  };
}

// Gravação do histórico.
// Os recursos continuam compatíveis com as restrições da tabela V25.6.
// O provedor pode ser informado para diferenciar DummyJSON de API externa.
async function registerIntegrationHistory(
  db: any,
  entry: {
    cliente_id: string;
    recurso: "TESTE_CONEXAO" | "MAPEAMENTO_PRODUTOS";
    status: "SUCESSO" | "ERRO";
    provedor?: string;
    registros_recebidos?: number;
    duracao_ms?: number;
    mensagem?: string;
    detalhes?: Record<string, unknown>;
  },
) {
  const { error } = await db.from("dashboard_api_historico").insert({
    cliente_id: entry.cliente_id,
    provedor: entry.provedor ?? "DUMMYJSON",
    recurso: entry.recurso,
    status: entry.status,
    registros_recebidos: entry.registros_recebidos ?? 0,
    duracao_ms: entry.duracao_ms ?? null,
    mensagem: entry.mensagem ?? null,
    detalhes: entry.detalhes ?? {},
  });

  if (error) {
    console.error("Falha ao registrar histórico da integração:", error.message);
    return false;
  }

  return true;
}

// Padrão interno River Tech para identificação de produtos.
// Cada campo aceita nomes alternativos usados por diferentes ERPs.
const PRODUCT_FIELD_ALIASES: Record<string, string[]> = {
  id_externo: ["id", "product_id", "produto_id", "codigo_produto"],
  nome: ["title", "name", "nome", "descricao_produto", "product_name"],
  descricao: ["description", "descricao", "detalhes"],
  categoria: ["category", "categoria", "category_name"],
  marca: ["brand", "marca", "manufacturer", "fabricante"],
  codigo: ["sku", "code", "codigo", "codigo_interno", "referencia"],
  codigo_barras: [
    "barcode",
    "ean",
    "gtin",
    "codigo_barras",
    "meta.barcode",
  ],
  preco_venda: [
    "price",
    "sale_price",
    "preco",
    "preco_venda",
    "valor_venda",
  ],
  quantidade_estoque: [
    "stock",
    "quantity",
    "qty",
    "estoque",
    "quantidade",
    "saldo_estoque",
  ],
  imagem_url: ["thumbnail", "image", "image_url", "imagem", "foto"],
};

function readObjectPath(object: any, path: string): any {
  return path.split(".").reduce((value, key) => {
    if (value === null || value === undefined) return undefined;
    return value[key];
  }, object);
}

function suggestProductMapping(sample: any) {
  const suggestions: Record<string, string | null> = {};

  for (const [standardField, aliases] of Object.entries(PRODUCT_FIELD_ALIASES)) {
    const match = aliases.find((path) => {
      const value = readObjectPath(sample, path);
      return value !== undefined && value !== null;
    });

    suggestions[standardField] = match ?? null;
  }

  return suggestions;
}

function normalizeExternalProducts(records: any[], mapping: Record<string, string | null>) {
  return records.map((record) => {
    const normalized: Record<string, unknown> = {};

    for (const [standardField, externalPath] of Object.entries(mapping)) {
      normalized[standardField] = externalPath
        ? readObjectPath(record, externalPath) ?? null
        : null;
    }

    return normalized;
  });
}

const PRODUCT_MAPPING_FIELDS = [
  "id_externo",
  "nome",
  "descricao",
  "categoria",
  "marca",
  "codigo",
  "codigo_barras",
  "preco_venda",
  "quantidade_estoque",
  "imagem_url",
] as const;

function validateProductMapping(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("O mapeamento precisa ser um objeto válido.");
  }

  const input = value as Record<string, unknown>;
  const mapping: Record<string, string | null> = {};

  for (const field of PRODUCT_MAPPING_FIELDS) {
    const path = input[field];

    if (path === null || path === undefined || path === "") {
      mapping[field] = null;
      continue;
    }

    if (
      typeof path !== "string" ||
      path.length > 160 ||
      !/^[a-zA-Z0-9_$]+(\.[a-zA-Z0-9_$]+)*$/.test(path)
    ) {
      throw new Error(`Caminho inválido no campo ${field}.`);
    }

    mapping[field] = path;
  }

  return mapping;
}

async function authorizeDashboardAdmin(userClient: any, userId: string) {
  const { data: perfil, error } = await userClient
    .from("perfis")
    .select("tipo,ativo")
    .eq("id", userId)
    .maybeSingle();

  if (error || perfil?.tipo !== "admin" || perfil.ativo !== true) {
    return false;
  }

  return true;
}

async function getActiveApiSource(db: any, clienteId: string) {
  const { data: fonte, error } = await db
    .from("dashboard_fontes")
    .select("id,cliente_id,nome,tipo,endpoint,ativo")
    .eq("cliente_id", clienteId)
    .eq("tipo", "API")
    .eq("ativo", true)
    .maybeSingle();

  if (error) throw new Error("Falha ao consultar a fonte de dados.");
  if (!fonte) throw new Error("Não existe uma fonte API ativa para este cliente.");

  return fonte;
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

    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return json({ ok: false, message: "Sessão inválida." }, 401);
    }

    const db = createClient(url, service, {
      auth: { persistSession: false },
    });

    const body = await req.json();
    const action = String(body.action || "");

    // Simulador isolado: não grava fonte, não altera integração e não ativa a API.
    if (action === "simulate") {
      const { data: perfil } = await userClient
        .from("perfis")
        .select("tipo,ativo")
        .eq("id", user.id)
        .single();

      if (perfil?.tipo !== "admin" || perfil.ativo !== true) {
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);
      }

      const inicio = validDate(body.data_inicio)
        ? body.data_inicio
        : new Date().toISOString().slice(0, 10);

      const fim = validDate(body.data_fim) ? body.data_fim : inicio;

      if (fim < inicio) {
        return json({ ok: false, message: "Período inválido." }, 400);
      }

      return json({
        ok: true,
        modo: "SIMULACAO",
        dados: mockPayload(inicio, fim),
        aviso: "Dados fictícios para validação do formato. Nenhuma integração real foi consultada ou ativada.",
      });
    }

    // Teste real de conectividade com DummyJSON: somente GET.
    if (action === "test_dummyjson") {
      const { data: perfil } = await userClient
        .from("perfis")
        .select("tipo,ativo")
        .eq("id", user.id)
        .single();

      if (perfil?.tipo !== "admin" || perfil.ativo !== true) {
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);
      }

      const clienteId = String(body.cliente_id || "");

      if (!clienteId) {
        return json({ ok: false, message: "Selecione um cliente da Central." }, 400);
      }

      const { data: cliente, error: clienteError } = await db
        .from("clientes")
        .select("id,nome,ativo")
        .eq("id", clienteId)
        .maybeSingle();

      if (clienteError || !cliente) {
        return json({ ok: false, message: "Cliente da Central não encontrado." }, 404);
      }

      if (cliente.ativo !== true) {
        return json({ ok: false, message: "O cadastro do cliente está inativo." }, 409);
      }

      const startedAt = Date.now();

      const specs = [
        { key: "conectividade", label: "Conectividade", path: "/test" },
        { key: "produtos", label: "Produtos e estoque", path: "/products?limit=10" },
        { key: "carrinhos", label: "Vendas simuladas", path: "/carts?limit=10" },
      ];

      const results = await Promise.all(
        specs.map(async (spec) => {
          try {
            const payload = await fetchDummyJson(spec.path);

            if (spec.key === "produtos" && !Array.isArray(payload?.products)) {
              throw new Error("Formato inesperado: lista products ausente.");
            }

            if (spec.key === "carrinhos" && !Array.isArray(payload?.carts)) {
              throw new Error("Formato inesperado: lista carts ausente.");
            }

            return { ...spec, ok: true, payload };
          } catch (error) {
            return {
              ...spec,
              ok: false,
              error: error instanceof Error ? error.message : "Falha na consulta.",
            };
          }
        }),
      );

      const productResult = results.find((x) => x.key === "produtos");
      const cartResult = results.find((x) => x.key === "carrinhos");
      const products = productResult?.ok ? productResult.payload : null;
      const carts = cartResult?.ok ? cartResult.payload : null;
      const allOk = results.every((x) => x.ok);
      const cartSample = Array.isArray(carts?.carts) ? carts.carts : [];
      const productSample = Array.isArray(products?.products) ? products.products : [];

      const resumo = {
        produtos_disponiveis_na_api: Number(products?.total || 0),
        produtos_recebidos_na_amostra: productSample.length,
        carrinhos_disponiveis_na_api: Number(carts?.total || 0),
        carrinhos_recebidos_na_amostra: cartSample.length,
        quantidade_itens_na_amostra_de_carrinhos: cartSample.reduce(
          (sum: number, cart: any) => sum + Number(cart?.totalQuantity || 0),
          0,
        ),
        valor_total_amostra_carrinhos: Number(
          cartSample
            .reduce(
              (sum: number, cart: any) =>
                sum + Number(cart?.discountedTotal ?? cart?.total ?? 0),
              0,
            )
            .toFixed(2),
        ),
      };

      await registerIntegrationHistory(db, {
        cliente_id: cliente.id,
        recurso: "TESTE_CONEXAO",
        status: allOk ? "SUCESSO" : "ERRO",
        registros_recebidos: productSample.length + cartSample.length,
        duracao_ms: Date.now() - startedAt,
        mensagem: allOk
          ? "Teste de conectividade, produtos e carrinhos concluído."
          : results
              .filter((x) => !x.ok)
              .map((x) => `${x.label}: ${x.error}`)
              .join(" · "),
        detalhes: {
          conectividade: results.find((x) => x.key === "conectividade")?.ok ?? false,
          produtos: productSample.length,
          carrinhos: cartSample.length,
          itens_carrinhos: resumo.quantidade_itens_na_amostra_de_carrinhos,
        },
      });

      return json(
        {
          ok: allOk,
          modo: "TESTE_API_EXTERNA",
          cliente: { id: cliente.id, nome: cliente.nome },
          provedor: "DUMMYJSON",
          endpoint_base: "https://dummyjson.com",
          duracao_ms: Date.now() - startedAt,
          testes: results.map(({ key, label, path, ok, error }) => ({
            recurso: key,
            nome: label,
            endpoint: path,
            ok,
            ...(error ? { erro: error } : {}),
          })),
          resumo,
          amostras: {
            primeiro_produto: productSample[0]
              ? {
                  id: productSample[0].id,
                  nome: productSample[0].title,
                  categoria: productSample[0].category,
                  preco: productSample[0].price,
                  estoque: productSample[0].stock,
                }
              : null,
            primeiro_carrinho: cartSample[0]
              ? {
                  id: cartSample[0].id,
                  total: cartSample[0].total,
                  total_com_desconto: cartSample[0].discountedTotal,
                  quantidade_itens: cartSample[0].totalQuantity,
                }
              : null,
          },
          aviso: "Teste real somente de leitura. Os valores são dados fictícios da DummyJSON, não representam vendas da Danila nem valores em reais. A API de carrinhos não fornece data de venda para filtrar períodos. Nenhuma configuração, fonte ativa ou vínculo ERP foi alterado.",
        },
        allOk ? 200 : 502,
      );
    }

    // Nova consulta universal de API externa.
    // Utiliza a fonte API ativa cadastrada para o cliente selecionado.
    // Somente GET, sem gravação de dados no ERP.
    if (action === "test_external_api") {
      const { data: perfil } = await userClient
        .from("perfis")
        .select("tipo,ativo")
        .eq("id", user.id)
        .single();

      if (perfil?.tipo !== "admin" || perfil.ativo !== true) {
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);
      }

      const clienteId = String(body.cliente_id || "");

      if (!clienteId) {
        return json({ ok: false, message: "Selecione um cliente da Central." }, 400);
      }

      const { data: cliente, error: clienteError } = await db
        .from("clientes")
        .select("id,nome,ativo")
        .eq("id", clienteId)
        .maybeSingle();

      if (clienteError || !cliente) {
        return json({ ok: false, message: "Cliente da Central não encontrado." }, 404);
      }

      if (cliente.ativo !== true) {
        return json({ ok: false, message: "O cadastro do cliente está inativo." }, 409);
      }

      const { data: fonte, error: fonteError } = await db
        .from("dashboard_fontes")
        .select("id,nome,tipo,endpoint,ativo,status")
        .eq("cliente_id", clienteId)
        .eq("tipo", "API")
        .eq("ativo", true)
        .maybeSingle();

      if (fonteError || !fonte) {
        return json({
          ok: false,
          message: "Não foi encontrada uma fonte API ativa para este cliente.",
        }, 404);
      }

      if (!fonte.endpoint) {
        return json({
          ok: false,
          message: "A fonte ativa não possui endpoint cadastrado.",
        }, 400);
      }

      const startedAt = Date.now();

      try {
        const endpoint = validateExternalEndpoint(fonte.endpoint);
        const result = await fetchUniversalEndpoint(endpoint);
        const inspection = inspectJsonPayload(result.payload);
        const duration = Date.now() - startedAt;

        await registerIntegrationHistory(db, {
          cliente_id: cliente.id,
          provedor: "API_EXTERNA",
          recurso: "TESTE_CONEXAO",
          status: "SUCESSO",
          registros_recebidos: inspection.quantidade_registros ?? 1,
          duracao_ms: duration,
          mensagem: "Consulta universal concluída. Resposta JSON recebida com sucesso.",
          detalhes: {
            fonte_id: fonte.id,
            fonte_nome: fonte.nome,
            endpoint: endpoint.origin + endpoint.pathname,
            status_http: result.statusHttp,
            content_type: result.contentType,
            tamanho_bytes: result.tamanhoBytes,
            formato: inspection.formato,
            caminho_lista: inspection.caminho_lista,
            lista_identificada: inspection.lista_identificada,
            quantidade_registros: inspection.quantidade_registros,
            campos_identificados: inspection.campos_identificados,
          },
        });

        return json({
          ok: true,
          modo: "TESTE_API_UNIVERSAL",
          cliente: {
            id: cliente.id,
            nome: cliente.nome,
          },
          fonte: {
            id: fonte.id,
            nome: fonte.nome,
            tipo: fonte.tipo,
            status: fonte.status,
          },
          conexao: {
            sucesso: true,
            metodo: "GET",
            status_http: result.statusHttp,
            content_type: result.contentType,
            tamanho_bytes: result.tamanhoBytes,
            duracao_ms: duration,
          },
          mapeamento: inspection,
          aviso:
            "Consulta externa somente de leitura. Nenhum produto, venda, estoque, preço, cadastro ou vínculo ERP foi alterado. A resposta pertence à API consultada e não deve ser considerada dado real do cliente até sua validação.",
        });
      } catch (error) {
        const duration = Date.now() - startedAt;
        const message = error instanceof Error
          ? error.message
          : "Falha desconhecida na consulta à API externa.";

        await registerIntegrationHistory(db, {
          cliente_id: cliente.id,
          provedor: "API_EXTERNA",
          recurso: "TESTE_CONEXAO",
          status: "ERRO",
          registros_recebidos: 0,
          duracao_ms: duration,
          mensagem: message,
          detalhes: {
            fonte_id: fonte.id,
            fonte_nome: fonte.nome,
            endpoint: fonte.endpoint,
          },
        });

        return json({
          ok: false,
          modo: "TESTE_API_UNIVERSAL",
          cliente: {
            id: cliente.id,
            nome: cliente.nome,
          },
          fonte: {
            id: fonte.id,
            nome: fonte.nome,
          },
          duracao_ms: duration,
          message,
          aviso:
            "A consulta não alterou dados do ERP, o vínculo nativo nem a configuração da fonte.",
        }, 502);
      }
    }

    // Prévia universal de mapeamento de produtos.
    // Identifica nomes de campos comuns em diferentes APIs
    // e converte uma amostra para o padrão interno River Tech.
    // Não grava produtos nem altera o ERP.
    if (action === "preview_external_mapping") {
      const { data: perfil } = await userClient
        .from("perfis")
        .select("tipo,ativo")
        .eq("id", user.id)
        .single();

      if (perfil?.tipo !== "admin" || perfil.ativo !== true) {
        return json({
          ok: false,
          message: "Acesso exclusivo ao Administrador Geral.",
        }, 403);
      }

      const clienteId = String(body.cliente_id || "");

      if (!clienteId) {
        return json({
          ok: false,
          message: "Selecione um cliente da Central.",
        }, 400);
      }

      const { data: cliente, error: clienteError } = await db
        .from("clientes")
        .select("id,nome,ativo")
        .eq("id", clienteId)
        .maybeSingle();

      if (clienteError || !cliente) {
        return json({
          ok: false,
          message: "Cliente da Central não encontrado.",
        }, 404);
      }

      if (cliente.ativo !== true) {
        return json({
          ok: false,
          message: "O cadastro do cliente está inativo.",
        }, 409);
      }

      const { data: fonte, error: fonteError } = await db
        .from("dashboard_fontes")
        .select("id,nome,tipo,endpoint,ativo,status")
        .eq("cliente_id", clienteId)
        .eq("tipo", "API")
        .eq("ativo", true)
        .maybeSingle();

      if (fonteError || !fonte) {
        return json({
          ok: false,
          message: "Não foi encontrada uma fonte API ativa para este cliente.",
        }, 404);
      }

      if (!fonte.endpoint) {
        return json({
          ok: false,
          message: "A fonte ativa não possui endpoint cadastrado.",
        }, 400);
      }

      const startedAt = Date.now();

      try {
        const endpoint = validateExternalEndpoint(fonte.endpoint);
        const result = await fetchUniversalEndpoint(endpoint);
        const inspection = inspectJsonPayload(result.payload);

        if (!inspection.lista_identificada || !Array.isArray(inspection.amostra)) {
          throw new Error(
            "Não foi identificada uma lista de registros para realizar o mapeamento.",
          );
        }

        if (inspection.amostra.length === 0) {
          throw new Error("A API retornou uma lista vazia.");
        }

        const sample = inspection.amostra[0];
const suggestedMapping = suggestProductMapping(sample);

const mapping = body.mapeamento
  ? validateProductMapping(body.mapeamento)
  : suggestedMapping;

        const recordsPath = inspection.caminho_lista;
        const records = recordsPath === "$"
          ? result.payload
          : readObjectPath(result.payload, recordsPath.slice(2));

        if (!Array.isArray(records)) {
          throw new Error("Não foi possível recuperar a lista identificada na resposta.");
        }

        const normalized = normalizeExternalProducts(
          records.slice(0, 10),
          mapping,
        );

        const mappedCount = Object.values(mapping).filter(Boolean).length;
        const duration = Date.now() - startedAt;

        await registerIntegrationHistory(db, {
          cliente_id: cliente.id,
          provedor: "API_EXTERNA",
          recurso: "MAPEAMENTO_PRODUTOS",
          status: "SUCESSO",
          registros_recebidos: normalized.length,
          duracao_ms: duration,
          mensagem: "Prévia universal de mapeamento concluída. Nenhum dado foi gravado no ERP.",
          detalhes: {
            fonte_id: fonte.id,
            fonte_nome: fonte.nome,
            caminho_lista: inspection.caminho_lista,
            campos_padrao_identificados: mappedCount,
            campos_padrao_disponiveis: Object.keys(mapping).length,
          },
        });

        return json({
          ok: true,
          modo: "PREVIA_MAPEAMENTO_UNIVERSAL",
          cliente: {
            id: cliente.id,
            nome: cliente.nome,
          },
          fonte: {
            id: fonte.id,
            nome: fonte.nome,
            tipo: fonte.tipo,
          },
          origem: {
            formato: inspection.formato,
            caminho_lista: inspection.caminho_lista,
            registros_disponiveis: records.length,
            registros_analisados: normalized.length,
          },
          resumo: {
            campos_padrao_identificados: mappedCount,
            campos_padrao_disponiveis: Object.keys(mapping).length,
            percentual_identificacao: Math.round(
              (mappedCount / Object.keys(mapping).length) * 100,
            ),
          },
          mapeamento_sugerido: Object.entries(suggestedMapping).map(
  ([padraoRiverTech, campoExterno]) => ({
    padrao_river_tech: padraoRiverTech,
    campo_externo: campoExterno,
    identificado: campoExterno !== null,
  }),
),
mapeamento_aplicado: Object.entries(mapping).map(
  ([padraoRiverTech, campoExterno]) => ({
    padrao_river_tech: padraoRiverTech,
    campo_externo: campoExterno,
    identificado: campoExterno !== null,
  }),
),
          produtos_normalizados: normalized,
          duracao_ms: duration,
          aviso: body.mapeamento
  ? "Prévia de mapeamento manual. Os campos aplicados foram informados pelo administrador. Nenhum produto, estoque, preço, cadastro ou vínculo ERP foi alterado."
  : "Prévia de mapeamento automático. Os campos foram sugeridos com base na amostra da API. Revise o mapeamento antes de utilizá-lo. Nenhum produto, estoque, preço, cadastro ou vínculo ERP foi alterado.",
        });
      } catch (error) {
        const duration = Date.now() - startedAt;
        const message = error instanceof Error
          ? error.message
          : "Falha desconhecida no mapeamento universal.";

        await registerIntegrationHistory(db, {
          cliente_id: cliente.id,
          provedor: "API_EXTERNA",
          recurso: "MAPEAMENTO_PRODUTOS",
          status: "ERRO",
          registros_recebidos: 0,
          duracao_ms: duration,
          mensagem: message,
          detalhes: {
            fonte_id: fonte.id,
            fonte_nome: fonte.nome,
          },
        });

        return json({
          ok: false,
          modo: "PREVIA_MAPEAMENTO_UNIVERSAL",
          cliente: {
            id: cliente.id,
            nome: cliente.nome,
          },
          fonte: {
            id: fonte.id,
            nome: fonte.nome,
          },
          message,
          aviso: "Nenhum dado do ERP foi alterado.",
        }, 502);
      }
    }

    // Prévia de mapeamento DummyJSON: leitura somente,
    // sem persistir produtos ou alterar fontes.
    if (action === "preview_dummyjson_mapping") {
      const { data: perfil } = await userClient
        .from("perfis")
        .select("tipo,ativo")
        .eq("id", user.id)
        .single();

      if (perfil?.tipo !== "admin" || perfil.ativo !== true) {
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);
      }

      const clienteId = String(body.cliente_id || "");

      if (!clienteId) {
        return json({ ok: false, message: "Selecione um cliente da Central." }, 400);
      }

      const { data: cliente, error: clienteError } = await db
        .from("clientes")
        .select("id,nome,ativo")
        .eq("id", clienteId)
        .maybeSingle();

      if (clienteError || !cliente) {
        return json({ ok: false, message: "Cliente da Central não encontrado." }, 404);
      }

      if (cliente.ativo !== true) {
        return json({ ok: false, message: "O cadastro do cliente está inativo." }, 409);
      }

      const startedAt = Date.now();
      const payload = await fetchDummyJson("/products?limit=10");

      if (!Array.isArray(payload?.products)) {
        await registerIntegrationHistory(db, {
          cliente_id: cliente.id,
          recurso: "MAPEAMENTO_PRODUTOS",
          status: "ERRO",
          registros_recebidos: 0,
          duracao_ms: Date.now() - startedAt,
          mensagem: "A DummyJSON retornou um formato de produtos inesperado.",
        });

        return json(
          { ok: false, message: "A DummyJSON retornou um formato de produtos inesperado." },
          502,
        );
      }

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

      await registerIntegrationHistory(db, {
        cliente_id: cliente.id,
        recurso: "MAPEAMENTO_PRODUTOS",
        status: "SUCESSO",
        registros_recebidos: products.length,
        duracao_ms: Date.now() - startedAt,
        mensagem: "Prévia de mapeamento de produtos concluída. Nenhum dado foi gravado no ERP.",
        detalhes: {
          total_disponivel_na_api: Number(payload.total || 0),
          campos_mapeados: 10,
        },
      });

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

    // Histórico administrativo das consultas registradas para o cliente selecionado.
    if (action === "history_dummyjson") {
      const { data: perfil } = await userClient
        .from("perfis")
        .select("tipo,ativo")
        .eq("id", user.id)
        .single();

      if (perfil?.tipo !== "admin" || perfil.ativo !== true) {
        return json({ ok: false, message: "Acesso exclusivo ao Administrador Geral." }, 403);
      }

      const clienteId = String(body.cliente_id || "");

      if (!clienteId) {
        return json({ ok: false, message: "Selecione um cliente da Central." }, 400);
      }

      const { data: cliente, error: clienteError } = await db
        .from("clientes")
        .select("id,nome")
        .eq("id", clienteId)
        .maybeSingle();

      if (clienteError || !cliente) {
        return json({ ok: false, message: "Cliente da Central não encontrado." }, 404);
      }

      const { data: historico, error: historyError } = await db
        .from("dashboard_api_historico")
        .select("id,cliente_id,provedor,recurso,status,registros_recebidos,duracao_ms,mensagem,detalhes,criado_em")
        .eq("cliente_id", cliente.id)
        .order("criado_em", { ascending: false })
        .limit(50);

      if (historyError) {
        console.error("Falha ao consultar histórico da integração:", historyError.message);

        return json(
          { ok: false, message: `Não foi possível consultar o histórico: ${historyError.message}` },
          500,
        );
      }

      return json({
        ok: true,
        cliente: { id: cliente.id, nome: cliente.nome },
        historico: historico ?? [],
        total: (historico ?? []).length,
      });
    }

// Recupera o mapeamento universal salvo para a fonte API do cliente.
if (action === "get_external_mapping") {
  const authorized = await authorizeDashboardAdmin(userClient, user.id);

  if (!authorized) {
    return json({
      ok: false,
      message: "Acesso exclusivo ao Administrador Geral.",
    }, 403);
  }

  const clienteId = String(body.cliente_id || "");

  if (!clienteId) {
    return json({
      ok: false,
      message: "Selecione um cliente da Central.",
    }, 400);
  }

  const { data: cliente, error: clienteError } = await db
    .from("clientes")
    .select("id,nome,ativo")
    .eq("id", clienteId)
    .maybeSingle();

  if (clienteError || !cliente) {
    return json({
      ok: false,
      message: "Cliente da Central não encontrado.",
    }, 404);
  }

  if (cliente.ativo !== true) {
    return json({
      ok: false,
      message: "O cadastro do cliente está inativo.",
    }, 409);
  }

  const fonte = await getActiveApiSource(db, clienteId);

  const { data: conector, error: connectorError } = await db
    .from("dashboard_conectores_config")
    .select("id,fonte_id,provedor_codigo,provedor_nome,configuracao,recursos,ativo")
    .eq("fonte_id", fonte.id)
    .eq("ativo", true)
    .maybeSingle();

  if (connectorError) {
    throw new Error("Falha ao consultar a configuração do conector.");
  }

  const saved = conector?.configuracao?.mapeamento_produtos ?? null;

  return json({
    ok: true,
    cliente: {
      id: cliente.id,
      nome: cliente.nome,
    },
    fonte: {
      id: fonte.id,
      nome: fonte.nome,
    },
    conector: conector
      ? {
          id: conector.id,
          provedor_codigo: conector.provedor_codigo,
          provedor_nome: conector.provedor_nome,
        }
      : null,
    mapeamento_salvo: saved,
    configurado: !!saved?.campos,
    aviso: "Consulta somente de configuração. Nenhum dado do ERP foi alterado.",
  });
}

// Salva o mapeamento universal na configuração do conector existente.
if (action === "save_external_mapping") {
  const authorized = await authorizeDashboardAdmin(userClient, user.id);

  if (!authorized) {
    return json({
      ok: false,
      message: "Acesso exclusivo ao Administrador Geral.",
    }, 403);
  }

  const clienteId = String(body.cliente_id || "");

  if (!clienteId) {
    return json({
      ok: false,
      message: "Selecione um cliente da Central.",
    }, 400);
  }

  const { data: cliente, error: clienteError } = await db
    .from("clientes")
    .select("id,nome,ativo")
    .eq("id", clienteId)
    .maybeSingle();

  if (clienteError || !cliente) {
    return json({
      ok: false,
      message: "Cliente da Central não encontrado.",
    }, 404);
  }

  if (cliente.ativo !== true) {
    return json({
      ok: false,
      message: "O cadastro do cliente está inativo.",
    }, 409);
  }

  const fonte = await getActiveApiSource(db, clienteId);

  const { data: conector, error: connectorError } = await db
    .from("dashboard_conectores_config")
    .select("id,fonte_id,configuracao,ativo")
    .eq("fonte_id", fonte.id)
    .eq("ativo", true)
    .maybeSingle();

  if (connectorError) {
    throw new Error("Falha ao consultar o conector.");
  }

  if (!conector) {
    return json({
      ok: false,
      message: "Prepare o conector desta fonte antes de salvar o mapeamento.",
    }, 409);
  }

  const mapping = validateProductMapping(body.mapeamento);

  const requiredFields = [
    "id_externo",
    "nome",
    "preco_venda",
    "quantidade_estoque",
  ];

  const missingRequired = requiredFields.filter((field) => !mapping[field]);

  const previousConfig =
    conector.configuracao &&
    typeof conector.configuracao === "object" &&
    !Array.isArray(conector.configuracao)
      ? conector.configuracao
      : {};

  const updatedConfig = {
    ...previousConfig,
    mapeamento_produtos: {
      versao: 1,
      campos: mapping,
      campos_obrigatorios_ausentes: missingRequired,
      atualizado_em: new Date().toISOString(),
    },
  };

  const { data: updated, error: updateError } = await db
    .from("dashboard_conectores_config")
    .update({
      configuracao: updatedConfig,
      atualizado_em: new Date().toISOString(),
    })
    .eq("id", conector.id)
    .eq("fonte_id", fonte.id)
    .select("id,fonte_id,configuracao")
    .single();

  if (updateError || !updated) {
    console.error("Falha ao salvar mapeamento:", updateError?.message);

    return json({
      ok: false,
      message: "Não foi possível salvar o mapeamento.",
    }, 500);
  }

  return json({
    ok: true,
    mensagem: "Mapeamento de produtos salvo com sucesso.",
    cliente: {
      id: cliente.id,
      nome: cliente.nome,
    },
    fonte: {
      id: fonte.id,
      nome: fonte.nome,
    },
    mapeamento: updated.configuracao.mapeamento_produtos,
    campos_obrigatorios_ausentes: missingRequired,
    aviso: "Somente a configuração do conector foi atualizada. Nenhum produto, preço ou estoque foi gravado no ERP.",
  });
}

    // Consulta de cliente: valida vínculo/contrato antes de devolver dados.
    if (action === "read") {
      const { data: access, error: accessError } = await userClient.rpc("meu_cliente_id");

      if (accessError || !access) {
        return json({ ok: false, message: "Cliente não identificado." }, 403);
      }

      const clienteId = String(access);

      const { data: allowed, error: allowedError } = await userClient.rpc("cliente_acesso_valido");

      if (allowedError || allowed !== true) {
        return json({ ok: false, message: "Acesso ao Dashboard indisponível." }, 403);
      }

      const { data: cfg } = await db
        .from("dashboard_config")
        .select("modo_dados,ativo")
        .eq("cliente_id", clienteId)
        .maybeSingle();

      if (!cfg?.ativo || cfg.modo_dados !== "API") {
        return json({ ok: false, message: "A fonte API não está ativada para este cliente." }, 409);
      }

      return json(
        {
          ok: false,
          message: "A fonte API está cadastrada, mas o conector real ainda não foi ativado. Faça o teste administrativo antes da ativação.",
        },
        501,
      );
    }

    return json({ ok: false, message: "Ação não reconhecida." }, 400);
  } catch (e) {
    console.error("Erro na Edge Function dashboard-api:", e);

    return json(
      { ok: false, message: e instanceof Error ? e.message : "Erro interno." },
      500,
    );
  }
});