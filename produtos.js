(async()=>{
  const ctx=await protegerModulo("gestao-produtos","Gestão de Produtos");
  if(!ctx)return;
  const $=id=>document.getElementById(id);
  const T="gp_produtos";
  const CLIENTE=ctx.access.cliente_id;
  $("out").onclick=sairModulo;

  let itens=[];
  let filtroKpi="todos";
  const sessao=[];

  /* ---------- utilidades ---------- */
  const esc=(v="")=>String(v).replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));
  const fmtData=iso=>{const [y,m,d]=String(iso).slice(0,10).split("-");return `${d}/${m}/${y}`;};
  const num=v=>{const n=Number(String(v).replace(",","."));return Number.isFinite(n)?n:NaN;};
  const fmtQtd=n=>Number(n).toLocaleString("pt-BR",{maximumFractionDigits:3});
  function hoje(){const d=new Date();return new Date(d.getFullYear(),d.getMonth(),d.getDate());}
  function diasAte(iso){const [y,m,d]=String(iso).slice(0,10).split("-").map(Number);return Math.round((new Date(y,m-1,d)-hoje())/86400000);}
  function lim(){return {crit:Math.max(1,Number($("limCrit").value)||7),aten:Math.max(2,Number($("limAten").value)||30)};}
  function situacao(dias){const l=lim();if(dias<0)return "venc";if(dias<=l.crit)return "crit";if(dias<=l.aten)return "aten";return "ok";}
  function textoPrazo(dias){
    if(dias<0)return `Vencido há ${-dias} ${-dias===1?"dia":"dias"}`;
    if(dias===0)return "Vence hoje";
    if(dias===1)return "Falta 1 dia";
    return `Faltam ${dias} dias`;
  }
  const ROTULO={venc:["Vencido","b-venc"],crit:["Crítico","b-crit"],aten:["Atenção","b-aten"],ok:["Em dia","b-ok"]};
  function msg(el,t,tipo){el.textContent=t||"";el.className="rt-msg"+(tipo?" "+tipo:"");}

  /* ---------- carregar (todas as páginas de 1000) ---------- */
  async function carregar(){
    const todos=[];
    for(let de=0;de<20000;de+=1000){
      const {data,error}=await supabaseClient.from(T).select("*").eq("cliente_id",CLIENTE).order("validade",{ascending:true}).range(de,de+999);
      if(error){ console.error(error); msg($("gMsg"),"Não foi possível carregar os produtos. Verifique se a migração V21 foi executada.","err"); break; }
      todos.push(...(data||[]));
      if(!data||data.length<1000)break;
    }
    itens=todos;
  }

  /* ---------- abas ---------- */
  function aba(nome){
    document.querySelectorAll("#tabs button").forEach(b=>b.classList.toggle("on",b.dataset.tab===nome));
    $("p-cadastro").hidden=nome!=="cadastro";
    $("p-gestao").hidden=nome!=="gestao";
    $("p-catalogo").hidden=nome!=="catalogo";
    if(nome==="gestao")renderGestao();
    if(nome==="catalogo")abrirCatalogo();
  }
  document.querySelectorAll("#tabs button").forEach(b=>b.onclick=()=>aba(b.dataset.tab));

  /* ---------- cadastro ---------- */
  // Repete a descrição de um lote já lançado antes (último recurso, quando a origem não conhece o código).
  function autoDescricao(){
    const c=$("codigo").value.trim();
    if(!c||($("descricao").value.trim()&&!descAuto))return false;
    const achado=[...itens].reverse().find(i=>i.codigo===c);
    if(!achado)return false;
    $("descricao").value=achado.descricao;descAuto=true;
    return true;
  }

  /* ---------- busca integrada: River Tech ERP (nativo) ou Catálogo da Central ---------- */
  let fonteAtual=null,ultimoCodigoBuscado="",descAuto=false;
  const ROT=window.RiverProdutos.ROTULO_ORIGEM;
  function mostrarFonte(){
    const el=$("fonteInfo");
    el.classList.remove("off");
    el.textContent=fonteAtual==="ERP"
      ?"✅ Integrado ao River Tech ERP — a descrição é preenchida automaticamente ao ler o código."
      :"✅ Usando o Catálogo de produtos da Central — cadastre ou importe seus produtos na aba “Catálogo de produtos”.";
  }
  window.RiverProdutos.fonte("gestao-produtos").then(r=>{fonteAtual=r.fonte;mostrarFonte();}).catch(e=>{
    console.warn("Fonte de produtos:",e);
    $("fonteInfo").classList.add("off");
    $("fonteInfo").textContent="Busca integrada indisponível no momento. Você pode digitar a descrição manualmente.";
  });

  function mostrarAchado(p,origem){
    const el=$("achado");
    el.hidden=false;
    el.innerHTML=`<b>${esc(p.nome)}</b><span>${esc(p.unidade)} · código ${esc(p.codigo_barras||p.codigo||"")}</span>`
      +(p.preco!==null?`<span>Preço ${RiverProdutos.moeda(p.preco)}${p.em_oferta?` · <em>oferta ${RiverProdutos.moeda(p.preco_promocional)}</em>`:""}</span>`:"")
      +`<small>Origem: ${esc(ROT[origem]||origem)}</small>`;
    $("quantidade").placeholder=p.unidade==="KG"?"kg":"0";
  }

  async function preencherPeloCodigo(bruto,enter){
    const codigo=String(bruto||"").trim();
    if(!codigo)return;
    if(codigo===ultimoCodigoBuscado&&!enter)return;
    ultimoCodigoBuscado=codigo;
    $("achado").hidden=true;
    if(!/^[0-9A-Za-z._-]{1,30}$/.test(codigo)){msg($("msg"),"Código com caracteres não permitidos.","err");return;}
    msg($("msg"),"Buscando o produto…");
    let r;
    try{r=await window.RiverProdutos.buscar(codigo,"gestao-produtos");}
    catch(e){
      console.warn("Busca de produto:",e);
      if(autoDescricao()){msg($("msg"),"Busca integrada indisponível; repeti a descrição de um lote anterior. Confira.","err");$("quantidade").focus();}
      else{msg($("msg"),"Busca integrada indisponível ("+e.message+"). Digite a descrição.","err");$("descricao").focus();}
      return;
    }
    if($("codigo").value.trim()!==codigo)return; // o código já foi trocado enquanto buscava
    if(r.encontrado){
      const p=r.produto;
      if(!$("descricao").value.trim()||descAuto){$("descricao").value=p.nome;descAuto=true;}
      mostrarAchado(p,r.origem);
      msg($("msg"),"Produto encontrado. Informe a quantidade e a validade.","ok");
      $("quantidade").focus();
    }else if(autoDescricao()){
      msg($("msg"),"Não está no cadastro de origem, mas já foi lançado antes: descrição repetida. Confira.","ok");
      $("quantidade").focus();
    }else{
      msg($("msg"),`Código ${codigo} não encontrado em ${ROT[r.origem]||"cadastro"}. Digite a descrição para cadastrá-lo.`,"err");
      $("descricao").focus();
    }
  }

  $("codigo").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();preencherPeloCodigo($("codigo").value,true);}});
  $("codigo").addEventListener("blur",()=>preencherPeloCodigo($("codigo").value,false));
  $("descricao").addEventListener("input",()=>{descAuto=false;});

  /* ---------- leitura pela câmera ---------- */
  const TXT_CAM="📷 Ler código de barras com a câmera";
  const leitor=RiverLeitor.criar({
    video:$("gpVideo"),fallback:$("gpLeitorFallback"),
    onCodigo:c=>{
      if(c!==$("codigo").value.trim()){$("quantidade").value="";$("validade").value="";}
      $("codigo").value=c;
      preencherPeloCodigo(c,true);
    },
    onErro:m=>{msg($("msg"),m,"err");$("boxCamera").hidden=true;$("btnCamera").textContent=TXT_CAM;}
  });
  $("btnCamera").onclick=async()=>{
    if(leitor.ativo){leitor.parar();$("boxCamera").hidden=true;$("btnCamera").textContent=TXT_CAM;return;}
    $("boxCamera").hidden=false;
    const ok=await leitor.iniciar();
    if(ok)$("btnCamera").textContent="⏹ Desligar câmera";else $("boxCamera").hidden=true;
  };
  window.addEventListener("pagehide",()=>leitor.parar());
  window.__gpLeitor=leitor; // usado nos testes

  function renderSessao(){
    $("sessao").className=sessao.length?"":"rt-empty";
    $("sessao").innerHTML=sessao.length
      ?`<div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Código</th><th>Descrição</th><th>Quantidade</th><th>Validade</th></tr></thead><tbody>${sessao.slice().reverse().map(s=>`<tr><td>${esc(s.codigo)}</td><td>${esc(s.descricao)}</td><td>${fmtQtd(s.quantidade)}</td><td>${fmtData(s.validade)}</td></tr>`).join("")}</tbody></table></div>`
      :"Nenhum produto adicionado ainda.";
  }

  async function salvarLote(codigo,descricao,qtd,validade){
    const existente=itens.find(i=>i.codigo===codigo&&String(i.validade).slice(0,10)===validade);
    if(existente){
      const nova=Number(existente.quantidade)+qtd;
      const {error}=await supabaseClient.from(T).update({quantidade:nova,descricao}).eq("id",existente.id);
      if(error)throw error;
      existente.quantidade=nova;existente.descricao=descricao;
      return {somado:true,total:nova};
    }
    const {data,error}=await supabaseClient.from(T).insert({cliente_id:CLIENTE,codigo,descricao,quantidade:qtd,validade}).select("*").single();
    if(error)throw error;
    itens.push(data);
    return {somado:false,total:qtd};
  }

  $("form").addEventListener("submit",async e=>{
    e.preventDefault();
    const codigo=$("codigo").value.trim(), descricao=$("descricao").value.trim(), qtd=num($("quantidade").value), validade=$("validade").value;
    if(!codigo||!descricao){msg($("msg"),"Informe o código e a descrição.","err");return;}
    if(!(qtd>=0)){msg($("msg"),"Informe uma quantidade válida.","err");return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(validade)){msg($("msg"),"Informe a data de validade.","err");return;}
    $("btnAdd").disabled=true;
    try{
      const r=await salvarLote(codigo,descricao,qtd,validade);
      sessao.push({codigo,descricao,quantidade:qtd,validade});
      renderSessao();
      msg($("msg"),r.somado?`Lote já existia: quantidade somada (total ${fmtQtd(r.total)}).`:"Produto adicionado.","ok");
      $("form").reset();$("achado").hidden=true;descAuto=false;ultimoCodigoBuscado="";
      if(!leitor.ativo)$("codigo").focus();
      atualizarContagem();
    }catch(err){console.error(err);msg($("msg"),"Não foi possível salvar. Verifique a migração V21 e sua conexão.","err");}
    finally{$("btnAdd").disabled=false;}
  });

  /* ---------- importar CSV ---------- */
  // aceita dd/mm/aaaa e aaaa-mm-dd; recusa datas que não existem (ex.: 31/13/2026, 30/02/2026)
  function dataReal(a,m,d){
    const dt=new Date(a,m-1,d);
    return dt.getFullYear()===a&&dt.getMonth()===m-1&&dt.getDate()===d;
  }
  function lerData(t){
    t=String(t||"").trim();
    let m=t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if(m)return dataReal(+m[3],+m[2],+m[1])?`${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`:null;
    m=t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m&&dataReal(+m[1],+m[2],+m[3])?t:null;
  }
  $("btnCsv").onclick=async()=>{
    const f=$("csv").files?.[0];
    if(!f){msg($("csvMsg"),"Escolha um arquivo CSV.","err");return;}
    const texto=await f.text();
    const linhas=texto.split(/\r?\n/).filter(l=>l.trim());
    const sep=(linhas[0]||"").includes(";")?";":",";
    const novos=new Map(), erros=[];
    linhas.forEach((l,i)=>{
      const c=l.split(sep).map(x=>x.trim().replace(/^"|"$/g,""));
      if(c.length<4){erros.push(i+1);return;}
      const [codigo,descricao,q,v]=c, qtd=num(q), val=lerData(v);
      if(i===0&&Number.isNaN(qtd))return; // cabeçalho
      if(!codigo||!descricao||!(qtd>=0)||!val){erros.push(i+1);return;}
      const k=codigo+"|"+val, ant=novos.get(k);
      novos.set(k,{codigo,descricao,quantidade:(ant?ant.quantidade:0)+qtd,validade:val});
    });
    if(!novos.size){msg($("csvMsg"),"Nenhuma linha válida encontrada.","err");return;}
    // soma com lotes já existentes
    const linhasFinais=[...novos.values()].map(n=>{
      const ex=itens.find(i=>i.codigo===n.codigo&&String(i.validade).slice(0,10)===n.validade);
      return {cliente_id:CLIENTE,codigo:n.codigo,descricao:n.descricao,quantidade:n.quantidade+(ex?Number(ex.quantidade):0),validade:n.validade};
    });
    $("btnCsv").disabled=true;
    try{
      for(let i=0;i<linhasFinais.length;i+=500){
        const {error}=await supabaseClient.from(T).upsert(linhasFinais.slice(i,i+500),{onConflict:"cliente_id,codigo,validade"});
        if(error)throw error;
      }
      await carregar();atualizarContagem();
      msg($("csvMsg"),`${linhasFinais.length} lote(s) importado(s).`+(erros.length?` Linhas com problema (número da linha no arquivo): ${erros.slice(0,8).join(", ")}${erros.length>8?"…":""}.`:""),erros.length?"":"ok");
      $("csv").value="";
    }catch(err){console.error(err);msg($("csvMsg"),"Não foi possível importar. Verifique a migração V21.","err");}
    finally{$("btnCsv").disabled=false;}
  };

  /* ---------- gestão ---------- */
  function atualizarContagem(){
    const c=itens.length;$("tabCount").textContent=c;
  }
  function renderKpis(cont){
    const defs=[["venc","Vencidos","k-venc"],["crit","Críticos","k-crit"],["aten","Atenção","k-aten"],["ok","Em dia","k-ok"]];
    $("kpis").innerHTML=defs.map(([k,t,cl])=>`<button type="button" class="rt-kpi ${cl}${filtroKpi===k?" sel":""}" data-k="${k}"><span>${t}</span><strong>${cont[k]}</strong></button>`).join("");
    $("kpis").querySelectorAll("[data-k]").forEach(b=>b.onclick=()=>{
      filtroKpi=filtroKpi===b.dataset.k?"todos":b.dataset.k;
      $("filtro").value=filtroKpi;renderGestao();
    });
  }

  function renderGestao(){
    const cont={venc:0,crit:0,aten:0,ok:0};
    const base=itens.map(i=>{const d=diasAte(i.validade);const s=situacao(d);cont[s]++;return {...i,dias:d,sit:s};});
    renderKpis(cont);
    const q=$("busca").value.trim().toLowerCase(), f=$("filtro").value;
    const lista=base
      .filter(i=>(f==="todos"||i.sit===f)&&(!q||i.codigo.toLowerCase().includes(q)||i.descricao.toLowerCase().includes(q)))
      .sort((a,b)=>a.dias-b.dias||a.descricao.localeCompare(b.descricao));
    $("lista").innerHTML=lista.length?lista.map(i=>`
      <tr>
        <td><span class="rt-badge ${ROTULO[i.sit][1]}">${ROTULO[i.sit][0]}</span></td>
        <td>${esc(i.codigo)}</td>
        <td>${esc(i.descricao)}</td>
        <td>${fmtData(i.validade)}</td>
        <td><b>${textoPrazo(i.dias)}</b></td>
        <td><input type="number" min="0" step="any" value="${Number(i.quantidade)}" data-q="${i.id}" aria-label="Quantidade"></td>
        <td><button type="button" class="rt-mini danger" data-del="${i.id}">Dar baixa</button></td>
      </tr>`).join(""):`<tr><td colspan="7" class="rt-empty">${itens.length?"Nenhum produto neste filtro.":"Nenhum produto cadastrado ainda. Use a aba Cadastro."}</td></tr>`;
    atualizarContagem();

    $("lista").querySelectorAll("[data-q]").forEach(inp=>inp.addEventListener("change",async()=>{
      const it=itens.find(x=>x.id===inp.dataset.q); if(!it)return;
      const n=num(inp.value);
      if(!(n>=0)){inp.value=Number(it.quantidade);msg($("gMsg"),"Quantidade inválida.","err");return;}
      const {error}=await supabaseClient.from(T).update({quantidade:n}).eq("id",it.id);
      if(error){console.error(error);inp.value=Number(it.quantidade);msg($("gMsg"),"Não foi possível salvar a quantidade.","err");return;}
      it.quantidade=n;inp.classList.add("saved");setTimeout(()=>inp.classList.remove("saved"),1200);msg($("gMsg"),"");
    }));
    $("lista").querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",async()=>{
      const it=itens.find(x=>x.id===b.dataset.del); if(!it)return;
      if(!confirm(`Dar baixa em "${it.descricao}" (validade ${fmtData(it.validade)})? O lote será removido.`))return;
      const {error}=await supabaseClient.from(T).delete().eq("id",it.id);
      if(error){console.error(error);msg($("gMsg"),"Não foi possível remover.","err");return;}
      itens=itens.filter(x=>x.id!==it.id);renderGestao();
    }));
  }

  /* limites salvos neste navegador */
  const CHAVE="river_gp_limites_"+CLIENTE;
  try{const s=JSON.parse(localStorage.getItem(CHAVE)||"{}");if(s.crit)$("limCrit").value=s.crit;if(s.aten)$("limAten").value=s.aten;}catch(e){}
  ["limCrit","limAten"].forEach(id=>$(id).addEventListener("change",()=>{
    try{localStorage.setItem(CHAVE,JSON.stringify({crit:$("limCrit").value,aten:$("limAten").value}));}catch(e){}
    renderGestao();
  }));
  $("busca").addEventListener("input",renderGestao);
  $("filtro").addEventListener("change",()=>{filtroKpi=$("filtro").value;renderGestao();});
  $("btnReload").onclick=async()=>{await carregar();renderGestao();};

  $("btnExport").onclick=()=>{
    const linhas=[["codigo","descricao","quantidade","validade","situacao","prazo"]];
    itens.map(i=>({...i,dias:diasAte(i.validade)})).sort((a,b)=>a.dias-b.dias).forEach(i=>
      linhas.push([i.codigo,i.descricao,String(Number(i.quantidade)).replace(".",","),fmtData(i.validade),ROTULO[situacao(i.dias)][0],textoPrazo(i.dias)]));
    const csv="\ufeff"+linhas.map(l=>l.map(c=>`"${String(c).replace(/"/g,'""')}"`).join(";")).join("\r\n");
    const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    a.download="validade-produtos.csv";document.body.appendChild(a);a.click();a.remove();
  };

  /* ---------- Catálogo de produtos da Central (clientes com outro sistema) ---------- */
  const TCAT="central_produtos";
  let cat=[],catCarregado=false,catEditando=null;
  const UNID_OK=["UN","KG","L","ML","PCT","CX","FD","PAR","DZ"];
  function lerPreco(t){
    t=String(t==null?"":t).replace(/[R$\s]/g,"");
    if(!t)return null;
    if(t.includes(","))t=t.replace(/\./g,"").replace(",",".");
    const n=Number(t);
    return Number.isFinite(n)&&n>=0?Math.round(n*100)/100:NaN;
  }
  const unidadeValida=u=>{u=String(u||"").trim().toUpperCase();return UNID_OK.includes(u)?u:(u?u.slice(0,6):"UN");};
  const moeda=n=>n==null?"—":RiverProdutos.moeda(n);

  async function carregarCat(){
    const todos=[];
    for(let de=0;de<50000;de+=1000){
      const {data,error}=await supabaseClient.from(TCAT).select("*").eq("cliente_id",CLIENTE).order("descricao",{ascending:true}).range(de,de+999);
      if(error){console.error(error);msg($("catMsg"),"Não foi possível carregar o catálogo. Verifique se a migração V26.1 foi executada.","err");break;}
      todos.push(...(data||[]));
      if(!data||data.length<1000)break;
    }
    cat=todos;catCarregado=true;
  }
  async function abrirCatalogo(){
    if(!catCarregado)await carregarCat();
    $("catNota").textContent=fonteAtual==="ERP"
      ?"Seu cadastro principal vem do River Tech ERP. Use este catálogo apenas para itens que não existem no ERP."
      :"Estes produtos alimentam a leitura por código de barras na Gestão de Produtos e no Cartazeamento. Cadastre um a um ou importe uma planilha.";
    renderCat();
  }
  function renderCat(){
    const q=$("catBusca").value.trim().toLowerCase();
    const lista=cat.filter(p=>!q||[p.codigo,p.codigo_barras,p.descricao].some(v=>String(v||"").toLowerCase().includes(q)));
    $("catCount").textContent=cat.length;
    $("catLista").innerHTML=lista.length?lista.slice(0,300).map(p=>`
      <tr>
        <td>${esc(p.codigo_barras||"—")}</td><td>${esc(p.codigo||"—")}</td><td>${esc(p.descricao)}</td><td>${esc(p.unidade)}</td>
        <td>${moeda(p.preco)}</td>
        <td>${p.preco_promocional!=null?`${moeda(p.preco_promocional)}${p.promocao_fim?` <small>até ${fmtData(p.promocao_fim)}</small>`:""}`:"—"}</td>
        <td><button type="button" class="rt-mini" data-cedit="${p.id}">Editar</button> <button type="button" class="rt-mini danger" data-cdel="${p.id}">Excluir</button></td>
      </tr>`).join("")+(lista.length>300?`<tr><td colspan="7" class="rt-empty">Mostrando 300 de ${lista.length}. Use a busca para refinar.</td></tr>`:"")
      :`<tr><td colspan="7" class="rt-empty">${cat.length?"Nenhum produto encontrado.":"Nenhum produto no catálogo ainda."}</td></tr>`;
    $("catLista").querySelectorAll("[data-cedit]").forEach(b=>b.onclick=()=>editarCat(b.dataset.cedit));
    $("catLista").querySelectorAll("[data-cdel]").forEach(b=>b.onclick=()=>excluirCat(b.dataset.cdel));
  }
  function limparFormCat(){
    catEditando=null;$("formCat").reset();$("btnCat").textContent="Salvar produto";$("btnCatCancelar").hidden=true;
  }
  function editarCat(id){
    const p=cat.find(x=>x.id===id);if(!p)return;
    catEditando=id;
    $("catBarras").value=p.codigo_barras||"";$("catCodigo").value=p.codigo||"";$("catDescricao").value=p.descricao;
    $("catUnidade").value=unidadeValida(p.unidade);$("catPreco").value=p.preco!=null?String(p.preco).replace(".",","):"";
    $("catPromo").value=p.preco_promocional!=null?String(p.preco_promocional).replace(".",","):"";
    $("catPromoFim").value=p.promocao_fim?String(p.promocao_fim).slice(0,10):"";
    $("btnCat").textContent="Salvar alterações";$("btnCatCancelar").hidden=false;
    window.scrollTo({top:0,behavior:"smooth"});$("catDescricao").focus();
  }
  async function excluirCat(id){
    const p=cat.find(x=>x.id===id);if(!p)return;
    if(!confirm(`Excluir "${p.descricao}" do catálogo?`))return;
    const {error}=await supabaseClient.from(TCAT).delete().eq("id",id);
    if(error){console.error(error);msg($("catMsg"),"Não foi possível excluir.","err");return;}
    cat=cat.filter(x=>x.id!==id);renderCat();msg($("catMsg"),"Produto excluído.","ok");
  }
  $("btnCatCancelar").onclick=limparFormCat;
  $("catBusca").addEventListener("input",renderCat);

  $("formCat").addEventListener("submit",async e=>{
    e.preventDefault();
    const barras=$("catBarras").value.trim(),codigo=$("catCodigo").value.trim(),descricao=$("catDescricao").value.trim();
    const preco=lerPreco($("catPreco").value),promo=lerPreco($("catPromo").value),fim=$("catPromoFim").value||null;
    if(!descricao){msg($("catMsg"),"Informe a descrição.","err");return;}
    if(!barras&&!codigo){msg($("catMsg"),"Informe o código de barras ou o código interno.","err");return;}
    for(const c of [barras,codigo])if(c&&!/^[0-9A-Za-z._-]{1,30}$/.test(c)){msg($("catMsg"),"Código: use só letras, números, ponto, traço ou sublinhado.","err");return;}
    if(Number.isNaN(preco)||Number.isNaN(promo)){msg($("catMsg"),"Preço inválido.","err");return;}
    if(promo!=null&&preco!=null&&promo>=preco){msg($("catMsg"),"O preço promocional precisa ser menor que o preço normal.","err");return;}
    const dados={codigo:codigo||null,codigo_barras:barras||null,descricao,unidade:unidadeValida($("catUnidade").value),preco,preco_promocional:promo,promocao_fim:promo!=null?fim:null};
    $("btnCat").disabled=true;
    try{
      if(catEditando){
        const {error}=await supabaseClient.from(TCAT).update(dados).eq("id",catEditando);
        if(error)throw error;
        Object.assign(cat.find(x=>x.id===catEditando),dados);
        msg($("catMsg"),"Produto atualizado.","ok");
      }else{
        const {data,error}=await supabaseClient.from(TCAT).insert({cliente_id:CLIENTE,origem:"MANUAL",...dados}).select("*").single();
        if(error)throw error;
        cat.push(data);msg($("catMsg"),"Produto cadastrado no catálogo.","ok");
      }
      cat.sort((a,b)=>String(a.descricao).localeCompare(b.descricao));
      limparFormCat();renderCat();
    }catch(err){
      console.error(err);
      msg($("catMsg"),/duplicate|unique|23505/i.test(err.message||"")?"Já existe um produto com este código de barras ou código interno.":"Não foi possível salvar. Verifique a migração V26.1.","err");
    }finally{$("btnCat").disabled=false;}
  });

  $("btnCatModelo").onclick=()=>{
    const csv="\ufeffcodigo_barras;codigo;descricao;unidade;preco;preco_promocional;promocao_fim\r\n7891000100103;1;ARROZ TIPO 1 5KG;UN;25,90;22,90;31/12/2026\r\n2000000000039;3;BATATA INGLESA;KG;6,00;;\r\n";
    const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    a.download="modelo-catalogo-produtos.csv";document.body.appendChild(a);a.click();a.remove();
  };

  $("btnCatCsv").onclick=async()=>{
    const f=$("catCsv").files?.[0];
    if(!f){msg($("catCsvMsg"),"Escolha um arquivo CSV.","err");return;}
    const linhas=(await f.text()).replace(/^\ufeff/,"").split(/\r?\n/).filter(l=>l.trim());
    if(!linhas.length){msg($("catCsvMsg"),"Arquivo vazio.","err");return;}
    const sep=linhas[0].includes(";")?";":",";
    const partir=l=>l.split(sep).map(x=>x.trim().replace(/^"|"$/g,""));
    const cab=partir(linhas[0]).map(x=>x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z_]/g,""));
    const temCab=cab.includes("descricao");
    const ordem=temCab?cab:["codigo_barras","codigo","descricao","unidade","preco","preco_promocional","promocao_fim"];
    const col=n=>ordem.indexOf(n);
    if(col("descricao")<0){msg($("catCsvMsg"),"A planilha precisa ter a coluna “descricao”.","err");return;}
    const novos=new Map(),erros=[];
    linhas.slice(temCab?1:0).forEach((l,i)=>{
      const c=partir(l),n=i+(temCab?2:1),g=k=>col(k)>=0?(c[col(k)]||"").trim():"";
      const barras=g("codigo_barras"),codigo=g("codigo"),descricao=g("descricao");
      const preco=lerPreco(g("preco")),promo=lerPreco(g("preco_promocional")),fim=g("promocao_fim")?lerData(g("promocao_fim")):null;
      if(!descricao||(!barras&&!codigo)||Number.isNaN(preco)||Number.isNaN(promo)||(g("promocao_fim")&&!fim)||[barras,codigo].some(x=>x&&!/^[0-9A-Za-z._-]{1,30}$/.test(x))){erros.push(n);return;}
      novos.set(barras?"b:"+barras:"c:"+codigo,{codigo:codigo||null,codigo_barras:barras||null,descricao:descricao.slice(0,120),unidade:unidadeValida(g("unidade")),preco,preco_promocional:(promo!=null&&preco!=null&&promo>=preco)?null:promo,promocao_fim:fim});
    });
    if(!novos.size){msg($("catCsvMsg"),"Nenhuma linha válida encontrada.","err");return;}
    if(!catCarregado)await carregarCat();
    const porBarras=new Map(cat.filter(p=>p.codigo_barras).map(p=>[p.codigo_barras,p]));
    const porCodigo=new Map(cat.filter(p=>p.codigo).map(p=>[p.codigo,p]));
    const atualizar=[],inserir=[];
    novos.forEach(n=>{
      const ex=(n.codigo_barras&&porBarras.get(n.codigo_barras))||(n.codigo&&porCodigo.get(n.codigo));
      if(ex)atualizar.push({id:ex.id,cliente_id:CLIENTE,origem:"CSV",...n});else inserir.push({cliente_id:CLIENTE,origem:"CSV",...n});
    });
    $("btnCatCsv").disabled=true;
    try{
      for(let i=0;i<atualizar.length;i+=500){const {error}=await supabaseClient.from(TCAT).upsert(atualizar.slice(i,i+500),{onConflict:"id"});if(error)throw error;}
      for(let i=0;i<inserir.length;i+=500){const {error}=await supabaseClient.from(TCAT).insert(inserir.slice(i,i+500));if(error)throw error;}
      await carregarCat();renderCat();
      msg($("catCsvMsg"),`${inserir.length} produto(s) novo(s) e ${atualizar.length} atualizado(s).`+(erros.length?` Linhas com problema (nº da linha): ${erros.slice(0,8).join(", ")}${erros.length>8?"…":""}.`:""),erros.length?"":"ok");
      $("catCsv").value="";
    }catch(err){
      console.error(err);
      msg($("catCsvMsg"),/duplicate|unique|23505/i.test(err.message||"")?"A planilha tem códigos que conflitam entre si ou com produtos já cadastrados. Revise os códigos repetidos.":"Não foi possível importar. Verifique a migração V26.1.","err");
    }finally{$("btnCatCsv").disabled=false;}
  };

  await carregar();
  atualizarContagem();
  renderSessao();
  $("codigo").focus();
})();
