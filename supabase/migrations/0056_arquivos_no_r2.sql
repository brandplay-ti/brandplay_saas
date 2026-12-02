-- 0056_arquivos_no_r2.sql
--
-- Arquivos no Cloudflare R2 fora da mídia da edição (BP-54.10, ADR-0017,
-- decisão D-D do plano `docs/architecture/plano-armazenamento-admin.md`).
--
-- Uma tabela única, `stored_files`, registra cada arquivo de contrato,
-- proposta, patrocinador, oportunidade, entrega, item de checklist, evento do
-- BrandTrack e da marca da organização que vai para o R2. A Edge Function
-- `arquivos-r2` assina o envio e a leitura. As telas continuam no Supabase
-- Storage até a BP-54.11 (privados), 54.12 (PDFs), 54.13 (públicos) e 54.14
-- (BrandTrack) trocarem cada uma; esta migration não mexe nas colunas de
-- caminho das tabelas donas.
--
-- Decisões:
--
--   1. Cada arquivo pertence a uma linha dona, dada por área e id
--      (`area`, `resource_id`). Áreas e tabelas donas:
--
--        contratos       contracts
--        propostas       proposals
--        patrocinadores  sponsors                  (documentos, interações, logo)
--        oportunidades   opportunities             (anexos de comentário)
--        entregas        deliveries                (anexos da entrega)
--        checklist       property_checklist_items  (evidência do item)
--        brandtrack      brandtrack_events         (mídia e evidência)
--        marca           organizations             (logos da organização)
--
--      O checklist entra como área própria: a evidência é do item, que não
--      é uma entrega (a D-D previa só `entregas`).
--   2. Caminho no R2 só com identificadores, montado pelo gatilho e fixo
--      (ADR-0017, D3): `<org>/<area>/<resource_id>/<arquivo_id>`; na marca,
--      `<org>/marca/<arquivo_id>`. Nenhum id de usuário nem nome de arquivo.
--   3. A organização vem da linha dona, por gatilho; o valor de quem grava é
--      descartado. Linha dona inexistente: erro.
--   4. **Quem lê o arquivo é quem lê a linha dona.** A policy de SELECT exige
--      membro ativo da organização E a linha dona visível pela RLS dela
--      (`arquivo_dono_visivel`, SECURITY INVOKER). O portal do patrocinador
--      não lê por aqui, mesmo vendo o contrato: hoje ele não lê os buckets
--      privados, e abrir isso é outra decisão.
--   5. **Quem envia ou apaga é quem pode alterar a linha dona.** A checagem é
--      `arquivo_pode_escrever`, também SECURITY INVOKER, com `SELECT ... FOR
--      UPDATE` na linha dona: o Postgres aplica a USING das policies de
--      UPDATE nesse SELECT, sem alterar nada. Assim a regra de cada módulo
--      (0017, 0036, 0043) fica num lugar só, a policy da tabela dona.
--   6. Só o servidor escreve em `stored_files` (service role da Edge
--      Function): status, tamanho real lido no R2, `upload_id`. Nenhuma
--      policy nem grant de escrita para `authenticated`.
--   7. Apagar a linha dona apaga os arquivos dela (gatilho, já que a tabela
--      não tem FK para a dona), e apagar a linha do arquivo põe a chave na
--      fila de órfãos da 0053: o R2 apaga depois de 30 dias.

-- ─── 1. Tabela ──────────────────────────────────────────────────────────────
create table public.stored_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  area text not null,
  resource_id uuid not null,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  declared_size_bytes bigint,
  object_key text not null,
  status text not null default 'enviando',
  size_bytes bigint,
  upload_id text,
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stored_files_object_key_key unique (object_key),
  constraint stored_files_area_check check (
    area in ('contratos', 'propostas', 'patrocinadores', 'oportunidades', 'entregas', 'checklist', 'brandtrack', 'marca')
  ),
  constraint stored_files_file_name_check check (
    length(file_name) between 1 and 255 and file_name !~ '[[:cntrl:]]'
  ),
  constraint stored_files_mime_type_check check (mime_type ~ '^[a-z]+/[a-z0-9.+-]{1,100}$'),
  constraint stored_files_status_check check (status in ('enviando', 'enviado', 'erro')),
  constraint stored_files_declared_size_check check (declared_size_bytes is null or declared_size_bytes >= 0),
  constraint stored_files_size_check check (size_bytes is null or size_bytes >= 0),
  constraint stored_files_enviado_check check (
    status <> 'enviado' or (size_bytes is not null and completed_at is not null)
  ),
  constraint stored_files_upload_id_check check (upload_id is null or length(upload_id) <= 1024)
);

