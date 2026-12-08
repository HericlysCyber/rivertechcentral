-- =========================================================
-- RIVER TECH CENTRAL V26.2 — CONTROLE RH AMPLIADO
-- =========================================================
-- Acrescenta ao Controle RH (V21/V22): ficha completa do funcionário, escalas de trabalho,
-- feriados, ocorrências (faltas, atestados, advertências, afastamentos), férias,
-- lançamentos do banco de horas e documentos (com arquivos no Storage).
-- As horas, extras, faltas e atrasos são APURADOS pela tela a partir do ponto digital
-- (rh_registros) + escala + ocorrências; nada do ponto atual é alterado.
--
-- Pré-requisitos: V21 (rh_colaboradores, rh_registros), meu_cliente_id(), cliente_acesso_valido(),
-- is_admin(), river_touch_updated_at(). Pode ser executada mais de uma vez.
-- =========================================================

-- ---------- escalas de trabalho ----------
create table if not exists public.rh_escalas (
  id                uuid primary key default gen_random_uuid(),
  cliente_id        uuid not null references public.clientes(id) on delete cascade,
  nome              text not null,
  dias_semana       smallint[] not null default '{1,2,3,4,5}',   -- 0=domingo ... 6=sábado
  entrada           time not null default '08:00',
  saida             time not null default '17:00',
  intervalo_minutos integer not null default 60 check (intervalo_minutos between 0 and 240),
  minutos_dia       integer not null default 480 check (minutos_dia between 0 and 1440), -- carga diária líquida
  minutos_sabado    integer check (minutos_sabado is null or minutos_sabado between 0 and 1440), -- carga diferente aos sábados
  tolerancia_minutos integer not null default 10 check (tolerancia_minutos between 0 and 30),
  desconta_intervalo_auto boolean not null default true,         -- 2 batidas no dia: desconta o intervalo
  usa_banco_horas   boolean not null default true,               -- true: extras viram crédito; false: extras a pagar
  adicional_extra_pct integer not null default 50 check (adicional_extra_pct between 0 and 200),
  adicional_dom_feriado_pct integer not null default 100 check (adicional_dom_feriado_pct between 0 and 300),
  ativo             boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists idx_rh_escalas_cliente on public.rh_escalas (cliente_id);

-- ---------- ficha completa do colaborador ----------
alter table public.rh_colaboradores add column if not exists cpf text;
alter table public.rh_colaboradores add column if not exists rg text;
alter table public.rh_colaboradores add column if not exists data_nascimento date;
alter table public.rh_colaboradores add column if not exists telefone text;
alter table public.rh_colaboradores add column if not exists email text;
alter table public.rh_colaboradores add column if not exists endereco text;
alter table public.rh_colaboradores add column if not exists data_admissao date;
alter table public.rh_colaboradores add column if not exists data_demissao date;
alter table public.rh_colaboradores add column if not exists tipo_contrato text not null default 'clt';
alter table public.rh_colaboradores add column if not exists salario_base numeric(12,2) check (salario_base is null or salario_base >= 0);
alter table public.rh_colaboradores add column if not exists escala_id uuid references public.rh_escalas(id) on delete set null;
alter table public.rh_colaboradores add column if not exists observacoes text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'rh_colaboradores_tipo_contrato_chk') then
    alter table public.rh_colaboradores add constraint rh_colaboradores_tipo_contrato_chk
      check (tipo_contrato in ('clt','temporario','estagio','aprendiz','pj','outro'));
  end if;
end $$;

-- ---------- feriados e folgas coletivas da empresa ----------
-- (os feriados nacionais já são calculados pela tela; aqui entram os municipais/estaduais/pontes)
create table if not exists public.rh_feriados (
  id         uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  data       date not null,
  nome       text not null,
  tipo       text not null default 'municipal' check (tipo in ('estadual','municipal','folga_coletiva')),
  created_at timestamptz not null default now(),
  unique (cliente_id, data)
);

-- ---------- ocorrências: faltas, atrasos, atestados, advertências e afastamentos ----------
create table if not exists public.rh_ocorrencias (
  id             uuid primary key default gen_random_uuid(),
  cliente_id     uuid not null references public.clientes(id) on delete cascade,
  colaborador_id uuid not null references public.rh_colaboradores(id) on delete cascade,
  tipo           text not null check (tipo in (
                   'falta_justificada','atestado','atraso_justificado','folga_compensada',
                   'advertencia','suspensao',
                   'afastamento_doenca','afastamento_acidente','licenca_maternidade','licenca_paternidade','afastamento_outro',
                   'observacao')),
  data_inicio    date not null,
  data_fim       date,                                       -- vazio = só o dia / afastamento em aberto
  minutos        integer check (minutos is null or minutos between 0 and 1440), -- abono de atraso
  descricao      text,
  created_at     timestamptz not null default now(),
  check (data_fim is null or data_fim >= data_inicio)
);
create index if not exists idx_rh_ocorrencias_busca on public.rh_ocorrencias (cliente_id, colaborador_id, data_inicio);

