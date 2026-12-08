-- River Tech Central V20 — Jornal de Ofertas
-- Itens por folha (6, 9, 12 ou 16), validade por datas, aviso e banner do rodapé.
-- Pode rodar mais de uma vez sem problema.

alter table public.jornal_encartes add column if not exists aviso text default '';
alter table public.jornal_encartes add column if not exists periodo_inicio date;
alter table public.jornal_encartes add column if not exists periodo_fim date;
alter table public.jornal_encartes add column if not exists itens_folha integer not null default 12;
alter table public.jornal_encartes add column if not exists rodape text default '';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'jornal_encartes_itens_folha_chk') then
    alter table public.jornal_encartes
      add constraint jornal_encartes_itens_folha_chk check (itens_folha in (6, 9, 12, 16));
  end if;
end $$;

-- atualiza o cache de esquema da API do Supabase
notify pgrst, 'reload schema';
