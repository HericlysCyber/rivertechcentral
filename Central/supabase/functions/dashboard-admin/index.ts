import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json = (body: unknown, status=200) => new Response(JSON.stringify(body), {status, headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", {headers:cors});
  try {
    const url=Deno.env.get("SUPABASE_URL")!, anon=Deno.env.get("SUPABASE_ANON_KEY")!, service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const auth=req.headers.get("Authorization"); if(!auth) return json({ok:false,message:"Não autenticado."},401);
    const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false}});
    const {data:{user},error:authError}=await userClient.auth.getUser();
    if(authError||!user) return json({ok:false,message:"Sessão inválida."},401);
    const {data:perfil}=await userClient.from("perfis").select("tipo,ativo").eq("id",user.id).single();
    if(perfil?.tipo!=="admin"||perfil.ativo!==true) return json({ok:false,message:"Acesso exclusivo ao Administrador Geral."},403);
    const db=createClient(url,service,{auth:{persistSession:false}}), body=await req.json();
    if(body.action==="list"){
      const [clients,companies,integrations,sources,configs]=await Promise.all([
        db.from("clientes").select("id,nome,codigo,ativo").order("nome"),
        db.from("erp_empresas").select("id,nome,nome_fantasia,documento,ativo,bloqueado").order("nome"),
        db.from("dashboard_integracoes_erp").select("id,cliente_id,empresa_id,ativo"),
        db.from("dashboard_fontes").select("id,cliente_id,nome,tipo,endpoint,ativo,status,ultima_sincronizacao,atualizado_em").order("atualizado_em",{ascending:false}),
        db.from("dashboard_config").select("id,cliente_id,modalidade,modo_dados,nome_dashboard,ativo")
      ]);
      const error=clients.error||companies.error||integrations.error||sources.error||configs.error;
      if(error) return json({ok:false,message:error.message},400);
      return json({ok:true,clientes:clients.data||[],empresas:companies.data||[],integracoes:integrations.data||[],fontes:sources.data||[],configs:configs.data||[]});
    }
    if(body.action==="save_source"){
      const clienteId=String(body.cliente_id||""), tipo=String(body.tipo||"").toUpperCase(), nome=String(body.nome||"").trim(), endpoint=String(body.endpoint||"").trim()||null;
      if(!clienteId||!nome||!["ERP","API","CSV"].includes(tipo)) return json({ok:false,message:"Cliente, nome e fonte válida são obrigatórios."},400);
      const {data:cliente,error:clienteError}=await db.from("clientes").select("id").eq("id",clienteId).maybeSingle();
      if(clienteError||!cliente) return json({ok:false,message:"Cliente da Central não encontrado."},404);
      if(tipo==="API" && (!endpoint || !/^https:\/\//i.test(endpoint))) return json({ok:false,message:"Informe um endpoint HTTPS válido para a API."},400);
      if(tipo==="ERP"){
        const empresaId=String(body.empresa_id||""); if(!empresaId) return json({ok:false,message:"Selecione a empresa do River Tech ERP."},400);
        const {data:empresa,error:empresaError}=await db.from("erp_empresas").select("id,ativo,bloqueado").eq("id",empresaId).maybeSingle();
        if(empresaError||!empresa) return json({ok:false,message:"Empresa ERP não encontrada."},404);
        if(!empresa.ativo||empresa.bloqueado) return json({ok:false,message:"A empresa ERP está inativa ou bloqueada."},409);
        const {error:linkError}=await db.from("dashboard_integracoes_erp").upsert({cliente_id:clienteId,empresa_id:empresaId,ativo:true,atualizado_em:new Date().toISOString()},{onConflict:"cliente_id"});
        if(linkError) return json({ok:false,message:/duplicate|unique/i.test(linkError.message)?"Esta empresa ERP já está vinculada a outro cliente da Central.":linkError.message},409);
      } else if (tipo === "CSV") {
        const {error:offError}=await db.from("dashboard_integracoes_erp").update({ativo:false,atualizado_em:new Date().toISOString()}).eq("cliente_id",clienteId);
        if(offError) return json({ok:false,message:offError.message},400);
      }
      const {error:deactivateError}=await db.from("dashboard_fontes").update({ativo:false,atualizado_em:new Date().toISOString()}).eq("cliente_id",clienteId);
      if(deactivateError) return json({ok:false,message:deactivateError.message},400);
      const {error:sourceError}=await db.from("dashboard_fontes").insert({cliente_id:clienteId,nome,tipo,endpoint:tipo==="API"?endpoint:null,ativo:true,status:tipo==="ERP"?"CONECTADO":"AGUARDANDO",atualizado_em:new Date().toISOString()});
      if(sourceError) return json({ok:false,message:sourceError.message},400);
      const {error:configError}=await db.from("dashboard_config").upsert({cliente_id:clienteId,modalidade:"BASICO",modo_dados:tipo,nome_dashboard:String(body.nome_dashboard||"Meu Dashboard"),ativo:true,atualizado_em:new Date().toISOString()},{onConflict:"cliente_id"});
      if(configError) return json({ok:false,message:configError.message},400);
      return json({ok:true,message:"Fonte de dados salva com sucesso."});
    }
    if(body.action==="unlink_erp"){
      const clienteId=String(body.cliente_id||""); if(!clienteId) return json({ok:false,message:"Cliente não informado."},400);
      const {error}=await db.from("dashboard_integracoes_erp").update({ativo:false,atualizado_em:new Date().toISOString()}).eq("cliente_id",clienteId);
      if(error) return json({ok:false,message:error.message},400);
      await db.from("dashboard_fontes").update({ativo:false,status:"DESATIVADO",atualizado_em:new Date().toISOString()}).eq("cliente_id",clienteId).eq("tipo","ERP");
      await db.from("dashboard_config").update({ativo:false,atualizado_em:new Date().toISOString()}).eq("cliente_id",clienteId);
      return json({ok:true,message:"Vínculo ERP desativado. O cadastro do cliente foi preservado."});
    }
    return json({ok:false,message:"Ação não reconhecida."},400);
  } catch (e) { return json({ok:false,message:e instanceof Error?e.message:"Erro interno."},500); }
});
