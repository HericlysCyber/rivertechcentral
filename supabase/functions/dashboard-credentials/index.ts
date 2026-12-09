import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function bytesToBytea(bytes: Uint8Array): string {
  return "\\x" +
    Array.from(bytes)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
}

function byteaToBytes(value: string): Uint8Array {
  const hex = value.startsWith("\\x") ? value.slice(2) : value;

  if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)) {
    throw new Error("Formato binário armazenado inválido.");
  }

  const result = new Uint8Array(hex.length / 2);

  for (let i = 0; i < result.length; i++) {
    result[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }

  return result;
}

async function getEncryptionKey(): Promise<CryptoKey> {
  const encoded = Deno.env.get("DASHBOARD_CREDENTIALS_KEY");

  if (!encoded) {
    throw new Error("Chave de criptografia não configurada no servidor.");
  }

  const raw = base64ToBytes(encoded);

  if (raw.length !== 32) {
    throw new Error("A chave de criptografia deve possuir exatamente 32 bytes.");
  }

  return await crypto.subtle.importKey(
    "raw",
    raw,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

function getKeyVersion(): string {
  const version =
    Deno.env.get("DASHBOARD_CREDENTIALS_KEY_VERSION") || "v1";

  if (!/^[a-zA-Z0-9_-]{1,30}$/.test(version)) {
    throw new Error("Versão da chave inválida.");
  }

  return version;
}

function additionalData(
  conectorConfigId: string,
  keyVersion: string,
): Uint8Array {
  return encoder.encode(
    `RIVER_TECH_CENTRAL|${conectorConfigId}|${keyVersion}`,
  );
}

async function encryptSecret(
  conectorConfigId: string,
  secret: Record<string, unknown>,
) {
  const key = await getEncryptionKey();
  const keyVersion = getKeyVersion();

  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plainText = encoder.encode(JSON.stringify(secret));

  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: nonce,
      additionalData: additionalData(conectorConfigId, keyVersion),
      tagLength: 128,
    },
    key,
    plainText,
  );

  return {
    segredo_cifrado: bytesToBytea(new Uint8Array(encrypted)),
    nonce: bytesToBytea(nonce),
    algoritmo: "AES-256-GCM",
    chave_versao: keyVersion,
  };
}

// Utilizada apenas internamente pelo servidor.
// Nunca retorna o segredo em respostas HTTP.
async function decryptSecret(
  conectorConfigId: string,
  encryptedValue: string,
  nonceValue: string,
  keyVersion: string,
): Promise<Record<string, unknown>> {
  const key = await getEncryptionKey();

  const encrypted = byteaToBytes(encryptedValue);
  const nonce = byteaToBytes(nonceValue);

  if (nonce.length !== 12) {
    throw new Error("Nonce inválido.");
  }

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: nonce,
      additionalData: additionalData(conectorConfigId, keyVersion),
      tagLength: 128,
    },
    key,
    encrypted,
  );

  const parsed = JSON.parse(decoder.decode(decrypted));

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    throw new Error("Conteúdo de credenciais inválido.");
  }

  return parsed as Record<string, unknown>;
}

function validUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}

function validCredentialObject(
  value: unknown,
): value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) return false;

  const jsonText = JSON.stringify(value);

  if (encoder.encode(jsonText).length > 16000) return false;

  const entries = Object.entries(value);

  if (entries.length === 0 || entries.length > 30) return false;

  return entries.every(([key, item]) =>
    /^[a-zA-Z0-9_-]{1,80}$/.test(key) &&
    typeof item === "string" &&
    item.length <= 4000
  );
}

async function authorizeAdmin(
  userClient: ReturnType<typeof createClient>,
  userId: string,
): Promise<boolean> {
  const { data, error } = await userClient
    .from("perfis")
    .select("tipo,ativo")
    .eq("id", userId)
    .maybeSingle();

  return !error && data?.tipo === "admin" && data?.ativo === true;
}

