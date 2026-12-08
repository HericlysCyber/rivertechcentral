// River Tech Central V26.1 — produto-lookup
// Busca UM produto por código de barras / código interno para os módulos da Central
// (Cartazeamento, Gestão de Produtos, Dashboard), na mesma lógica de integração do Dashboard:
//   - cliente com vínculo ativo em dashboard_integracoes_erp  -> River Tech ERP (erp_produtos + erp_ofertas)
//   - demais clientes                                          -> central_produtos (catálogo da Central)
// Segurança: exige JWT válido, acesso ativo do cliente (verificar_acesso_cliente) e módulo liberado.
// O cliente (e a empresa ERP) é SEMPRE descoberto no servidor; nada vem do navegador.
//
// Entrada (POST JSON): { "action": "lookup" | "fonte", "codigo": "7891000100103", "modulo": "cartazeamento" }
// Saída: { ok, encontrado, origem: "ERP"|"CENTRAL", produto: { codigo, codigo_barras, nome, unidade,
//          preco, preco_promocional, em_oferta, oferta_fim } }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,x-client-info,apikey,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MODULOS_PERMITIDOS = ["cartazeamento", "gestao-produtos", "dashboard"];

/* ---------- utilidades puras (testadas) ---------- */

// Gera as formas em que o mesmo código pode estar gravado (EAN-13 x UPC-A x zeros à esquerda).
export function variantesCodigo(bruto: unknown): string[] | null {
  const c = String(bruto ?? "").trim();
  if (!/^[0-9A-Za-z._-]{1,30}$/.test(c)) return null;
  const v = new Set<string>([c]);
  if (/^\d+$/.test(c)) {
    const semZeros = c.replace(/^0+/, "");
    if (semZeros) v.add(semZeros);
    if (c.length === 12) v.add("0" + c);                    // UPC-A -> EAN-13
    if (c.length === 13 && c.startsWith("0")) v.add(c.slice(1)); // EAN-13 com 0 -> UPC-A
    if (c.length >= 8 && c.length < 13) v.add(c.padStart(13, "0"));
    if (c.length >= 8 && c.length < 14) v.add(c.padStart(14, "0"));
  }
  return [...v].slice(0, 8);
}

export function normalizarUnidade(u: unknown): string {
  const t = String(u ?? "").trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!t) return "UN";
  const mapa: Record<string, string> = {
    UN: "UN", UND: "UN", UNID: "UN", UNIDADE: "UN", PC: "UN", PECA: "UN",
    KG: "KG", KGS: "KG", KILO: "KG", QUILO: "KG", QUILOS: "KG",
    L: "L", LT: "L", LTS: "L", LITRO: "L", LITROS: "L",
    ML: "ML", PCT: "PCT", PACOTE: "PCT", PT: "PCT", CX: "CX", CAIXA: "CX",
    FD: "FD", FARDO: "FD", PAR: "PAR", DZ: "DZ", DUZIA: "DZ",
  };
  return mapa[t] ?? t.slice(0, 6);
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const positivo = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? Math.round(n * 100) / 100 : null;
};

// Data de hoje no fuso de Alagoas (AAAA-MM-DD), para validar o fim da promoção.
export function hojeBR(agora = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Maceio", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(agora);
  return partes; // en-CA => 2026-12-05
}

export function montarProduto(base: {
  codigo?: unknown; codigo_barras?: unknown; nome?: unknown; unidade?: unknown;
  preco?: unknown; preco_promocional?: unknown; oferta_fim?: unknown;
}) {
  const preco = positivo(base.preco);
  let promo = positivo(base.preco_promocional);
  // promoção só vale se for menor que o preço normal
  if (promo !== null && preco !== null && promo >= preco) promo = null;
  return {
    codigo: String(base.codigo ?? "").trim(),
    codigo_barras: String(base.codigo_barras ?? "").trim(),
    nome: String(base.nome ?? "").trim(),
    unidade: normalizarUnidade(base.unidade),
    preco,
    preco_promocional: promo,
    em_oferta: promo !== null,
    oferta_fim: promo !== null && base.oferta_fim ? String(base.oferta_fim).slice(0, 10) : null,
  };
}

function escolher<T extends Record<string, unknown>>(linhas: T[], variantes: string[]): T | null {
  if (!linhas.length) return null;
  const exato = (c: keyof T) => linhas.find((l) => String(l[c] ?? "").trim() === variantes[0]);
  return exato("codigo_barras") ?? exato("codigo") ?? linhas[0];
}

/* ---------- acesso ao banco ---------- */

type Db = ReturnType<typeof createClient>;

async function buscarNoErp(db: Db, empresaId: string, variantes: string[]) {
  const lista = variantes.join(",");
  const { data, error } = await db
    .from("erp_produtos")
    .select("id,codigo,codigo_barras,nome,descricao,unidade,preco_venda,ativo")
    .eq("empresa_id", empresaId)
    .eq("ativo", true)
    .or(`codigo_barras.in.(${lista}),codigo.in.(${lista})`)
    .limit(10);
  if (error) throw new Error("Erro ao consultar o ERP: " + error.message);
  const achado = escolher((data ?? []) as Record<string, unknown>[], variantes);
  if (!achado) return null;

  // oferta vigente (a mais barata)
  const agora = new Date().toISOString();
  const { data: ofertas, error: erroOferta } = await db
    .from("erp_ofertas")
    .select("preco_oferta,preco_normal,fim_em,status")
    .eq("empresa_id", empresaId)
    .eq("produto_id", achado.id as string)
    .eq("status", "ATIVA")
    .lte("inicio_em", agora)
    .gt("fim_em", agora);
  if (erroOferta) console.warn("produto-lookup: ofertas indisponíveis:", erroOferta.message);

  const oferta = ((ofertas ?? []) as Record<string, unknown>[])
    .filter((o) => positivo(o.preco_oferta) !== null)
    .sort((a, b) => Number(a.preco_oferta) - Number(b.preco_oferta))[0];

  return montarProduto({
    codigo: achado.codigo,
    codigo_barras: achado.codigo_barras,
    nome: achado.nome || achado.descricao,
    unidade: achado.unidade,
    // com oferta ativa, o preço "normal" é o preco_normal da oferta (o PDV pode já ter aplicado a oferta em preco_venda)
    preco: oferta ? (positivo(oferta.preco_normal) ?? achado.preco_venda) : achado.preco_venda,
    preco_promocional: oferta ? oferta.preco_oferta : null,
    oferta_fim: oferta?.fim_em,
  });
}

