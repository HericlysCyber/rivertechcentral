/* River Tech Central V26 — busca de produto integrada.
   Chama a Edge Function produto-lookup, que decide sozinha a fonte do cliente:
   River Tech ERP (integração nativa) ou catálogo da Central (cliente com outro sistema).
   Requer supabase.js carregado (supabaseClient). */
(function () {
  async function chamar(corpo) {
    const { data, error } = await supabaseClient.functions.invoke("produto-lookup", { body: corpo });
    if (error) {
      let msg = "";
      try { const j = await error.context.json(); msg = j && j.message; } catch (e) { /* sem corpo */ }
      throw new Error(msg || error.message || "Não foi possível consultar o produto.");
    }
    if (!data || data.ok === false) throw new Error((data && data.message) || "Não foi possível consultar o produto.");
    return data;
  }

  const ROTULO_ORIGEM = { ERP: "River Tech ERP", CENTRAL: "Catálogo da Central" };

  window.RiverProdutos = {
    ROTULO_ORIGEM,
    // { encontrado, origem, produto } — produto: codigo, codigo_barras, nome, unidade, preco, preco_promocional, em_oferta
    buscar: (codigo, modulo) => chamar({ action: "lookup", codigo: String(codigo || "").trim(), modulo: modulo || "gestao-produtos" }),
    fonte: (modulo) => chamar({ action: "fonte", modulo: modulo || "gestao-produtos" }),
    moeda: (n) => (n === null || n === undefined) ? "" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
  };
})();