-- ---------- férias ----------
create table if not exists public.rh_ferias (
  id                  uuid primary key default gen_random_uuid(),
  cliente_id          uuid not null references public.clientes(id) on delete cascade,
  colaborador_id      uuid not null references public.rh_colaboradores(id) on delete cascade,
  aquisitivo_inicio   date not null,
  aquisitivo_fim      date not null,
  concessivo_fim      date not null,                         -- prazo máximo para conceder (12 meses após o aquisitivo)
  gozo_inicio         date,
  gozo_fim            date,
  dias                integer check (dias is null or dias between 1 and 30),
  abono_pecuniario    boolean not null default false,        -- "venda" de até 10 dias
  status              text not null default 'programada' check (status in ('programada','em_gozo','concluida','cancelada')),
  observacao          text,
  created_at          timestamptz not null default now(),
  check (gozo_fim is null or gozo_inicio is null or gozo_fim >= gozo_inicio)
);
create index if not exists idx_rh_ferias_busca on public.rh_ferias (cliente_id, colaborador_id);

-- ---------- banco de horas: lançamentos manuais ----------
-- minutos: positivo = crédito, negativo = débito (compensações e pagamentos entram negativos)
create table if not exists public.rh_banco_horas (
  id             uuid primary key default gen_random_uuid(),
  cliente_id     uuid not null references public.clientes(id) on delete cascade,
  colaborador_id uuid not null references public.rh_colaboradores(id) on delete cascade,
  data           date not null,
  minutos        integer not null check (minutos <> 0),
  tipo           text not null check (tipo in ('saldo_inicial','compensacao','ajuste','pagamento')),
  descricao      text,
  created_at     timestamptz not null default now()
);
create index if not exists idx_rh_banco_busca on public.rh_banco_horas (cliente_id, colaborador_id, data);

-- ---------- documentos do funcionário ----------
create table if not exists public.rh_documentos (
  id             uuid primary key default gen_random_uuid(),
  cliente_id     uuid not null references public.clientes(id) on delete cascade,
  colaborador_id uuid not null references public.rh_colaboradores(id) on delete cascade,
  tipo           text not null check (tipo in ('contrato','advertencia','atestado','exame','documento_pessoal','recibo','outro')),
  titulo         text not null,
  data_documento date,
  observacao     text,
  arquivo_path   text,                                       -- caminho no bucket privado "rh-documentos"
  arquivo_nome   text,
  arquivo_tipo   text,
  arquivo_tamanho integer,
  created_at     timestamptz not null default now()
);
create index if not exists idx_rh_documentos_busca on public.rh_documentos (cliente_id, colaborador_id);

-- ---------- triggers de updated_at ----------
drop trigger if exists trg_rh_escalas_updated_at on public.rh_escalas;
create trigger trg_rh_escalas_updated_at before update on public.rh_escalas
  for each row execute function public.river_touch_updated_at();

-- ---------- segurança (RLS): cada cliente só enxerga os próprios dados ----------
do $$
declare t text;
begin
  foreach t in array array['rh_escalas','rh_feriados','rh_ocorrencias','rh_ferias','rh_banco_horas','rh_documentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format('drop policy if exists %I on public.%I', t || '_client_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t || '_admin_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido()) with check (cliente_id = public.meu_cliente_id() and public.cliente_acesso_valido())', t || '_client_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------- arquivos dos documentos (Storage privado) ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('rh-documentos', 'rh-documentos', false, 10485760)   -- 10 MB por arquivo
on conflict (id) do update set public = false, file_size_limit = 10485760;

-- o caminho do arquivo é sempre  <cliente_id>/<colaborador_id>/<arquivo>
drop policy if exists rh_documentos_storage_client on storage.objects;
create policy rh_documentos_storage_client on storage.objects for all to authenticated
  using (bucket_id = 'rh-documentos' and (storage.foldername(name))[1] = public.meu_cliente_id()::text and public.cliente_acesso_valido())
  with check (bucket_id = 'rh-documentos' and (storage.foldername(name))[1] = public.meu_cliente_id()::text and public.cliente_acesso_valido());
drop policy if exists rh_documentos_storage_admin on storage.objects;
create policy rh_documentos_storage_admin on storage.objects for all to authenticated
  using (bucket_id = 'rh-documentos' and public.is_admin())
  with check (bucket_id = 'rh-documentos' and public.is_admin());

comment on table public.rh_escalas is 'Escalas/jornadas do Controle RH (dias, horários, intervalo, tolerância, banco de horas e adicionais).';
comment on table public.rh_ocorrencias is 'Faltas justificadas, atestados, atrasos abonados, advertências e afastamentos.';
comment on table public.rh_banco_horas is 'Lançamentos manuais do banco de horas (saldo inicial, compensações, ajustes e pagamentos).';