async function buscarNoCatalogo(db: Db, clienteId: string, variantes: string[]) {
  const lista = variantes.join(",");
  const { data, error } = await db
    .from("central_produtos")
    .select("codigo,codigo_barras,descricao,unidade,preco,preco_promocional,promocao_fim,ativo")
    .eq("cliente_id", clienteId)
    .eq("ativo", true)
    .or(`codigo_barras.in.(${lista}),codigo.in.(${lista})`)
    .limit(10);
  if (error) throw new Error("Erro ao consultar o catálogo da Central: " + error.message);
  const achado = escolher((data ?? []) as Record<string, unknown>[], variantes);
  if (!achado) return null;

  const vigente = !achado.promocao_fim || String(achado.promocao_fim).slice(0, 10) >= hojeBR();
  return montarProduto({
    codigo: achado.codigo,
    codigo_barras: achado.codigo_barras,
    nome: achado.descricao,
    unidade: achado.unidade,
    preco: achado.preco,
    preco_promocional: vigente ? achado.preco_promocional : null,
    oferta_fim: achado.promocao_fim,
  });
}

async function empresaErpDoCliente(db: Db, clienteId: string): Promise<string | null> {
  const { data: vinculo } = await db
    .from("dashboard_integracoes_erp")
    .select("empresa_id,ativo")
    .eq("cliente_id", clienteId)
    .eq("ativo", true)
    .maybeSingle();
  if (!vinculo?.empresa_id) return null;
  const { data: empresa } = await db
    .from("erp_empresas")
    .select("id,ativo,bloqueado")
    .eq("id", vinculo.empresa_id)
    .maybeSingle();
  if (!empresa || empresa.ativo === false || empresa.bloqueado === true) return null;
  return String(vinculo.empresa_id);
}

/* ---------- servidor ---------- */

export async function tratar(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Use POST." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const auth = req.headers.get("Authorization");
    if (!auth) return json({ ok: false, message: "Não autenticado." }, 401);

    const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: { user }, error: erroUsuario } = await userClient.auth.getUser();
    if (erroUsuario || !user) return json({ ok: false, message: "Sessão inválida." }, 401);

    let corpo: Record<string, unknown> = {};
    try { corpo = await req.json(); } catch { /* corpo vazio */ }

    const modulo = String(corpo.modulo ?? "gestao-produtos");
    if (!MODULOS_PERMITIDOS.includes(modulo)) return json({ ok: false, message: "Módulo inválido." }, 400);

    // cliente da Central (mesma regra das telas: verificar_acesso_cliente)
    const { data: acessoBruto, error: erroAcesso } = await userClient.rpc("verificar_acesso_cliente");
    const acesso = Array.isArray(acessoBruto) ? acessoBruto[0] : acessoBruto;
    if (erroAcesso || !acesso?.permitido || !acesso?.cliente_id) {
      return json({ ok: false, message: "Acesso do cliente não liberado." }, 403);
    }
    const clienteId = String(acesso.cliente_id);

    const db = createClient(url, service, { auth: { persistSession: false } });

    // o módulo precisa estar liberado para este cliente
    const { data: mod } = await db.from("modulos").select("id").eq("slug", modulo).eq("ativo", true).maybeSingle();
    if (!mod) return json({ ok: false, message: "Módulo não disponível." }, 403);
    const { data: liberado } = await db
      .from("cliente_modulos").select("modulo_id").eq("cliente_id", clienteId).eq("modulo_id", mod.id).eq("ativo", true).maybeSingle();
    if (!liberado) return json({ ok: false, message: "Módulo não liberado para este cliente." }, 403);

    const empresaId = await empresaErpDoCliente(db, clienteId);
    const fonte = empresaId ? "ERP" : "CENTRAL";

    if (corpo.action === "fonte") return json({ ok: true, fonte });

    if (corpo.action && corpo.action !== "lookup") return json({ ok: false, message: "Ação não reconhecida." }, 400);

    const variantes = variantesCodigo(corpo.codigo);
    if (!variantes) return json({ ok: false, message: "Código inválido. Use letras, números, ponto, traço ou sublinhado." }, 400);

    let produto = null;
    let origem = fonte;
    if (empresaId) produto = await buscarNoErp(db, empresaId, variantes);
    if (!produto) {
      // cliente ERP também pode ter itens extras no catálogo da Central
      produto = await buscarNoCatalogo(db, clienteId, variantes);
      if (produto) origem = "CENTRAL";
    }

    if (!produto) return json({ ok: true, encontrado: false, origem: fonte, codigo: variantes[0] });
    return json({ ok: true, encontrado: true, origem, produto });
  } catch (e) {
    console.error("produto-lookup:", e);
    return json({ ok: false, message: e instanceof Error ? e.message : "Erro interno." }, 500);
  }
}

Deno.serve(tratar);
