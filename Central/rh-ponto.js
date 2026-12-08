(async()=>{
  const ctx=await protegerModulo("controle-rh","Controle RH");
  if(!ctx)return;
  const $=id=>document.getElementById(id);
  const esc=(v="")=>String(v).replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));
  const p2=n=>String(n).padStart(2,"0");
  $("emp").textContent=(ctx.access.nome||"")+" · Terminal de ponto";

  /* relógio */
  function tick(){
    const d=new Date();
    $("clock").textContent=`${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    const dt=d.toLocaleDateString("pt-BR",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});
    $("date").textContent=dt.charAt(0).toUpperCase()+dt.slice(1);
  }
  tick();setInterval(tick,1000);

  /* sons */
  let audio=null;
  function bip(freqs){
    try{
      audio=audio||new (window.AudioContext||window.webkitAudioContext)();
      let t=audio.currentTime;
      freqs.forEach(f=>{
        const o=audio.createOscillator(),g=audio.createGain();
        o.frequency.value=f;g.gain.value=.12;o.connect(g);g.connect(audio.destination);
        o.start(t);o.stop(t+.14);t+=.18;
      });
    }catch(e){}
  }

  /* foco permanente no campo do leitor */
  const scan=$("scan");
  const focar=()=>scan.focus({preventScroll:true});
  document.addEventListener("click",focar);
  setInterval(()=>{if(document.activeElement!==scan)focar();},1500);
  focar();

  let ocupado=false,timer=null;
  function mostrar(classe,html){
    const r=$("result");
    r.className="k-result "+classe;r.innerHTML=html;
    clearTimeout(timer);
    timer=setTimeout(()=>{r.className="k-result";r.innerHTML="<span>Aguardando leitura do cartão…</span>";},5500);
  }

  async function registrar(codigo){
    ocupado=true;
    try{
      const {data,error}=await supabaseClient.rpc("rh_registrar_ponto",{p_codigo:codigo});
      if(error)throw error;
      const r=Array.isArray(data)?data[0]:data;
      if(!r)throw new Error("Resposta vazia");
      if(r.ok){
        const quando=new Date(r.registrado_em);
        const ent=r.tipo==="entrada";
        bip(ent?[880,1175]:[1175,880]);
        mostrar(ent?"entrada":"saida",`<b>${ent?"ENTRADA":"SAÍDA"} registrada</b><span>${esc(r.nome)}</span><span>${p2(quando.getHours())}:${p2(quando.getMinutes())}:${p2(quando.getSeconds())}</span>`);
      }else{
        bip([300,300]);
        mostrar("erro",`<b>${esc(r.mensagem||"Não foi possível registrar")}</b>${r.nome?`<span>${esc(r.nome)}</span>`:""}`);
      }
    }catch(e){
      console.error(e);
      bip([300,300]);
      const expirou=/jwt|expired|401/i.test(String(e.message||e.code||""));
      mostrar("erro",`<b>${expirou?"Sessão expirada":"Falha ao registrar"}</b><span>${expirou?"Entre novamente na Central.":"Verifique a conexão e tente de novo."}</span>`);
    }finally{ocupado=false;}
  }

  scan.addEventListener("keydown",e=>{
    if(e.key!=="Enter")return;
    e.preventDefault();
    const codigo=scan.value.trim();scan.value="";
    if(!codigo||ocupado)return;
    registrar(codigo);
  });
})();
