import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,x-client-info,apikey,content-type,asaas-access-token",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const money = (cents: number) => Math.round(Number(cents || 0)) / 100;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const adminDb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    // Webhook Asaas: não usa JWT do usuário. Autenticação pelo token secreto do webhook.
    if (req.headers.has("asaas-access-token")) {
      const expected = Deno.env.get("ASAAS_WEBHOOK_TOKEN");
      const received = req.headers.get("asaas-access-token");
      if (!expected || received !== expected) return out({ ok: false, message: "Webhook não autorizado." }, 401);
      const payload = await req.json();
      const event = String(payload?.event || "");
      const payment = payload?.payment || {};
      const paymentId = payment.id;
      if (!paymentId) return out({ ok: true, ignored: true });
      const { data: invoice } = await adminDb.from("rt_cobrancas").select("*,rt_contratos_clientes(renovacao_automatica_acesso)").eq("provedor_payment_id", paymentId).maybeSingle();
      if (!invoice) return out({ ok: true, ignored: true, reason: "Cobrança River Tech não localizada." });

      if (["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"].includes(event) && invoice.status !== "paga") {
        const paidCents = Math.round(Number(payment.value || money(invoice.valor_centavos)) * 100);
        const paidAt = payment.paymentDate || payment.confirmedDate || new Date().toISOString();
        const { error: payError } = await adminDb.from("rt_pagamentos").upsert({
          cobranca_id: invoice.id,
          cliente_id: invoice.cliente_id,
          valor_centavos: paidCents,
          pago_em: paidAt,
          forma_pagamento: payment.billingType || "BOLETO",
          origem: "asaas",
          referencia_externa: paymentId,
          observacao: "Pagamento confirmado automaticamente pelo Asaas."
        }, { onConflict: "cobranca_id,referencia_externa", ignoreDuplicates: true });
        if (payError) throw payError;
        const { error: invError } = await adminDb.from("rt_cobrancas").update({ status: "paga", pago_em: paidAt, valor_pago_centavos: paidCents, forma_pagamento: payment.billingType || "BOLETO", updated_at: new Date().toISOString() }).eq("id", invoice.id);
        if (invError) throw invError;
        if (invoice.rt_contratos_clientes?.renovacao_automatica_acesso !== false) {
          const { error: renewError } = await adminDb.rpc("rt_service_renovar_acesso", { p_cliente_id: invoice.cliente_id });
          if (renewError) throw renewError;
        }
      } else if (event === "PAYMENT_OVERDUE" && invoice.status === "pendente") {
        await adminDb.from("rt_cobrancas").update({ status: "vencida", updated_at: new Date().toISOString() }).eq("id", invoice.id);
      }
      return out({ ok: true });
    }

    const auth = req.headers.get("Authorization");
    if (!auth) return out({ ok: false, message: "Não autenticado." }, 401);
    const userDb = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: { user } } = await userDb.auth.getUser();
    if (!user) return out({ ok: false, message: "Sessão inválida." }, 401);
    const { data: profile } = await userDb.from("perfis").select("tipo,ativo").eq("id", user.id).single();
    if (!profile || profile.tipo !== "admin" || !profile.ativo) return out({ ok: false, message: "Sem permissão administrativa." }, 403);

    const body = await req.json();
    const apiKey = Deno.env.get("ASAAS_API_KEY");
    if (!apiKey) return out({ ok: false, message: "Configure o secret ASAAS_API_KEY no Supabase antes de operar cobranças." }, 500);
    const apiBase = (Deno.env.get("ASAAS_API_URL") || "https://api-sandbox.asaas.com/v3").replace(/\/$/, "");
    if (body.action === "cancel_boleto") {
      const { data: invoice, error } = await adminDb.from("rt_cobrancas").select("id,status,provedor_payment_id").eq("id", body.cobranca_id).single();
      if (error || !invoice) return out({ ok: false, message: "Cobrança não encontrada." }, 404);
      if (invoice.status === "paga") return out({ ok: false, message: "Uma cobrança paga não pode ser cancelada." }, 409);
      if (invoice.provedor_payment_id) {
        const cancelResponse = await fetch(`${apiBase}/payments/${invoice.provedor_payment_id}`, { method: "DELETE", headers: { "access_token": apiKey } });
        const cancelJson = await cancelResponse.json().catch(() => ({}));
        if (!cancelResponse.ok) return out({ ok: false, message: cancelJson.errors?.[0]?.description || "O Asaas não confirmou o cancelamento." }, 502);
      }
      if (body.keep_invoice !== true) {
        const { error: updateError } = await adminDb.from("rt_cobrancas").update({ status: "cancelada", updated_at: new Date().toISOString() }).eq("id", invoice.id);
        if (updateError) throw updateError;
      }
      return out({ ok: true });
    }
    if (body.action !== "create_boleto") return out({ ok: false, message: "Ação inválida." }, 400);

    const { data: client, error: clientError } = await adminDb.from("clientes").select("id,nome,codigo,auth_user_id").eq("id", body.cliente_id).single();
    if (clientError || !client) return out({ ok: false, message: "Cliente não encontrado." }, 404);
    const { data: contract, error: contractError } = await adminDb.from("rt_contratos_clientes").select("*").eq("cliente_id", client.id).single();
    if (contractError || !contract || !contract.ativo) return out({ ok: false, message: "Configure e ative o contrato financeiro deste cliente antes de gerar a cobrança." }, 400);
    const amountCents = Number(contract.valor_mensal_centavos || 0);
    if (amountCents <= 0) return out({ ok: false, message: "O valor mensal do contrato precisa ser maior que zero." }, 400);
    const documentDigits = String(contract.cpf_cnpj || "").replace(/\D/g, "");
    if (![11, 14].includes(documentDigits.length)) return out({ ok: false, message: "Informe um CPF ou CNPJ válido na configuração financeira do cliente antes de emitir boleto." }, 400);
    const reference = String(body.referencia || "").slice(0, 10);
    let dueDate = String(body.vencimento || "").slice(0, 10);
    if (!dueDate && /^\d{4}-\d{2}-01$/.test(reference)) {
      const [year, month] = reference.split("-").map(Number);
      dueDate = `${year}-${String(month).padStart(2,"0")}-${String(Math.min(28, Math.max(1, Number(contract.dia_vencimento || 10)))).padStart(2,"0")}`;
    }
    if (!/^\d{4}-\d{2}-01$/.test(reference) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return out({ ok: false, message: "Referência ou vencimento inválido." }, 400);

    const { data: existing } = await adminDb.from("rt_cobrancas").select("*").eq("contrato_id", contract.id).eq("referencia", reference).maybeSingle();
    if (existing?.status === "paga") return out({ ok: false, message: "Esta referência já está paga." }, 409);
    if (["pendente", "vencida"].includes(existing?.status || "") && existing?.provedor_payment_id) return out({ ok: true, reused: true, invoice: { id: existing.id, url_boleto: existing.url_boleto, url_fatura: existing.url_fatura, linha_digitavel: existing.linha_digitavel } });

    let email = contract.email_cobranca || undefined;
    if (!email && client.auth_user_id) {
      const { data: authUser } = await adminDb.auth.admin.getUserById(client.auth_user_id);
      email = authUser?.user?.email || undefined;
    }
    const customerData = { name: client.nome, cpfCnpj: documentDigits, email, mobilePhone: String(contract.telefone_cobranca || "").replace(/\D/g, "") || undefined, externalReference: client.id, notificationDisabled: false };
    let customerId = contract.asaas_customer_id;
    if (!customerId) {
      const customerLookup = await fetch(`${apiBase}/customers?externalReference=${encodeURIComponent(client.id)}&limit=10`, { method: "GET", headers: { "access_token": apiKey } });
      if (!customerLookup.ok) return out({ ok: false, message: "Não foi possível verificar o cadastro do cliente no Asaas. Tente novamente antes de criar um novo cadastro." }, 502);
      const customerLookupJson = await customerLookup.json();
      const foundCustomer = (customerLookupJson.data || []).find((item: any) => item.externalReference === client.id);
      if (foundCustomer?.id) customerId = foundCustomer.id;
      else {
        const customerResponse = await fetch(`${apiBase}/customers`, {
          method: "POST", headers: { "Content-Type": "application/json", "access_token": apiKey },
          body: JSON.stringify(customerData)
        });
        const customerJson = await customerResponse.json();
        if (!customerResponse.ok || !customerJson.id) return out({ ok: false, message: customerJson.errors?.[0]?.description || "Não foi possível cadastrar o cliente no Asaas." }, 502);
        customerId = customerJson.id;
      }
      await adminDb.from("rt_contratos_clientes").update({ asaas_customer_id: customerId, updated_at: new Date().toISOString() }).eq("id", contract.id);
    } else {
      const customerResponse = await fetch(`${apiBase}/customers/${customerId}`, {
        method: "PUT", headers: { "Content-Type": "application/json", "access_token": apiKey },
        body: JSON.stringify(customerData)
      });
      const customerJson = await customerResponse.json();
      if (!customerResponse.ok) return out({ ok: false, message: customerJson.errors?.[0]?.description || "Não foi possível atualizar o cadastro do pagador no Asaas." }, 502);
    }

    const invoicePayload = {
      cliente_id: client.id, contrato_id: contract.id, referencia: reference, vencimento: dueDate,
      provedor_payment_id: null, url_fatura: null, url_boleto: null, linha_digitavel: null,
      valor_centavos: amountCents, desconto_percentual: contract.desconto_percentual,
      desconto_dias_antes: contract.desconto_dias_antes, multa_percentual: contract.multa_percentual,
      juros_mensal_percentual: contract.juros_mensal_percentual, tolerancia_dias: contract.tolerancia_dias,
      status: "pendente", provedor: "asaas", descricao: `River Tech — ${client.nome} — ${reference.slice(0,7)}`,
      updated_at: new Date().toISOString()
    };
    let invoiceId = existing?.id;
    if (invoiceId) {
      const { error } = await adminDb.from("rt_cobrancas").update(invoicePayload).eq("id", invoiceId);
      if (error) throw error;
    } else {
      const { data: created, error } = await adminDb.from("rt_cobrancas").insert(invoicePayload).select("id").single();
      if (error) throw error;
      invoiceId = created.id;
    }

    // Recuperação idempotente: se uma tentativa anterior perdeu a resposta após
    // o Asaas registrar a cobrança, localiza pelo externalReference antes de criar outra.
    if (existing && !existing.provedor_payment_id) {
      const lookup = await fetch(`${apiBase}/payments?externalReference=${encodeURIComponent(invoiceId!)}&limit=10`, { method: "GET", headers: { "access_token": apiKey } });
      if (!lookup.ok) return out({ ok: false, message: "Não foi possível verificar se uma cobrança anterior já foi criada no Asaas. Tente novamente após conferir o painel Asaas." }, 502);
      const lookupJson = await lookup.json();
      const prior = (lookupJson.data || []).find((item: any) => item.externalReference === invoiceId && item.billingType === "BOLETO" && !["DELETED", "CANCELED"].includes(item.status));
      if (prior?.id) {
        let priorLine: string | null = null;
        const priorLineResponse = await fetch(`${apiBase}/payments/${prior.id}/identificationField`, { method: "GET", headers: { "access_token": apiKey } });
        if (priorLineResponse.ok) priorLine = (await priorLineResponse.json()).identificationField || null;
        const { data: recovered } = await adminDb.from("rt_cobrancas").update({ provedor_payment_id: prior.id, url_fatura: prior.invoiceUrl || null, url_boleto: prior.bankSlipUrl || prior.invoiceUrl || null, linha_digitavel: priorLine, status: "pendente", updated_at: new Date().toISOString() }).eq("id", invoiceId).select("id,url_fatura,url_boleto,linha_digitavel").single();
        return out({ ok: true, reused: true, recovered: true, invoice: recovered });
      }
    }

    const payment: Record<string, unknown> = {
      customer: customerId, billingType: "BOLETO", value: money(amountCents), dueDate,
      description: invoicePayload.descricao, externalReference: invoiceId,
      fine: { value: Number(contract.multa_percentual || 0), type: "PERCENTAGE" },
      interest: { value: Number(contract.juros_mensal_percentual || 0) }
    };
    if (Number(contract.desconto_percentual || 0) > 0 && Number(contract.desconto_dias_antes || 0) > 0) {
      payment.discount = { value: Number(contract.desconto_percentual), type: "PERCENTAGE", dueDateLimitDays: Number(contract.desconto_dias_antes) };
    }
    const response = await fetch(`${apiBase}/payments`, { method: "POST", headers: { "Content-Type": "application/json", "access_token": apiKey }, body: JSON.stringify(payment) });
    const result = await response.json();
    if (!response.ok || !result.id) {
      await adminDb.from("rt_cobrancas").update({ status: "falha", updated_at: new Date().toISOString() }).eq("id", invoiceId);
      return out({ ok: false, message: result.errors?.[0]?.description || "O Asaas não conseguiu registrar o boleto." }, 502);
    }
    let digitableLine: string | null = null;
    const lineResponse = await fetch(`${apiBase}/payments/${result.id}/identificationField`, { method: "GET", headers: { "access_token": apiKey } });
    if (lineResponse.ok) {
      const lineJson = await lineResponse.json();
      digitableLine = lineJson.identificationField || null;
    }
    const { data: bankSlip } = await adminDb.from("rt_cobrancas").update({
      provedor_payment_id: result.id, url_fatura: result.invoiceUrl || null, url_boleto: result.bankSlipUrl || result.invoiceUrl || null,
      linha_digitavel: digitableLine, status: "pendente", updated_at: new Date().toISOString()
    }).eq("id", invoiceId).select("id,url_fatura,url_boleto,linha_digitavel").single();
    return out({ ok: true, invoice: bankSlip });
  } catch (error) {
    console.error("river-billing:", error);
    return out({ ok: false, message: error instanceof Error ? error.message : "Erro interno ao processar a cobrança." }, 500);
  }
});
