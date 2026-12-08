-- ============================================================
-- RIVER TECH CENTRAL — NOTIFICAÇÕES FINANCEIRAS INTERNAS (V1)
-- Incremental e idempotente. Não altera o fluxo Asaas nem permissões de acesso.
-- Executar no projeto Supabase da CENTRAL.
-- ============================================================
create table if not exists public.rt_notificacoes (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid references public.clientes(id) on delete cascade,
  cobranca_id uuid references public.rt_cobrancas(id) on delete set null,
  tipo text not null check (tipo in ('cobranca_gerada','lembrete_vencimento','pagamento_confirmado','cobranca_vencida')),
  canal text not null default 'central' check (canal in ('central','email')),
  status text not null default 'registrada' check (status in ('registrada','pendente','enviada','falha','ignorada')),
  titulo text not null,
  mensagem text not null,
  destinatario text,
  dedupe_key text unique,
  dados jsonb not null default '{}'::jsonb,
  erro text,
  criada_em timestamptz not null default now(),
  enviada_em timestamptz
);
create index if not exists rt_notificacoes_cliente_data_idx on public.rt_notificacoes(cliente_id, criada_em desc);
create index if not exists rt_notificacoes_status_data_idx on public.rt_notificacoes(status, criada_em desc);
alter table public.rt_notificacoes enable row level security;
drop policy if exists rt_notificacoes_admin_select on public.rt_notificacoes;
create policy rt_notificacoes_admin_select on public.rt_notificacoes for select to authenticated using (public.is_admin());
drop policy if exists rt_notificacoes_cliente_select on public.rt_notificacoes;
create policy rt_notificacoes_cliente_select on public.rt_notificacoes for select to authenticated using (cliente_id=public.meu_cliente_id() and canal='central');

create or replace function public.rt_registrar_notificacao_cobranca()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_nome text; v_ref text; v_valor text; v_venc text; v_tipo text; v_titulo text; v_msg text; v_key text;
begin
  select nome into v_nome from public.clientes where id=new.cliente_id;
  v_ref := to_char(new.referencia,'MM/YYYY');
  v_valor := 'R$ ' || to_char(new.valor_centavos::numeric/100,'FM999G999G990D00');
  v_venc := to_char(new.vencimento,'DD/MM/YYYY');
  if tg_op='INSERT' then
    v_tipo:='cobranca_gerada'; v_titulo:='Nova cobrança disponível';
    v_msg:=format('Olá, %s. A cobrança de %s referente a %s foi gerada e vence em %s.',coalesce(v_nome,'cliente'),v_valor,v_ref,v_venc);
    v_key:='cobranca_gerada:'||new.id::text;
  elsif new.status is distinct from old.status and new.status='paga' then
    v_tipo:='pagamento_confirmado'; v_titulo:='Pagamento confirmado';
    v_msg:=format('Pagamento de %s referente a %s confirmado. Obrigado!',v_valor,v_ref);
    v_key:='pagamento_confirmado:'||new.id::text;
  elsif new.status is distinct from old.status and new.status='vencida' then
    v_tipo:='cobranca_vencida'; v_titulo:='Cobrança vencida';
    v_msg:=format('A cobrança de %s referente a %s venceu em %s. Consulte o financeiro para regularizar.',v_valor,v_ref,v_venc);
    v_key:='cobranca_vencida:'||new.id::text;
  else return new;
  end if;
  insert into public.rt_notificacoes(cliente_id,cobranca_id,tipo,canal,status,titulo,mensagem,dedupe_key,dados)
  values(new.cliente_id,new.id,v_tipo,'central','registrada',v_titulo,v_msg,v_key,
    jsonb_build_object('referencia',new.referencia,'vencimento',new.vencimento,'valor_centavos',new.valor_centavos,'cliente_nome',v_nome))
  on conflict(dedupe_key) do nothing;
  return new;
end; $$;

drop trigger if exists rt_cobranca_notificacao_insert on public.rt_cobrancas;
create trigger rt_cobranca_notificacao_insert after insert on public.rt_cobrancas
for each row execute function public.rt_registrar_notificacao_cobranca();
drop trigger if exists rt_cobranca_notificacao_status on public.rt_cobrancas;
create trigger rt_cobranca_notificacao_status after update of status on public.rt_cobrancas
for each row execute function public.rt_registrar_notificacao_cobranca();

-- Lembretes: esta função apenas registra avisos de 5 e 1 dia antes.
-- Pode ser agendada posteriormente via pg_cron/Supabase Cron. Execução repetida é segura.
create or replace function public.rt_gerar_lembretes_vencimento()
returns integer language plpgsql security definer set search_path=public as $$
declare r record; v_count integer:=0; v_dias integer; v_valor text; v_ref text;
begin
 for r in select c.*,cl.nome as cliente_nome from public.rt_cobrancas c join public.clientes cl on cl.id=c.cliente_id
   where c.status='pendente' and c.vencimento in (current_date+5,current_date+1)
 loop
   v_dias:=r.vencimento-current_date; v_valor:='R$ '||to_char(r.valor_centavos::numeric/100,'FM999G999G990D00'); v_ref:=to_char(r.referencia,'MM/YYYY');
   insert into public.rt_notificacoes(cliente_id,cobranca_id,tipo,canal,status,titulo,mensagem,dedupe_key,dados)
   values(r.cliente_id,r.id,'lembrete_vencimento','central','registrada','Lembrete de vencimento',
    format('Olá, %s. Sua cobrança de %s referente a %s vence em %s dia(s), em %s.',r.cliente_nome,v_valor,v_ref,v_dias,to_char(r.vencimento,'DD/MM/YYYY')),
    'lembrete:'||r.id::text||':'||v_dias,jsonb_build_object('dias_antes',v_dias,'vencimento',r.vencimento,'valor_centavos',r.valor_centavos))
   on conflict(dedupe_key) do nothing;
   if found then v_count:=v_count+1; end if;
 end loop;
 return v_count;
end; $$;
revoke all on function public.rt_gerar_lembretes_vencimento() from public,anon,authenticated;
grant execute on function public.rt_gerar_lembretes_vencimento() to service_role;
