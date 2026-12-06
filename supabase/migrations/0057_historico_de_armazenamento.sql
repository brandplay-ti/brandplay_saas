-- 0057_historico_de_armazenamento.sql
--
-- Histórico diário do armazenamento no R2 (BP-54.07, fase 2 do
-- `docs/architecture/plano-armazenamento-admin.md`).
--
--   storage_usage_daily             uma linha por organização, dia e tipo
--   registrar_uso_de_armazenamento  fotografa o uso do dia (pg_cron, 23:55 em Brasília)
--
-- Decisões:
--
--   1. O tamanho que conta é o da D5: `size_bytes` de objeto `enviado`, o mesmo
--      das funções `admin_armazenamento_*` (0055). Vídeo e foto vêm de
--      `edition_media_objects` pelo `kind` da mídia (arquivada continua no R2 e
--      conta); `documento` é `stored_files` (0056). `objetos` conta objetos
--      enviados, não mídias.
--   2. O dia é o de Brasília. O job roda às 02:55 UTC (23:55 em Brasília) e
--      grava o retrato do fim do dia. Rodar de novo no mesmo dia sobrescreve a
--      linha (upsert), então a função pode ser chamada à mão sem duplicar.
--   3. Toda organização ganha as três linhas por dia, inclusive com zero, para
--      a série não ter buraco quando o cliente apaga tudo. O volume é pequeno:
--      3 linhas por organização por dia.
--   4. Dado da plataforma, não da organização: leitura direta só do
--      superadmin (padrão 9); a tela lê pelas funções da 0058. Sem escrita
--      para `anon`/`authenticated`; quem grava é o dono do job. Por isso não
--      leva a `billing_access_restrictive` e entra nas exceções do teste (m)
--      de `supabase/tests/cobranca.sql`.
--   5. Organização excluída leva o histórico junto (`on delete cascade`): o
--      histórico só serve às telas, que só mostram organização existente.
--   6. `registrar_uso_de_armazenamento()` não é `SECURITY DEFINER` e não fica
--      executável por `anon`, `authenticated` nem `service_role` (mesmo molde
--      da 0047).
--
-- O `pg_cron` já é exigido desde a 0047; a checagem se repete para a
-- migration parar com mensagem clara num banco que não o carregue.

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or position('pg_cron' in current_setting('shared_preload_libraries')) = 0 then
    raise exception 'pg_cron indisponível neste Postgres'
      using hint = 'A 0057 exige pg_cron em shared_preload_libraries (padrão da imagem supabase/postgres). Confira a configuração do serviço do banco no Dockploy.';
  end if;
end $$;

create extension if not exists pg_cron;

create table public.storage_usage_daily (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  dia date not null,
  tipo text not null,
  bytes bigint not null default 0,
  objetos integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint storage_usage_daily_pkey primary key (organization_id, dia, tipo),
  constraint storage_usage_daily_tipo_check check (tipo in ('video', 'foto', 'documento')),
  constraint storage_usage_daily_bytes_check check (bytes >= 0),
  constraint storage_usage_daily_objetos_check check (objetos >= 0)
);

comment on table public.storage_usage_daily is
  'Histórico diário do armazenamento no R2 (0057, BP-54.07): bytes e objetos enviados por organização, dia (Brasília) e tipo. Gravado só pelo job registrar-uso-de-armazenamento; leitura direta só do superadmin.';

-- Soma da plataforma por dia (evolução e crescimento da 0058).
create index storage_usage_daily_dia_idx on public.storage_usage_daily (dia);

alter table public.storage_usage_daily enable row level security;

create policy storage_usage_daily_platform_admin_read on public.storage_usage_daily
  for select to authenticated
  using (public.is_platform_admin());

revoke all on public.storage_usage_daily from anon, authenticated;
grant select on public.storage_usage_daily to authenticated;

create or replace function public.registrar_uso_de_armazenamento(
  _dia date default (now() at time zone 'America/Sao_Paulo')::date
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  _n integer;
begin
  with uso as (
    select m.organization_id, m.kind::text as tipo,
           sum(o.size_bytes)::bigint as bytes, count(*)::integer as objetos
      from public.edition_media_objects o
      join public.edition_media m on m.id = o.media_id
     where o.status = 'enviado'
     group by 1, 2
    union all
    select f.organization_id, 'documento', sum(f.size_bytes)::bigint, count(*)::integer
      from public.stored_files f
     where f.status = 'enviado'
     group by 1
  )
  insert into public.storage_usage_daily as d (organization_id, dia, tipo, bytes, objetos)
  select org.id, _dia, t.tipo, coalesce(u.bytes, 0), coalesce(u.objetos, 0)
    from public.organizations org
   cross join (values ('video'), ('foto'), ('documento')) as t (tipo)
    left join uso u on u.organization_id = org.id and u.tipo = t.tipo
  on conflict (organization_id, dia, tipo) do update
     set bytes = excluded.bytes,
         objetos = excluded.objetos,
         updated_at = now();
  get diagnostics _n = row_count;
  return _n;
end;
$$;

comment on function public.registrar_uso_de_armazenamento(date) is
  'Histórico do armazenamento (0057, BP-54.07): grava em storage_usage_daily o uso enviado (D5) de cada organização no dia (Brasília), por tipo. Rodada diária pelo job registrar-uso-de-armazenamento do pg_cron; idempotente no mesmo dia.';

revoke all on function public.registrar_uso_de_armazenamento(date) from public, anon, authenticated, service_role;

-- 02:55 UTC = 23:55 em Brasília: o retrato do fim do dia.
select cron.schedule(
  'registrar-uso-de-armazenamento',
  '55 2 * * *',
  'select public.registrar_uso_de_armazenamento()'
);

-- Primeiro ponto da série, para a tela não começar vazia.
select public.registrar_uso_de_armazenamento();

insert into migrations.schema_migrations (version)
values ('0057_historico_de_armazenamento');
