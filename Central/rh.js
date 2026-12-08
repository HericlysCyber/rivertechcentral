(async()=>{
  const ctx=await protegerModulo("controle-rh","Controle RH");
  if(!ctx)return;
  const $=id=>document.getElementById(id);
  const CLIENTE=ctx.access.cliente_id;
  const EMPRESA=ctx.access.nome||"Empresa";
  const TC="rh_colaboradores", TR="rh_registros";
  const MAX_TURNO=16*60; // minutos: acima disso o par entrada/saída é considerado incompleto
  $("out").onclick=sairModulo;

  /* ---------- PIN de acesso (conferido no servidor) ---------- */
  const IDLE_MIN=Number(window.RIVER_CONFIG&&window.RIVER_CONFIG.rhIdleMin)||15;
  const soNumeros=el=>el.addEventListener("input",()=>{el.value=el.value.replace(/\D/g,"").slice(0,8);});
  ["pinEntrar","pinNovo","pinConf","pinAtual","pinNovo2","pinConf2"].forEach(id=>soNumeros($(id)));

  function exigirPin(){
    return new Promise(async liberar=>{
      const form=$("pinForm"),msg=$("pinMsg"),btn=$("pinBtn");
      const erro=t=>{msg.className="rt-msg err";msg.textContent=t;};
      let st;
      try{
        const {data,error}=await supabaseClient.rpc("rh_pin_status");
        if(error)throw error;
        st=(Array.isArray(data)?data[0]:data)||{definido:false};
      }catch(e){
        console.error(e);
        $("pinTitulo").textContent="Não foi possível verificar o PIN";
        $("pinTexto").textContent="Verifique a conexão e se a migração V22 foi executada no Supabase.";
        return; // sem resposta do servidor, o acesso continua bloqueado
      }
      const criar=!st.definido;
      $("pinTitulo").textContent=criar?"Crie o PIN do Controle RH":"Área protegida";
      $("pinTexto").textContent=criar?"Defina um PIN de 4 a 8 números. Ele será pedido sempre que alguém abrir o Controle RH.":"Digite o PIN para acessar o Controle RH.";
      $("pinEntrarBox").hidden=criar;$("pinCriarBox").hidden=!criar;
      btn.hidden=false;btn.textContent=criar?"Criar PIN e entrar":"Entrar";
      (criar?$("pinNovo"):$("pinEntrar")).focus();
      let ate=st.bloqueado_ate?new Date(st.bloqueado_ate):null;
      const hhmm=d=>`${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
      if(ate&&ate>new Date())erro(`Acesso bloqueado até ${hhmm(ate)} por excesso de tentativas.`);

      function entrar(){
        $("pinGate").hidden=true;$("app").hidden=false;
        let ultimo=Date.now();
        ["click","keydown","mousemove","touchstart"].forEach(ev=>document.addEventListener(ev,()=>{ultimo=Date.now();},{passive:true}));
        setInterval(()=>{if(Date.now()-ultimo>IDLE_MIN*60000)location.reload();},5000);
        liberar();
      }

      form.onsubmit=async e=>{
        e.preventDefault();
        btn.disabled=true;
        try{
          if(criar){
            const a=$("pinNovo").value,b=$("pinConf").value;
            if(!/^\d{4,8}$/.test(a)){erro("O PIN deve ter de 4 a 8 números.");return;}
            if(a!==b){erro("Os dois PINs não são iguais.");return;}
            const {data,error}=await supabaseClient.rpc("rh_definir_pin",{p_novo:a});
            const r=Array.isArray(data)?data[0]:data;
            if(error||!r?.ok){erro(r?.mensagem||"Não foi possível criar o PIN.");return;}
            entrar();
          }else{
            const p=$("pinEntrar").value;
            if(!p){erro("Digite o PIN.");return;}
            const {data,error}=await supabaseClient.rpc("rh_validar_pin",{p_pin:p});
            const r=Array.isArray(data)?data[0]:data;
            if(error||!r){erro("Não foi possível validar agora. Tente novamente.");return;}
            if(r.ok){entrar();return;}
            $("pinEntrar").value="";$("pinEntrar").focus();
            erro(r.mensagem+(r.restantes>0?` Restam ${r.restantes} tentativa(s).`:""));
          }
        }finally{btn.disabled=false;}
      };
    });
  }
  await exigirPin();

  /* endereço do terminal de ponto (pode ser outro endereço, definido em config.js) */
  const TERMINAL_URL=(window.RIVER_CONFIG&&window.RIVER_CONFIG.terminalPontoUrl)||new URL("rh-ponto.html",location.href).href;
  $("btnTerminal").href=TERMINAL_URL;
  $("termUrl").textContent=TERMINAL_URL;
  $("copyTerm").onclick=async()=>{try{await navigator.clipboard.writeText(TERMINAL_URL);$("copyTerm").textContent="Copiado!";setTimeout(()=>$("copyTerm").textContent="Copiar",1500);}catch(e){}};

  $("btnBloquear").onclick=()=>location.reload();
  $("formPin").addEventListener("submit",async e=>{
    e.preventDefault();
    const m=$("pinAltMsg"),atual=$("pinAtual").value,n=$("pinNovo2").value,c=$("pinConf2").value;
    const fail=t=>{m.className="rt-msg err";m.textContent=t;};
    if(!/^\d{4,8}$/.test(n))return fail("O novo PIN deve ter de 4 a 8 números.");
    if(n!==c)return fail("Os dois novos PINs não são iguais.");
    const {data,error}=await supabaseClient.rpc("rh_definir_pin",{p_novo:n,p_atual:atual});
    const r=Array.isArray(data)?data[0]:data;
    if(error||!r?.ok)return fail(r?.mensagem||"Não foi possível alterar o PIN.");
    m.className="rt-msg ok";m.textContent="PIN alterado.";
    $("formPin").reset();
  });

  let colabs=[];
  let regs=[];            // registros do período carregado (inclui cancelados)
  let editandoId=null;
  let cancelandoId=null;

  /* ---------- utilidades ---------- */
  const esc=(v="")=>String(v).replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));
  const p2=n=>String(n).padStart(2,"0");
  const diaKey=d=>`${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`;
  const hora=d=>`${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const dataBR=k=>{const [y,m,d]=k.split("-");return `${d}/${m}/${y}`;};
  const diaSemana=k=>{const [y,m,d]=k.split("-").map(Number);return ["dom","seg","ter","qua","qui","sex","sáb"][new Date(y,m-1,d).getDay()];};
  const fmtMin=m=>{m=Math.round(m);return `${Math.floor(m/60)}h${p2(m%60)}`;};
  const fmtSaldo=m=>{m=Math.round(m);if(m===0)return "0h00";return `${m>0?"+":"-"}${fmtMin(Math.abs(m))}`;};
  const jornadaTexto=min=>`${p2(Math.floor(min/60))}:${p2(min%60)}`;
  function msg(el,t,tipo){el.textContent=t||"";el.className="rt-msg"+(tipo?" "+tipo:"");}
  const nomeDe=id=>colabs.find(c=>c.id===id)?.nome||"—";

  /* ---------- carregar ---------- */
  async function carregarColabs(){
    const {data,error}=await supabaseClient.from(TC).select("*").eq("cliente_id",CLIENTE).order("nome");
    if(error){console.error(error);msg($("horasMsg"),"Não foi possível carregar os colaboradores. Verifique se a migração V21 foi executada.","err");return;}
    colabs=data||[];
    const sel=$("selCol").value;
    $("selCol").innerHTML='<option value="">Todos os colaboradores</option>'+colabs.map(c=>`<option value="${c.id}">${esc(c.nome)}${c.ativo?"":" (inativo)"}</option>`).join("");
    $("selCol").value=colabs.some(c=>c.id===sel)?sel:"";
    $("ajCol").innerHTML=colabs.filter(c=>c.ativo).map(c=>`<option value="${c.id}">${esc(c.nome)}</option>`).join("");
  }

  async function carregarRegistros(){
    const [y,m]=$("mes").value.split("-").map(Number);
    const ini=new Date(y,m-1,1);ini.setDate(ini.getDate()-1);
    const fim=new Date(y,m,1);fim.setDate(fim.getDate()+1);
    const todos=[];
    for(let de=0;de<50000;de+=1000){
      const {data,error}=await supabaseClient.from(TR).select("*").eq("cliente_id",CLIENTE)
        .gte("registrado_em",ini.toISOString()).lt("registrado_em",fim.toISOString())
        .order("registrado_em",{ascending:true}).range(de,de+999);
      if(error){console.error(error);msg($("horasMsg"),"Não foi possível carregar os registros de ponto.","err");break;}
      todos.push(...(data||[]));
      if(!data||data.length<1000)break;
    }
    regs=todos.map(r=>({...r,t:new Date(r.registrado_em)}));
  }

  /* ---------- cálculo de horas ---------- */
  // regsOrdenados: registros NÃO cancelados de um colaborador, em ordem cronológica
  function processar(regsOrdenados){
    const dias={};
    const dia=k=>dias[k]||(dias[k]={regs:[],trab:0,anom:new Set()});
    let aberto=null;
    for(const r of regsOrdenados){
      const k=diaKey(r.t);dia(k).regs.push(r);
      if(r.tipo==="entrada"){
        if(aberto)dia(diaKey(aberto.t)).anom.add("saida_faltando");
        aberto=r;
      }else{
        if(!aberto){dia(k).anom.add("entrada_faltando");continue;}
        const diff=(r.t-aberto.t)/60000;
        if(diff>MAX_TURNO){dia(diaKey(aberto.t)).anom.add("saida_faltando");dia(k).anom.add("entrada_faltando");aberto=null;continue;}
        dia(diaKey(aberto.t)).trab+=diff;aberto=null;
      }
    }
    if(aberto){
      const k=diaKey(aberto.t);
      dia(k).anom.add((new Date()-aberto.t)/60000<MAX_TURNO?"em_andamento":"saida_faltando");
    }
    return dias;
  }
  const temPendencia=d=>d.anom.has("saida_faltando")||d.anom.has("entrada_faltando");

  function resumoColab(c){
    const rs=regs.filter(r=>r.colaborador_id===c.id&&!r.cancelado).sort((a,b)=>a.t-b.t);
    const dias=processar(rs), mes=$("mes").value;
    let nDias=0,trab=0,completos=0,pend=0,andamento=0;
    for(const [k,d] of Object.entries(dias)){
      if(k.slice(0,7)!==mes)continue;
      nDias++;
      if(temPendencia(d))pend++;
      else if(d.anom.has("em_andamento"))andamento++;
      else{completos++;trab+=d.trab;}
    }
    const esp=completos*c.jornada_minutos;
    return {dias,nDias,trab,esp,saldo:trab-esp,pend,andamento};
  }

  /* ---------- aba Acompanhamento ---------- */
  function renderHoras(){
    const sel=$("selCol").value;
    if(!colabs.length){
      $("horasHead").innerHTML="";
      $("horasBody").innerHTML=`<tr><td class="rt-empty">Nenhum colaborador cadastrado. Use a aba Colaboradores.</td></tr>`;
      return;
    }
    if(!sel){
      $("horasHead").innerHTML="<tr><th>Colaborador</th><th>Dias</th><th>Trabalhado</th><th>Esperado</th><th>Saldo</th><th>Pendências</th><th></th></tr>";
      const linhas=colabs.map(c=>({c,r:resumoColab(c)})).filter(x=>x.c.ativo||x.r.nDias>0);
      $("horasBody").innerHTML=linhas.map(({c,r})=>`
        <tr>
          <td><b>${esc(c.nome)}</b>${c.ativo?"":' <span class="rt-badge b-info">inativo</span>'}<br><span class="rt-note" style="margin:0">${esc(c.cargo||"")}</span></td>
          <td>${r.nDias}</td><td>${fmtMin(r.trab)}</td><td>${fmtMin(r.esp)}</td>
          <td><b style="color:${r.saldo<0?"#c4161c":"#1b8a4b"}">${fmtSaldo(r.saldo)}</b></td>
          <td>${r.pend?`<span class="rt-badge b-err">${r.pend} dia(s)</span>`:(r.andamento?'<span class="rt-badge b-info">em andamento</span>':'<span class="rt-badge b-ok">nenhuma</span>')}</td>
          <td><button type="button" class="rt-mini" data-ver="${c.id}">Ver dias</button></td>
        </tr>`).join("");
      $("horasBody").querySelectorAll("[data-ver]").forEach(b=>b.onclick=()=>{$("selCol").value=b.dataset.ver;renderHoras();});
      return;
    }
    const c=colabs.find(x=>x.id===sel);
    const r=resumoColab(c), mes=$("mes").value;
    $("horasHead").innerHTML="<tr><th>Dia</th><th>Registros</th><th>Trabalhado</th><th>Esperado</th><th>Saldo</th><th>Situação</th><th></th></tr>";
    const chaves=Object.keys(r.dias).filter(k=>k.slice(0,7)===mes).sort();
    const resumo=`<tr><td colspan="7" style="background:#f6f9fc"><b>${esc(c.nome)}</b> · jornada ${jornadaTexto(c.jornada_minutos)} · trabalhado <b>${fmtMin(r.trab)}</b> · esperado <b>${fmtMin(r.esp)}</b> · saldo <b style="color:${r.saldo<0?"#c4161c":"#1b8a4b"}">${fmtSaldo(r.saldo)}</b> · pendências <b>${r.pend}</b></td></tr>`;
    $("horasBody").innerHTML=resumo+(chaves.length?chaves.map(k=>{
      const d=r.dias[k], pend=temPendencia(d), and=d.anom.has("em_andamento");
      const completo=!pend&&!and;
      const situ=pend?`<span class="rt-badge b-err">${d.anom.has("saida_faltando")?"Saída faltando":"Entrada faltando"}</span>`:(and?'<span class="rt-badge b-info">Em andamento</span>':'<span class="rt-badge b-ok">OK</span>');
      return `<tr>
        <td><b>${dataBR(k)}</b><br><span class="rt-note" style="margin:0">${diaSemana(k)}</span></td>
        <td>${d.regs.map(x=>`<div class="punch-line"><span class="t">${hora(x.t)}</span><span class="tag">${x.tipo==="entrada"?"Entrada":"Saída"}</span>${x.origem==="manual"?`<span class="tag man">Manual</span><span class="obs">${esc(x.observacao||"")}</span>`:""}<button type="button" class="rt-mini danger" data-cancel="${x.id}" title="Cancelar registro">✕</button></div>`).join("")}</td>
        <td>${completo?fmtMin(d.trab):"—"}</td>
        <td>${completo?fmtMin(c.jornada_minutos):"—"}</td>
        <td>${completo?`<b style="color:${d.trab-c.jornada_minutos<0?"#c4161c":"#1b8a4b"}">${fmtSaldo(d.trab-c.jornada_minutos)}</b>`:"—"}</td>
        <td>${situ}</td>
        <td><button type="button" class="rt-mini" data-aj="${k}">Ajustar</button></td>
      </tr>`;}).join(""):`<tr><td colspan="7" class="rt-empty">Sem registros neste mês.</td></tr>`);
    $("horasBody").querySelectorAll("[data-cancel]").forEach(b=>b.onclick=()=>abrirCancelar(b.dataset.cancel));
    $("horasBody").querySelectorAll("[data-aj]").forEach(b=>b.onclick=()=>irAjuste(c.id,b.dataset.aj));
  }

  async function renderPresentes(){
    const desde=new Date(Date.now()-18*3600*1000).toISOString();
    const {data,error}=await supabaseClient.from(TR).select("colaborador_id,tipo,registrado_em").eq("cliente_id",CLIENTE).eq("cancelado",false).gte("registrado_em",desde).order("registrado_em",{ascending:true});
    if(error){$("presentes").textContent="";return;}
    const ultimo={};
    (data||[]).forEach(r=>{ultimo[r.colaborador_id]=r;});
    const dentro=Object.values(ultimo).filter(r=>r.tipo==="entrada"&&(Date.now()-new Date(r.registrado_em))/60000<MAX_TURNO);
    $("presentes").innerHTML=dentro.length
      ?`<b>Na empresa agora (${dentro.length}):</b> `+dentro.map(r=>`<span class="rt-chip on">${esc(nomeDe(r.colaborador_id))} · desde ${hora(new Date(r.registrado_em))}</span>`).join(" ")
      :"Ninguém com entrada em aberto no momento.";
  }

  /* ---------- aba Ajustes ---------- */
  function irAjuste(colabId,dataKey){
    aba("ajustes");
    if(colabId)$("ajCol").value=colabId;
    if(dataKey)$("ajData").value=dataKey;
    $("ajHora").focus();
  }

  function renderAjustes(){
    const mes=$("mes").value, pend=[];
    colabs.forEach(c=>{
      const r=resumoColab(c);
      Object.entries(r.dias).forEach(([k,d])=>{if(k.slice(0,7)===mes&&temPendencia(d))pend.push({c,k,d});});
    });
    pend.sort((a,b)=>b.k.localeCompare(a.k));
    $("pendencias").className=pend.length?"":"rt-empty";
    $("pendencias").innerHTML=pend.length?`<div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Dia</th><th>Colaborador</th><th>Pendência</th><th></th></tr></thead><tbody>${pend.map(p=>`<tr><td>${dataBR(p.k)} <span class="rt-note" style="margin:0">${diaSemana(p.k)}</span></td><td>${esc(p.c.nome)}</td><td><span class="rt-badge b-err">${p.d.anom.has("saida_faltando")?"Saída faltando":"Entrada faltando"}</span></td><td><button type="button" class="rt-mini" data-a="${p.c.id}|${p.k}">Ajustar</button></td></tr>`).join("")}</tbody></table></div>`:"Nenhuma pendência neste mês. 👍";
    $("pendencias").querySelectorAll("[data-a]").forEach(b=>b.onclick=()=>{const [id,k]=b.dataset.a.split("|");irAjuste(id,k);});

    const hist=regs.filter(r=>(r.origem==="manual"||r.cancelado)&&diaKey(r.t).slice(0,7)===mes).sort((a,b)=>b.t-a.t);
    $("historico").className=hist.length?"":"rt-empty";
    $("historico").innerHTML=hist.length?`<div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Data e hora</th><th>Colaborador</th><th>Tipo</th><th>Origem</th><th>Observação / motivo</th><th>Situação</th></tr></thead><tbody>${hist.map(r=>`<tr><td>${dataBR(diaKey(r.t))} ${hora(r.t)}</td><td>${esc(nomeDe(r.colaborador_id))}</td><td>${r.tipo==="entrada"?"Entrada":"Saída"}</td><td>${r.origem==="manual"?"Manual":"Terminal"}</td><td>${esc(r.observacao||"")}${r.cancelado?`<br><span class="rt-note" style="margin:0">Cancelado: ${esc(r.cancelado_motivo||"")}</span>`:""}</td><td>${r.cancelado?'<span class="rt-badge b-err">Cancelado</span>':'<span class="rt-badge b-ok">Ativo</span>'}</td></tr>`).join("")}</tbody></table></div>`:"Nenhum ajuste ou cancelamento neste mês.";
  }

  $("formAjuste").addEventListener("submit",async e=>{
    e.preventDefault();
    const col=$("ajCol").value,d=$("ajData").value,h=$("ajHora").value,tipo=$("ajTipo").value,obs=$("ajObs").value.trim();
    if(!col||!d||!h){msg($("ajMsg"),"Preencha colaborador, data e hora.","err");return;}
    if(obs.length<5){msg($("ajMsg"),"Escreva uma observação explicando o ajuste.","err");return;}
    const quando=new Date(`${d}T${h}:00`);
    if(Number.isNaN(quando.getTime())||quando>new Date(Date.now()+60000)){msg($("ajMsg"),"Informe uma data e hora que já passaram.","err");return;}
    const {error}=await supabaseClient.from(TR).insert({cliente_id:CLIENTE,colaborador_id:col,registrado_em:quando.toISOString(),tipo,origem:"manual",observacao:obs});
    if(error){console.error(error);msg($("ajMsg"),"Não foi possível registrar o ajuste.","err");return;}
    msg($("ajMsg"),"Ajuste registrado.","ok");
    $("ajObs").value="";
    await recarregar();
  });

  function abrirCancelar(id){
    const r=regs.find(x=>x.id===id);if(!r)return;
    cancelandoId=id;
    $("cancelInfo").textContent=`${nomeDe(r.colaborador_id)} — ${r.tipo==="entrada"?"Entrada":"Saída"} em ${dataBR(diaKey(r.t))} às ${hora(r.t)}`;
    $("cancelMotivo").value="";msg($("cancelMsg"),"");
    $("dlgCancel").hidden=false;$("cancelMotivo").focus();
  }
  $("cancelNao").onclick=()=>{$("dlgCancel").hidden=true;};
  $("cancelSim").onclick=async()=>{
    const motivo=$("cancelMotivo").value.trim();
    if(motivo.length<5){msg($("cancelMsg"),"Explique o motivo do cancelamento.","err");return;}
    const {error}=await supabaseClient.from(TR).update({cancelado:true,cancelado_motivo:motivo}).eq("id",cancelandoId);
    if(error){console.error(error);msg($("cancelMsg"),"Não foi possível cancelar.","err");return;}
    $("dlgCancel").hidden=true;
    await recarregar();
  };

  /* ---------- aba Colaboradores ---------- */
  function limparForm(){
    editandoId=null;$("formColab").reset();$("cJornada").value="08:00";
    $("colabTitulo").textContent="Cadastrar colaborador";$("btnCancelarEdicao").hidden=true;
  }
  function gerarCodigo(){
    const usados=new Set(colabs.map(c=>c.codigo));
    for(let i=0;i<50;i++){const c=String(Math.floor(100000+Math.random()*900000));if(!usados.has(c))return c;}
    return String(Date.now()).slice(-8);
  }
  $("btnGerar").onclick=()=>{$("cCodigo").value=gerarCodigo();};
  $("btnCancelarEdicao").onclick=limparForm;

  $("formColab").addEventListener("submit",async e=>{
    e.preventDefault();
    const nome=$("cNome").value.trim(),codigo=$("cCodigo").value.trim(),cargo=$("cCargo").value.trim();
    const [hh,mm]=($("cJornada").value||"08:00").split(":").map(Number);
    const jornada=hh*60+mm;
    if(!nome){msg($("cMsg"),"Informe o nome.","err");return;}
    if(!/^[A-Za-z0-9._-]{3,20}$/.test(codigo)){msg($("cMsg"),"Código inválido: use de 3 a 20 letras sem acento, números, ponto, hífen ou sublinhado.","err");return;}
    const payload={nome,codigo,cargo,jornada_minutos:jornada};
    const q=editandoId
      ?await supabaseClient.from(TC).update(payload).eq("id",editandoId)
      :await supabaseClient.from(TC).insert({...payload,cliente_id:CLIENTE});
    if(q.error){
      console.error(q.error);
      msg($("cMsg"),q.error.code==="23505"?"Já existe um colaborador com esse código.":"Não foi possível salvar o colaborador.","err");
      return;
    }
    msg($("cMsg"),editandoId?"Colaborador atualizado.":"Colaborador cadastrado.","ok");
    limparForm();
    await carregarColabs();renderColabs();renderHoras();
  });

  function renderColabs(){
    $("colabBody").innerHTML=colabs.length?colabs.map(c=>`
      <tr>
        <td><b>${esc(c.nome)}</b></td><td>${esc(c.codigo)}</td><td>${esc(c.cargo||"")}</td><td>${jornadaTexto(c.jornada_minutos)}</td>
        <td>${c.ativo?'<span class="rt-badge b-ok">Ativo</span>':'<span class="rt-badge b-info">Inativo</span>'}</td>
        <td style="white-space:nowrap">
          <button type="button" class="rt-mini" data-card="${c.id}">Cartão</button>
          <button type="button" class="rt-mini" data-edit="${c.id}">Editar</button>
          <button type="button" class="rt-mini ${c.ativo?"danger":""}" data-tog="${c.id}">${c.ativo?"Inativar":"Reativar"}</button>
        </td>
      </tr>`).join(""):`<tr><td colspan="6" class="rt-empty">Nenhum colaborador cadastrado ainda.</td></tr>`;
    $("colabBody").querySelectorAll("[data-card]").forEach(b=>b.onclick=()=>previaCartao(b.dataset.card));
    $("colabBody").querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>{
      const c=colabs.find(x=>x.id===b.dataset.edit);if(!c)return;
      editandoId=c.id;$("cNome").value=c.nome;$("cCodigo").value=c.codigo;$("cCargo").value=c.cargo||"";$("cJornada").value=jornadaTexto(c.jornada_minutos);
      $("colabTitulo").textContent="Editar colaborador";$("btnCancelarEdicao").hidden=false;window.scrollTo({top:0,behavior:"smooth"});
    });
    $("colabBody").querySelectorAll("[data-tog]").forEach(b=>b.onclick=async()=>{
      const c=colabs.find(x=>x.id===b.dataset.tog);if(!c)return;
      if(c.ativo&&!confirm(`Inativar ${c.nome}? O cartão deixa de registrar ponto (o histórico é mantido).`))return;
      const {error}=await supabaseClient.from(TC).update({ativo:!c.ativo}).eq("id",c.id);
      if(error){console.error(error);alert("Não foi possível alterar.");return;}
      await carregarColabs();renderColabs();renderHoras();
    });
  }

  /* ---------- cartões ---------- */
  function cartaoHTML(c){
    let svg="";
    try{svg=RiverBarcode.code128Svg(c.codigo,{modulo:2,altura:60,legenda:true});}catch(e){svg=`<span>${esc(c.codigo)}</span>`;}
    return `<div class="cartao"><div class="c-top"><span class="c-emp">${esc(EMPRESA)}</span><span class="c-tag">CARTÃO DE PONTO</span></div><div><div class="c-nome">${esc(c.nome)}</div><div class="c-cargo">${esc(c.cargo||"")}</div></div><div class="c-bar">${svg}</div></div>`;
  }
  let cartaoAtual=null;
  function previaCartao(id){
    const c=colabs.find(x=>x.id===id);if(!c)return;
    cartaoAtual=c;$("cartaoPrev").innerHTML=cartaoHTML(c);$("dlgCartao").hidden=false;
  }
  $("cartaoFechar").onclick=()=>{$("dlgCartao").hidden=true;};
  $("cartaoImprimir").onclick=()=>{$("dlgCartao").hidden=true;imprimirCartoes([cartaoAtual]);};
  $("btnTodosCartoes").onclick=()=>imprimirCartoes(colabs.filter(c=>c.ativo));
  function imprimirCartoes(lista){
    if(!lista.length){alert("Nenhum colaborador para imprimir.");return;}
    $("cardsSheet").innerHTML=lista.map(cartaoHTML).join("");
    document.body.classList.add("imprimindo-cartoes");
    const fim=()=>{document.body.classList.remove("imprimindo-cartoes");$("cardsSheet").innerHTML="";window.removeEventListener("afterprint",fim);};
    window.addEventListener("afterprint",fim);
    setTimeout(()=>window.print(),60);
  }

  /* ---------- espelho de horas (PDF pela impressão do navegador) e CSV ---------- */
  function diasDoMes(){
    const [y,m]=$("mes").value.split("-").map(Number);
    return Array.from({length:new Date(y,m,0).getDate()},(_,i)=>`${y}-${p2(m)}-${p2(i+1)}`);
  }
  function nomeMes(){
    const [y,m]=$("mes").value.split("-").map(Number);
    const t=new Date(y,m-1,1).toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
    return t.charAt(0).toUpperCase()+t.slice(1);
  }
  function dadosEspelho(c){
    const r=resumoColab(c);
    const linhas=diasDoMes().map(k=>{
      const d=r.dias[k];
      if(!d)return {k,regs:"",trab:null,esp:null,saldo:null,situ:"",obs:""};
      const pend=temPendencia(d),and=d.anom.has("em_andamento"),ok=!pend&&!and;
      return {
        k,
        regs:d.regs.map(x=>`${hora(x.t)} ${x.tipo==="entrada"?"E":"S"}${x.origem==="manual"?"*":""}`).join("   "),
        trab:ok?d.trab:null,
        esp:ok?c.jornada_minutos:null,
        saldo:ok?d.trab-c.jornada_minutos:null,
        situ:pend?(d.anom.has("saida_faltando")?"Saída faltando":"Entrada faltando"):(and?"Em andamento":"OK"),
        obs:d.regs.filter(x=>x.origem==="manual").map(x=>`${hora(x.t)} ${x.observacao||""}`.trim()).join("; ")
      };
    });
    return {c,r,linhas};
  }
  function listaParaExportar(){
    const sel=$("selCol").value;
    const base=sel?colabs.filter(c=>c.id===sel):colabs.filter(c=>c.ativo||regs.some(x=>x.colaborador_id===c.id&&!x.cancelado&&diaKey(x.t).slice(0,7)===$("mes").value));
    return base;
  }
  function espelhoHTML(c){
    const {r,linhas}=dadosEspelho(c);
    const [y,m]=$("mes").value.split("-").map(Number);
    const ultimo=new Date(y,m,0).getDate();
    return `<section class="espelho">
      <div class="esp-head"><div><div class="esp-titulo">ESPELHO DE HORAS</div><div class="esp-sub">Controle interno de horas</div></div><div class="esp-emp">${esc(EMPRESA)}</div></div>
      <table class="esp-info"><tr><td><b>Colaborador:</b> ${esc(c.nome)}</td><td><b>Código:</b> ${esc(c.codigo)}</td></tr>
        <tr><td><b>Cargo:</b> ${esc(c.cargo||"—")}</td><td><b>Jornada diária:</b> ${jornadaTexto(c.jornada_minutos)}</td></tr>
        <tr><td colspan="2"><b>Período:</b> ${esc(nomeMes())} (01/${p2(m)}/${y} a ${p2(ultimo)}/${p2(m)}/${y})</td></tr></table>
      <table class="esp-tab"><thead><tr><th>Data</th><th>Dia</th><th>Registros</th><th>Trab.</th><th>Esper.</th><th>Saldo</th><th>Situação / observação</th></tr></thead><tbody>
      ${linhas.map(l=>`<tr class="${l.situ&&l.situ!=="OK"&&l.situ!==""?"pend":""}"><td>${dataBR(l.k).slice(0,5)}</td><td>${diaSemana(l.k)}</td><td>${esc(l.regs)}</td><td>${l.trab===null?"":fmtMin(l.trab)}</td><td>${l.esp===null?"":fmtMin(l.esp)}</td><td>${l.saldo===null?"":fmtSaldo(l.saldo)}</td><td>${esc(l.situ&&l.situ!=="OK"?l.situ:"")}${l.obs?` ${l.situ&&l.situ!=="OK"?"· ":""}* ${esc(l.obs)}`:""}</td></tr>`).join("")}
      </tbody></table>
      <table class="esp-total"><tr><td>Dias com registro: <b>${r.nDias}</b></td><td>Trabalhado: <b>${fmtMin(r.trab)}</b></td><td>Esperado: <b>${fmtMin(r.esp)}</b></td><td>Saldo: <b>${fmtSaldo(r.saldo)}</b></td><td>Pendências: <b>${r.pend}</b></td></tr></table>
      <div class="esp-leg">E = entrada · S = saída · * = ajuste manual registrado pelo responsável · Dias com pendência não entram no saldo.</div>
      <div class="esp-ass"><div><span></span>Colaborador</div><div><span></span>Responsável</div><div><span></span>Data</div></div>
      <div class="esp-nota">Documento de controle interno gerado pelo sistema River Tech. Não substitui o registro de ponto exigido pela legislação (por exemplo, a Portaria MTP nº 671/2021), quando aplicável.</div>
    </section>`;
  }
  $("btnEspelho").onclick=()=>{
    const lista=listaParaExportar();
    if(!lista.length){alert("Nenhum colaborador para o espelho.");return;}
    $("espelhoSheet").innerHTML=lista.map(espelhoHTML).join("");
    document.body.classList.add("imprimindo-espelho");
    const fim=()=>{document.body.classList.remove("imprimindo-espelho");$("espelhoSheet").innerHTML="";window.removeEventListener("afterprint",fim);};
    window.addEventListener("afterprint",fim);
    setTimeout(()=>window.print(),60);
  };
  $("btnCsv").onclick=()=>{
    const lista=listaParaExportar();
    if(!lista.length){alert("Nenhum colaborador para exportar.");return;}
    const cab=["Colaborador","Código","Data","Dia","Registros","Trabalhado","Esperado","Saldo","Situação","Observações"];
    const linhas=[cab];
    lista.forEach(c=>{
      const {r,linhas:ls}=dadosEspelho(c);
      ls.forEach(l=>{
        if(!l.regs&&!l.situ)return;
        linhas.push([c.nome,c.codigo,dataBR(l.k),diaSemana(l.k),l.regs,l.trab===null?"":fmtMin(l.trab),l.esp===null?"":fmtMin(l.esp),l.saldo===null?"":fmtSaldo(l.saldo),l.situ,l.obs]);
      });
      linhas.push([c.nome,c.codigo,"TOTAL","","",fmtMin(r.trab),fmtMin(r.esp),fmtSaldo(r.saldo),r.pend?`${r.pend} pendência(s)`:"",""]);
    });
    const csv="\ufeff"+linhas.map(l=>l.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(";")).join("\r\n");
    const nome=lista.length===1?lista[0].nome.normalize("NFD").replace(/[^\w]+/g,"-").replace(/^-|-$/g,"").toLowerCase():"todos";
    const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    a.download=`espelho-horas_${nome}_${$("mes").value}.csv`;document.body.appendChild(a);a.click();a.remove();
  };

  /* ---------- abas e início ---------- */
  function aba(nome){
    document.querySelectorAll("#tabs button").forEach(b=>b.classList.toggle("on",b.dataset.tab===nome));
    ["horas","ajustes","colab"].forEach(n=>{$("p-"+n).hidden=n!==nome;});
    if(nome==="ajustes")renderAjustes();
    if(nome==="colab")renderColabs();
  }
  document.querySelectorAll("#tabs button").forEach(b=>b.onclick=()=>aba(b.dataset.tab));

  async function recarregar(){
    await carregarRegistros();
    renderHoras();renderAjustes();renderPresentes();
  }
  $("btnReload").onclick=recarregar;
  $("mes").addEventListener("change",recarregar);
  $("selCol").addEventListener("change",renderHoras);

  const hoje=new Date();
  $("mes").value=`${hoje.getFullYear()}-${p2(hoje.getMonth()+1)}`;
  $("ajData").value=diaKey(hoje);
  await carregarColabs();
  renderColabs();
  await recarregar();
})();
