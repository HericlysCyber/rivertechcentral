const PAGINAS_PERMITIDAS=["rh-ponto.html","rh.html","produtos.html","jornal.html","dashboard.html","cartazeamento.html","chatbot.html","index.html","financeiro.html"];
function destino(){
  const n=new URLSearchParams(location.search).get("next");
  return PAGINAS_PERMITIDAS.includes(n)?n:"index.html";
}
async function go(){
  const {data:{session}}=await supabaseClient.auth.getSession();
  if(!session)return;
  const {data:a}=await supabaseClient.rpc("verificar_acesso_cliente");
  const access=Array.isArray(a)?a[0]:a;
  location.href=access?.permitido?destino():"financeiro.html";
}
go();

f.onsubmit=async e=>{
  e.preventDefault();
  msg.className="form-message";
  msg.textContent="Entrando...";

  const {data,error}=await supabaseClient.auth.signInWithPassword({
    email:email.value.trim(),
    password:password.value
  });

  if(error){
    msg.className="form-message error-message";
    msg.textContent="E-mail ou senha inválidos.";
    return;
  }

  const {data:p,error:profileError}=await supabaseClient
    .from("perfis")
    .select("tipo,ativo")
    .eq("id",data.user.id)
    .single();

  if(profileError || !p || p.tipo!=="cliente"){
    await supabaseClient.auth.signOut();
    msg.className="form-message error-message";
    msg.textContent="Esta conta não possui acesso de cliente.";
    return;
  }

  const {data:a,error:accessError}=await supabaseClient.rpc("verificar_acesso_cliente");
  const access=Array.isArray(a)?a[0]:a;
  // Mesmo sem acesso aos módulos, o cliente mantém a sessão para consultar
  // boletos e regularizar a conta na área financeira.
  if(accessError || !access?.permitido){ location.href="financeiro.html"; return; }
  location.href=destino();
};
