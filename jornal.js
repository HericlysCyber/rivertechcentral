(async()=>{
  const ctx=await protegerModulo("jornal","Jornal de Ofertas");
  if(!ctx)return;

  const $=id=>document.getElementById(id);
  const rows=$("rows");
  const TABELA="jornal_encartes";

  // itens por folha -> colunas e linhas da grade
  const COLUNAS={6:3,9:3,12:4,16:4};
  const LINHAS={6:2,9:3,12:3,16:4};
  const AVISO_PADRAO="Ofertas válidas até durarem os estoques e/ou o período de vigência";

  let produtos=[];
  let itensFolha=12;
  let cabecalhoSrc="";
  let rodapeSrc="";
  let periodoLegado="";
  let ctxClienteId=ctx.access.cliente_id;
  let encarteId=null;
  const mesesAbertos=new Set();

  $("out").onclick=sairModulo;

  /* ---------- utilidades ---------- */
  function esc(v=""){
    return String(v).replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':'&quot;'}[c]));
  }
  function fileData(file,cb){
    if(!file){cb("");return;}
    const r=new FileReader();
    r.onload=()=>cb(r.result||"");
    r.readAsDataURL(file);
  }
  function fmtData(iso){
    if(!iso)return "";
    const [y,m,d]=String(iso).slice(0,10).split("-");
    return `${d}/${m}/${y}`;
  }
  function periodoDe(i,f,legado=""){
    if(i&&f)return `De ${fmtData(i)} até ${fmtData(f)}`;
    if(i)return `A partir de ${fmtData(i)}`;
    if(f)return `Até ${fmtData(f)}`;
    return legado;
  }
  function periodoTexto(){ return periodoDe($("inicio").value,$("fim").value,periodoLegado); }
  function msg(t){ $("saveJornalMsg").textContent=t; }
  function normalizar(p){
    return {nome:p.nome||"",de:p.de||"",preco:p.preco||"",un:p.un==="KG"?"KG":"UN",img:p.img||""};
  }
  function exemplo(){
    return [
      {nome:"Arroz 5 kg",de:"29,90",preco:"24,90",un:"UN",img:""},
      {nome:"Feijão 1 kg",de:"9,49",preco:"7,99",un:"UN",img:""}
    ];
  }

  /* ---------- estado do editor ---------- */
  function aplicar(s){
    encarteId=s?.id||null;
    $("titulo").value=s?.titulo||"OFERTAS DA SEMANA";
    $("destaque").value=s?.destaque||"#1769e0";
    $("aviso").value=(s?.aviso??"")||AVISO_PADRAO;
    $("inicio").value=s?.periodo_inicio||"";
    $("fim").value=s?.periodo_fim||"";
    periodoLegado=(s&&!s.periodo_inicio&&!s.periodo_fim)?(s.periodo||""):"";
    itensFolha=[6,9,12,16].includes(Number(s?.itens_folha))?Number(s.itens_folha):12;
    cabecalhoSrc=s?.cabecalho||"";
    rodapeSrc=s?.rodape||"";
    $("cabecalho").value="";
    $("rodape").value="";
    produtos=Array.isArray(s?.produtos)?s.produtos.map(normalizar):(s?[]:exemplo());
    renderEditor();
    atualizarPreview();
  }

  async function carregarUltimo(){
    const {data,error}=await supabaseClient.from(TABELA).select("*").eq("cliente_id",ctxClienteId).order("updated_at",{ascending:false}).limit(1);
    if(error){ console.warn("Jornal: não foi possível carregar o encarte salvo.",error); aplicar(null); return; }
    aplicar(data?.[0]||null);
  }

  /* ---------- salvar ---------- */
  function gravar(payload){
    return encarteId
      ? supabaseClient.from(TABELA).update(payload).eq("id",encarteId).select("id").single()
      : supabaseClient.from(TABELA).insert(payload).select("id").single();
  }

  async function salvar(){
    const base={
      cliente_id:ctxClienteId,
      titulo:$("titulo").value.trim()||"OFERTAS DA SEMANA",
      periodo:periodoTexto(),
      destaque:$("destaque").value,
      colunas:COLUNAS[itensFolha],
      cabecalho:cabecalhoSrc,
      produtos
    };
    const extra={
      aviso:$("aviso").value.trim(),
      periodo_inicio:$("inicio").value||null,
      periodo_fim:$("fim").value||null,
      itens_folha:itensFolha,
      rodape:rodapeSrc
    };
    let q=await gravar({...base,...extra});
    if(q.error){
      console.warn("Jornal: salvando sem os campos novos.",q.error);
      const q2=await gravar(base);
      if(!q2.error){
        encarteId=q2.data.id;
        msg("Encarte salvo, mas faltam colunas no Supabase. Rode o arquivo MIGRACAO_V20_JORNAL.sql para salvar também validade, itens por folha e banner.");
        return true;
      }
      q=q2;
    }
    if(q.error){ console.error(q.error); alert("Não foi possível salvar o encarte. Verifique a migração do Jornal no Supabase."); return false; }
    encarteId=q.data.id;
    msg("Encarte salvo com sucesso.");
    return true;
  }

  /* ---------- limite por folha ---------- */
  function atualizarLimite(){
    document.querySelectorAll("#itensSeg button").forEach(b=>b.classList.toggle("on",Number(b.dataset.n)===itensFolha));
    const n=produtos.length;
    const total=Math.max(1,Math.ceil(n/itensFolha));
    const naUltima=n-(total-1)*itensFolha;
    const cheia=n>0&&naUltima===itensFolha;
    const bar=$("limiteBar");
    bar.className="limite-bar"+(cheia?" cheio":"");
    bar.innerHTML=
      `<span>Limite por folha: <b>${itensFolha}</b></span>`+
      `<span>${n} ${n===1?"item":"itens"} · folha ${total}: <b>${naUltima}/${itensFolha}</b>${cheia?` · o próximo item cria a folha ${total+1}`:""}</span>`;
  }

  /* ---------- preview ---------- */
  function cardHTML(p){
    const [inteiro,cent=""]=String(p.preco||"0,00").split(",");
    const cents=cent.padEnd(2,"0").slice(0,2);
    return `
      <article class="enc-card">
        <div class="enc-img">${p.img?`<img src="${p.img}" alt="${esc(p.nome)}">`:`<div class="product-placeholder">SEM IMAGEM</div>`}</div>
        <b class="enc-nome">${esc(p.nome||"Produto")}</b>
        <div class="enc-de">${p.de?`R$ ${esc(p.de)}`:""}</div>
        <div class="enc-preco">
          <span class="enc-rs">R$</span>
          <span class="enc-int">${esc(inteiro||"0")}</span>
          <span class="enc-cent"><span>,${esc(cents)}</span><span class="enc-un">${esc(p.un||"UN")}</span></span>
        </div>
      </article>`;
  }

  function atualizarPreview(){
    const enc=$("encarte");
    enc.style.setProperty("--enc-theme",$("destaque").value);
    enc.className="encarte itens-"+itensFolha;

    const titulo=$("titulo").value||"OFERTAS DA SEMANA";
    const aviso=$("aviso").value||"";
    const periodo=periodoTexto();
    const cols=COLUNAS[itensFolha], linhas=LINHAS[itensFolha];
    const total=Math.max(1,Math.ceil(produtos.length/itensFolha));

    let html="";
    for(let f=0;f<total;f++){
      const lista=produtos.slice(f*itensFolha,(f+1)*itensFolha);
      const primeira=f===0, ultima=f===total-1;
      html+=`
      <section class="enc-sheet">
        <div class="enc-folha-tag">Folha ${f+1} de ${total}</div>
        <div class="enc-folha">
          ${primeira?`
          <div class="enc-header${cabecalhoSrc?"":" sem-img"}">
            ${cabecalhoSrc?`<img src="${cabecalhoSrc}" alt="">`:""}
            <h1 class="enc-title">${esc(titulo)}</h1>
          </div>
          <div class="enc-validade"><span>${esc(aviso)}</span><span>${esc(periodo)}</span></div>`:""}
          <div class="enc-grid" style="--encarte-columns:${cols};--encarte-rows:${linhas}">${lista.map(cardHTML).join("")}</div>
          ${ultima&&rodapeSrc?`<div class="enc-banner"><img src="${rodapeSrc}" alt=""></div>`:""}
          ${ultima?`<div class="enc-footer">Criado com River Tech • Jornal de Ofertas</div>`:""}
        </div>
      </section>`;
    }
    enc.innerHTML=html;
    atualizarLimite();
  }

  /* ---------- editor de produtos ---------- */
  function renderEditor(){
    rows.innerHTML=produtos.map((p,i)=>`
      ${i%itensFolha===0?`<div class="folha-sep">Folha ${i/itensFolha+1}</div>`:""}
      <div class="product-row product-editor-row">
        <div class="product-thumb">
          ${p.img?`<img src="${p.img}" alt="">`:`<span>IMG</span>`}
          <label class="image-btn">Trocar imagem
            <input type="file" accept="image/*" data-image="${i}">
          </label>
        </div>
        <div class="product-fields">
          <input value="${esc(p.nome)}" data-i="${i}" data-k="nome" placeholder="Nome do produto">
          <span class="mini-label">Preço "de" (riscado)</span>
          <input value="${esc(p.de)}" data-i="${i}" data-k="de" placeholder='Preço "de" (ex.: 3,99)' inputmode="decimal">
        </div>
        <div class="price-field">
          <span>Preço</span>
          <input value="${esc(p.preco)}" data-i="${i}" data-k="preco" placeholder="0,00" inputmode="decimal">
          <select data-i="${i}" data-k="un">
            <option ${p.un!=="KG"?"selected":""}>UN</option>
            <option ${p.un==="KG"?"selected":""}>KG</option>
          </select>
        </div>
        <button type="button" class="danger-btn remove-product" data-del="${i}" title="Remover produto">×</button>
      </div>`).join("");

    rows.querySelectorAll("[data-i]").forEach(el=>{
      el.addEventListener("input",()=>{
        const k=el.dataset.k;
        if(k==="preco"||k==="de") el.value=el.value.replace(/\./g,",").replace(/[^\d,]/g,"");
        produtos[Number(el.dataset.i)][k]=el.value;
        atualizarPreview();
      });
    });

    rows.querySelectorAll("input[data-image]").forEach(el=>{
      el.addEventListener("change",e=>{
        const i=Number(el.dataset.image);
        const file=e.target.files?.[0];
        if(!file)return;
        if(!file.type.startsWith("image/"))return;
        if(file.size>5*1024*1024){alert("Escolha uma imagem de até 5 MB.");el.value="";return;}
        fileData(file,data=>{
          produtos[i].img=data;
          renderEditor();
          atualizarPreview();
        });
      });
    });

    rows.querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",()=>{
      produtos.splice(Number(b.dataset.del),1);
      renderEditor();
      atualizarPreview();
    }));
  }

  /* ---------- lista de jornais (por mês) ---------- */
  function nomeMes(chave){
    const d=new Date(chave+"-01T12:00:00");
    const t=d.toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
    return t.charAt(0).toUpperCase()+t.slice(1);
  }

  async function listar(){
    const box=$("listaJornais");
    box.innerHTML='<div class="lista-vazia">Carregando…</div>';
    let q=await supabaseClient.from(TABELA).select("id,titulo,periodo,periodo_inicio,periodo_fim,itens_folha,created_at,updated_at").eq("cliente_id",ctxClienteId).order("updated_at",{ascending:false});
    if(q.error) q=await supabaseClient.from(TABELA).select("id,titulo,periodo,created_at,updated_at").eq("cliente_id",ctxClienteId).order("updated_at",{ascending:false});
    if(q.error){ console.error(q.error); box.innerHTML='<div class="lista-vazia">Não foi possível carregar seus jornais.</div>'; return; }
    const lista=q.data||[];
    if(!lista.length){ box.innerHTML='<div class="lista-vazia">Você ainda não salvou nenhum jornal. Clique em "+ Novo jornal" para começar.</div>'; return; }

    const grupos={};
    lista.forEach(j=>{
      const chave=String(j.periodo_inicio||j.created_at||"").slice(0,7)||"0000-00";
      (grupos[chave]=grupos[chave]||[]).push(j);
    });
    const chaves=Object.keys(grupos).sort().reverse();
    if(!mesesAbertos.size) mesesAbertos.add(chaves[0]);

    box.innerHTML=chaves.map(ch=>{
      const itens=grupos[ch];
      const aberto=mesesAbertos.has(ch);
      return `
      <section class="mes-grupo${aberto?" aberto":""}">
        <button type="button" class="mes-head" data-mes="${ch}">
          <span class="chev">▸</span>
          <span class="mes-nome">${esc(nomeMes(ch))}</span>
          <span class="mes-qtd">${itens.length} ${itens.length===1?"jornal":"jornais"}</span>
        </button>
        <div class="mes-lista" ${aberto?"":"hidden"}>
          ${itens.map(j=>{
            const per=periodoDe(j.periodo_inicio,j.periodo_fim,j.periodo||"");
            return `
            <div class="jor-item">
              <div class="jor-info">
                <b>${esc(j.titulo||"Jornal")}${j.id===encarteId?'<span class="jor-badge">Em edição</span>':""}</b>
                <span>${esc(per)}</span>
                ${j.itens_folha?`<small>${j.itens_folha} itens por folha</small>`:""}
              </div>
              <div class="jor-actions">
                <button type="button" class="abrir" data-act="abrir" data-id="${j.id}">Abrir</button>
                <button type="button" data-act="dup" data-id="${j.id}">Duplicar</button>
                <button type="button" class="excluir" data-act="del" data-id="${j.id}">Excluir</button>
              </div>
            </div>`;
          }).join("")}
        </div>
      </section>`;
    }).join("");
  }

  async function abrir(id){
    const {data,error}=await supabaseClient.from(TABELA).select("*").eq("id",id).single();
    if(error||!data){ alert("Não foi possível abrir este jornal."); return; }
    aplicar(data);
    msg("Jornal aberto para edição.");
    await mostrar("criar");
  }

  async function duplicar(id){
    const {data,error}=await supabaseClient.from(TABELA).select("*").eq("id",id).single();
    if(error||!data){ alert("Não foi possível duplicar este jornal."); return; }
    const {id:_id,created_at,updated_at,...copia}=data;
    copia.cliente_id=ctxClienteId;
    copia.titulo=(data.titulo||"Jornal")+" (cópia)";
    const r=await supabaseClient.from(TABELA).insert(copia).select("id").single();
    if(r.error){ console.error(r.error); alert("Não foi possível duplicar este jornal."); return; }
    await listar();
  }

  async function excluir(id){
    if(!confirm("Excluir este jornal? Essa ação não pode ser desfeita."))return;
    const r=await supabaseClient.from(TABELA).delete().eq("id",id);
    if(r.error){ console.error(r.error); alert("Não foi possível excluir este jornal."); return; }
    if(id===encarteId) aplicar(null);
    await listar();
  }

  $("listaJornais").addEventListener("click",async e=>{
    const mes=e.target.closest("[data-mes]");
    if(mes){
      const ch=mes.dataset.mes;
      mesesAbertos.has(ch)?mesesAbertos.delete(ch):mesesAbertos.add(ch);
      const g=mes.closest(".mes-grupo");
      g.classList.toggle("aberto",mesesAbertos.has(ch));
      g.querySelector(".mes-lista").hidden=!mesesAbertos.has(ch);
      return;
    }
    const b=e.target.closest("[data-act]");
    if(!b)return;
    const id=b.dataset.id;
    if(b.dataset.act==="abrir")await abrir(id);
    if(b.dataset.act==="dup")await duplicar(id);
    if(b.dataset.act==="del")await excluir(id);
  });

  /* ---------- abas ---------- */
  async function mostrar(view){
    $("viewCriar").hidden=view!=="criar";
    $("viewLista").hidden=view!=="lista";
    document.querySelectorAll(".jtabs button").forEach(b=>b.classList.toggle("on",b.dataset.view===view));
    if(view==="lista") await listar();
  }
  document.querySelectorAll(".jtabs button").forEach(b=>b.onclick=()=>mostrar(b.dataset.view));

  function novoJornal(){
    aplicar(null);
    msg("Novo jornal em branco. Preencha e clique em Salvar encarte.");
    mostrar("criar");
  }
  $("novoJornal").onclick=novoJornal;
  $("novoJornal2").onclick=novoJornal;

  /* ---------- eventos do editor ---------- */
  $("add").onclick=()=>{
    produtos.push({nome:"Novo produto",de:"",preco:"0,00",un:"UN",img:""});
    renderEditor();
    atualizarPreview();
    const last=rows.querySelector(".product-editor-row:last-child");
    last?.scrollIntoView({behavior:"smooth",block:"nearest"});
  };

  ["titulo","aviso","inicio","fim","destaque"].forEach(id=>$(id).addEventListener("input",atualizarPreview));

  document.querySelectorAll("#itensSeg button").forEach(b=>b.onclick=()=>{
    itensFolha=Number(b.dataset.n);
    renderEditor();
    atualizarPreview();
  });

  $("cabecalho").onchange=e=>{
    const file=e.target.files?.[0];
    if(!file)return;
    if(!file.type.startsWith("image/")){alert("Escolha uma imagem válida.");e.target.value="";return;}
    if(file.size>8*1024*1024){alert("A imagem do cabeçalho deve ter até 8 MB.");e.target.value="";return;}
    fileData(file,d=>{cabecalhoSrc=d;atualizarPreview();});
  };

  $("rodape").onchange=e=>{
    const file=e.target.files?.[0];
    if(!file)return;
    if(!file.type.startsWith("image/")){alert("Escolha uma imagem válida.");e.target.value="";return;}
    if(file.size>8*1024*1024){alert("O banner do rodapé deve ter até 8 MB.");e.target.value="";return;}
    fileData(file,d=>{rodapeSrc=d;atualizarPreview();});
  };

  $("saveJornal").onclick=salvar;

  $("print").onclick=async()=>{
    if(!produtos.length){
      alert("Adicione pelo menos um produto antes de imprimir ou salvar em PDF.");
      return;
    }
    await salvar();
    window.print();
  };

  /* ---------- início ---------- */
  await carregarUltimo();
})();