comment on table public.stored_files is
  'Arquivos no R2 fora da mídia da edição (0056, BP-54.10, ADR-0017): contrato, proposta, patrocinador, oportunidade, entrega, checklist, BrandTrack e marca. Só o servidor grava; size_bytes é o tamanho lido no R2.';
comment on column public.stored_files.area is
  'Área do arquivo; define a tabela dona de resource_id (contratos=contracts, propostas=proposals, patrocinadores=sponsors, oportunidades=opportunities, entregas=deliveries, checklist=property_checklist_items, brandtrack=brandtrack_events, marca=organizations).';
comment on column public.stored_files.object_key is
  'Chave no R2, montada pelo gatilho só com identificadores: <org>/<area>/<resource_id>/<id> (marca: <org>/marca/<id>).';
comment on column public.stored_files.declared_size_bytes is
  'Tamanho informado pelo navegador ao criar. Só para a tela; nunca para medir uso (RNF2).';

create index stored_files_organization_status_idx on public.stored_files (organization_id, status);
create index stored_files_dono_idx on public.stored_files (area, resource_id);

-- ─── 2. Linha dona: visível e alterável pelo usuário ────────────────────────
-- SECURITY INVOKER de propósito: as consultas rodam com a RLS de quem chama.
create or replace function public.arquivo_dono_visivel(_area text, _resource_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select case _area
    when 'contratos'      then exists (select 1 from public.contracts t where t.id = _resource_id)
    when 'propostas'      then exists (select 1 from public.proposals t where t.id = _resource_id)
    when 'patrocinadores' then exists (select 1 from public.sponsors t where t.id = _resource_id)
    when 'oportunidades'  then exists (select 1 from public.opportunities t where t.id = _resource_id)
    when 'entregas'       then exists (select 1 from public.deliveries t where t.id = _resource_id)
    when 'checklist'      then exists (select 1 from public.property_checklist_items t where t.id = _resource_id)
    when 'brandtrack'     then exists (select 1 from public.brandtrack_events t where t.id = _resource_id)
    when 'marca'          then exists (select 1 from public.organizations t where t.id = _resource_id)
    else false
  end;
$$;

comment on function public.arquivo_dono_visivel(text, uuid) is
  'Arquivos no R2 (0056): a linha dona do arquivo é visível pela RLS de quem chama. Usada pela policy de leitura de stored_files.';

revoke all on function public.arquivo_dono_visivel(text, uuid) from public, anon;
grant execute on function public.arquivo_dono_visivel(text, uuid) to authenticated, service_role;

-- `FOR UPDATE` aplica, além da USING de SELECT, a USING das policies de
-- UPDATE da tabela dona, e não altera a linha (nem dispara gatilho). A trava
-- da linha dura só a transação da chamada.
create or replace function public.arquivo_pode_escrever(_area text, _resource_id uuid)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return false;
  end if;
  case _area
    when 'contratos'      then perform 1 from public.contracts t where t.id = _resource_id for update;
    when 'propostas'      then perform 1 from public.proposals t where t.id = _resource_id for update;
    when 'patrocinadores' then perform 1 from public.sponsors t where t.id = _resource_id for update;
    when 'oportunidades'  then perform 1 from public.opportunities t where t.id = _resource_id for update;
    when 'entregas'       then perform 1 from public.deliveries t where t.id = _resource_id for update;
    when 'checklist'      then perform 1 from public.property_checklist_items t where t.id = _resource_id for update;
    when 'brandtrack'     then perform 1 from public.brandtrack_events t where t.id = _resource_id for update;
    when 'marca'          then perform 1 from public.organizations t where t.id = _resource_id for update;
    else return false;
  end case;
  return found;
end;
$$;

comment on function public.arquivo_pode_escrever(text, uuid) is
  'Arquivos no R2 (0056): quem chama pode alterar a linha dona (policies de UPDATE dela, por SELECT FOR UPDATE). A Edge Function arquivos-r2 chama com o token do usuário antes de assinar envio ou apagar.';

revoke all on function public.arquivo_pode_escrever(text, uuid) from public, anon;
grant execute on function public.arquivo_pode_escrever(text, uuid) to authenticated;

-- ─── 3. Gatilhos ────────────────────────────────────────────────────────────
-- Organização e chave vêm da linha dona; dono, área e chave não mudam.
create or replace function public.tg_arquivos_vinculos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _org uuid;
begin
  if tg_op = 'UPDATE' then
    if new.area is distinct from old.area
       or new.resource_id is distinct from old.resource_id
       or new.organization_id is distinct from old.organization_id
       or new.object_key is distinct from old.object_key
       or new.id is distinct from old.id then
      raise exception 'O arquivo não muda de dono, de organização nem de caminho' using errcode = '23514';
    end if;
    return new;
  end if;

  _org := case new.area
    when 'contratos'      then (select t.organization_id from public.contracts t where t.id = new.resource_id)
    when 'propostas'      then (select t.organization_id from public.proposals t where t.id = new.resource_id)
    when 'patrocinadores' then (select t.organization_id from public.sponsors t where t.id = new.resource_id)
    when 'oportunidades'  then (select t.organization_id from public.opportunities t where t.id = new.resource_id)
    when 'entregas'       then (select t.organization_id from public.deliveries t where t.id = new.resource_id)
    when 'checklist'      then (select t.organization_id from public.property_checklist_items t where t.id = new.resource_id)
    when 'brandtrack'     then (select t.organization_id from public.brandtrack_events t where t.id = new.resource_id)
    when 'marca'          then (select t.id from public.organizations t where t.id = new.resource_id)
  end;
  if _org is null then
    raise exception 'Registro dono do arquivo não encontrado' using errcode = '23503';
  end if;

  new.organization_id := _org;
  new.object_key := case
    when new.area = 'marca' then _org::text || '/marca/' || new.id::text
    else _org::text || '/' || new.area || '/' || new.resource_id::text || '/' || new.id::text
  end;
  return new;
end;
$$;

revoke all on function public.tg_arquivos_vinculos() from public, anon, authenticated;
grant execute on function public.tg_arquivos_vinculos() to service_role;

comment on function public.tg_arquivos_vinculos() is
  'Arquivos no R2 (0056): organization_id e object_key vêm da linha dona, nunca de quem grava; dono e caminho não mudam.';

create trigger trg_stored_files_10_vinculos
  before insert or update on public.stored_files
  for each row execute function public.tg_arquivos_vinculos();

create trigger trg_stored_files_updated_at
  before update on public.stored_files
  for each row execute function public.update_updated_at_column();

-- Linha do arquivo apagada (inclusive em cascata da organização): a chave
-- entra na fila de órfãos da 0053. Mesmas colunas de edition_media_objects.
create trigger trg_stored_files_orfao
  after delete on public.stored_files
  for each row execute function public.tg_r2_objeto_orfao();

-- Linha dona apagada: apaga os arquivos dela, que vão para a fila acima.
create or replace function public.tg_arquivos_do_dono_apagado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.stored_files f
   where f.area = tg_argv[0]
     and f.resource_id = old.id;
  return old;
end;
$$;

revoke all on function public.tg_arquivos_do_dono_apagado() from public, anon, authenticated;
grant execute on function public.tg_arquivos_do_dono_apagado() to service_role;

comment on function public.tg_arquivos_do_dono_apagado() is
  'Arquivos no R2 (0056): ao apagar a linha dona, apaga os registros em stored_files da área passada como argumento (a chave vai para a fila de órfãos).';

create trigger trg_contracts_zz_arquivos
  after delete on public.contracts
  for each row execute function public.tg_arquivos_do_dono_apagado('contratos');
create trigger trg_proposals_zz_arquivos
  after delete on public.proposals
  for each row execute function public.tg_arquivos_do_dono_apagado('propostas');
create trigger trg_sponsors_zz_arquivos
  after delete on public.sponsors
  for each row execute function public.tg_arquivos_do_dono_apagado('patrocinadores');
create trigger trg_opportunities_zz_arquivos
  after delete on public.opportunities
  for each row execute function public.tg_arquivos_do_dono_apagado('oportunidades');
create trigger trg_deliveries_zz_arquivos
  after delete on public.deliveries
  for each row execute function public.tg_arquivos_do_dono_apagado('entregas');
create trigger trg_property_checklist_items_zz_arquivos
  after delete on public.property_checklist_items
  for each row execute function public.tg_arquivos_do_dono_apagado('checklist');
create trigger trg_brandtrack_events_zz_arquivos
  after delete on public.brandtrack_events
  for each row execute function public.tg_arquivos_do_dono_apagado('brandtrack');
-- A organização apagada leva os arquivos pela FK (on delete cascade).

-- ─── 4. RLS ─────────────────────────────────────────────────────────────────
alter table public.stored_files enable row level security;

create policy stored_files_dono_read on public.stored_files
  for select to authenticated
  using (
    public.is_org_member(organization_id)
    and public.arquivo_dono_visivel(area, resource_id)
  );

-- Bloqueio de cobrança (formato da 0026).
create policy billing_access_restrictive on public.stored_files
  as restrictive for all to authenticated
  using (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]))
  with check (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]));

revoke all on public.stored_files from public, anon, authenticated;
grant select on public.stored_files to authenticated;
grant all on public.stored_files to service_role;

insert into migrations.schema_migrations (version)
values ('0056_arquivos_no_r2');