async function validateOwnership(
  db: ReturnType<typeof createClient>,
  conectorConfigId: string,
  clienteId: string,
) {
  const { data: config, error: configError } = await db
    .from("dashboard_conectores_config")
    .select("id,fonte_id,ativo")
    .eq("id", conectorConfigId)
    .maybeSingle();

  if (configError || !config) {
    return { ok: false, status: 404, message: "Conector não encontrado." };
  }

  const { data: fonte, error: fonteError } = await db
    .from("dashboard_fontes")
    .select("id,cliente_id,ativo")
    .eq("id", config.fonte_id)
    .maybeSingle();

  if (fonteError || !fonte) {
    return { ok: false, status: 404, message: "Fonte de integração não encontrada." };
  }

  if (fonte.cliente_id !== clienteId) {
    return { ok: false, status: 403, message: "O conector não pertence ao cliente informado." };
  }

  if (fonte.ativo !== true) {
    return { ok: false, status: 409, message: "A fonte de integração está inativa." };
  }

  return { ok: true, status: 200, message: "Vínculo validado." };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return json({ ok: false, message: "Método não permitido." }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json({
        ok: false,
        message: "Configuração do Supabase incompleta no servidor.",
      }, 500);
    }

    const authorization = req.headers.get("Authorization");

    if (!authorization) {
      return json({ ok: false, message: "Não autenticado." }, 401);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false },
    });

    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return json({ ok: false, message: "Sessão inválida." }, 401);
    }

    if (!(await authorizeAdmin(userClient, user.id))) {
      return json({
        ok: false,
        message: "Acesso exclusivo ao Administrador Geral.",
      }, 403);
    }

    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false },
    });

    const body = await req.json();
    const action = String(body.action || "");

    // TESTE: usa uma credencial fictícia e verifica
    // criptografia e descriptografia internamente.
    if (action === "test_crypto") {
      const sample = {
        api_key: "RIVER_TESTE_FICTICIO_NAO_UTILIZAR",
        ambiente: "SIMULACAO",
      };

      const testId = "00000000-0000-4000-8000-000000000001";
      const encrypted = await encryptSecret(testId, sample);

      const decrypted = await decryptSecret(
        testId,
        encrypted.segredo_cifrado,
        encrypted.nonce,
        encrypted.chave_versao,
      );

      const success =
        JSON.stringify(sample) === JSON.stringify(decrypted);

      return json({
        ok: success,
        teste: "AES-256-GCM",
        criptografia: success ? "APROVADA" : "FALHOU",
        descriptografia_interna: success ? "APROVADA" : "FALHOU",
        segredo_ficticio_persistido: false,
        aviso: "Teste isolado. Nenhuma credencial real foi utilizada.",
      }, success ? 200 : 500);
    }

    const clienteId = body.cliente_id;
    const conectorConfigId = body.conector_config_id;

    if (!validUuid(clienteId) || !validUuid(conectorConfigId)) {
      return json({
        ok: false,
        message: "Identificadores do cliente ou conector inválidos.",
      }, 400);
    }

    const ownership = await validateOwnership(
      db,
      conectorConfigId,
      clienteId,
    );

    if (!ownership.ok) {
      return json({
        ok: false,
        message: ownership.message,
      }, ownership.status);
    }

    if (action === "save") {
      if (!validCredentialObject(body.credenciais)) {
        return json({
          ok: false,
          message: "Credenciais inválidas. Envie um objeto com campos de texto.",
        }, 400);
      }

      const encrypted = await encryptSecret(
        conectorConfigId,
        body.credenciais,
      );

      const { error } = await db
        .from("dashboard_conectores_credenciais")
        .upsert({
          conector_config_id: conectorConfigId,
          segredo_cifrado: encrypted.segredo_cifrado,
          nonce: encrypted.nonce,
          algoritmo: encrypted.algoritmo,
          chave_versao: encrypted.chave_versao,
          atualizado_em: new Date().toISOString(),
        }, {
          onConflict: "conector_config_id",
        });

      if (error) {
        console.error("Falha ao salvar credencial:", error.message);
        return json({
          ok: false,
          message: "Não foi possível armazenar a credencial.",
        }, 500);
      }

      return json({
        ok: true,
        mensagem: "Credencial criptografada e armazenada.",
        conector_config_id: conectorConfigId,
        algoritmo: "AES-256-GCM",
        chave_versao: encrypted.chave_versao,
        segredo_retornado: false,
      });
    }

    if (action === "status") {
      const { data, error } = await db
        .from("dashboard_conectores_credenciais")
        .select("id,algoritmo,chave_versao,criado_em,atualizado_em")
        .eq("conector_config_id", conectorConfigId)
        .maybeSingle();

      if (error) {
        return json({
          ok: false,
          message: "Não foi possível consultar o estado da credencial.",
        }, 500);
      }

      return json({
        ok: true,
        cadastrada: !!data,
        ...(data ? {
          algoritmo: data.algoritmo,
          chave_versao: data.chave_versao,
          atualizado_em: data.atualizado_em,
        } : {}),
        segredo_retornado: false,
      });
    }

    if (action === "delete") {
      const { error } = await db
        .from("dashboard_conectores_credenciais")
        .delete()
        .eq("conector_config_id", conectorConfigId);

      if (error) {
        return json({
          ok: false,
          message: "Não foi possível excluir a credencial.",
        }, 500);
      }

      return json({
        ok: true,
        mensagem: "Credencial excluída.",
        segredo_retornado: false,
      });
    }

    return json({ ok: false, message: "Ação não reconhecida." }, 400);

  } catch (error) {
    // Não registrar payloads, tokens, chaves ou conteúdo criptográfico.
    console.error(
      "Erro interno em dashboard-credentials:",
      error instanceof Error ? error.message : "Erro desconhecido.",
    );

    return json({
      ok: false,
      message: "Erro interno ao processar a operação de credenciais.",
    }, 500);
  }
});