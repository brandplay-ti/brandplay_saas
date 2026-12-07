-- 0062_arquivos_publicos_no_r2.sql
--
-- Arquivos hoje públicos no R2 (BP-54.13, ADR-0017, ADR-0018). Fotos do
-- projeto, fotos dos ativos e logos (organização, kit de marca, patrocinador,
-- marca do BrandTrack) deixam os buckets públicos `property-media`,
-- `asset-photos`, `org-logos` e `sponsor-logos` e vão para o bucket privado
-- do R2, como arquivos de `stored_files` (0056). Nenhum deles tem mais URL
-- permanente: a página pública recebe URL assinada de uma função que decide
-- no banco o que é público (ADR-0018, item 1).
--
-- Decisões:
--
--   1. Três áreas novas em `stored_files`:
--
--        projetos           sports_properties   (galeria e capa do projeto)
--        ativos             assets              (fotos do ativo)
--        brandtrack_marcas  brandtrack_brands   (logo da marca do BrandTrack)
--
--      Os logos da organização e do kit de marca usam a área `marca`, e o do
--      patrocinador a área `patrocinadores`, que já existiam. A marca do
--      BrandTrack tem área própria: é da organização, usada por vários
--      eventos, e nem sempre tem patrocinador.
--   2. **Versões da foto** (ADR-0018, item 3): `miniatura` (720 px) e
--      `exibicao` (1.920 px), geradas no navegador no envio, ficam em linhas
--      próprias de `stored_files`, com `original_id` apontando a linha do
--      original. Cada versão tem chave própria no formato da 0056
--      (`<org>/<area>/<dono>/<id da versão>`): o MinIO local não aceita um
--      objeto e um "diretório" com o mesmo nome, então a versão não fica
--      embaixo da chave do original. Área, dono e organização da versão vêm
--      do original, pelo gatilho; só as áreas `projetos` e `ativos` têm
--      versões. Original apagado apaga as versões (FK em cascata), e cada
--      chave vai para a fila de órfãos (0053).
--   3. As colunas de caminho guardam `r2:<id do original>` (convenção da
--      0059) e usam o gatilho genérico da 0059: só arquivo da área e do dono
--      da linha; linha apagada ou referência trocada apaga o arquivo.
--
--        tabela                     coluna              área               dono
--        property_media             storage_path        projetos           property_id
--        sports_properties          public_cover_path   projetos           id
--        asset_photos               storage_path        ativos             asset_id
--        sponsors                   logo_path           patrocinadores     id
--        organizations              logo_path           marca              id
--        organization_brand_assets  storage_path        marca              organization_id
--        brandtrack_brands          logo_path           brandtrack_marcas  id
--
--      `public_cover_path` e `sponsors.logo_path` não têm tela que grave
--      hoje; o gatilho entra para a migração dos arquivos antigos (BP-54.15).
--   4. **Media kit** (`/p/:slug`): `media_kit_arquivos(_slug)` devolve o
--      mesmo conjunto que a página mostra, e só ele: capa do projeto
--      publicado, galeria dele, capa de cada ativo alocado a ele e logos dos
--      patrocinadores com contrato ativo ou vencendo nele, ou com cota
--      vendida nele. Nada marcado com menores. Do R2 saem só as versões
--      `miniatura` e `exibicao` das fotos (nunca o original) e o original do
--      logo e do vídeo. Caminho antigo do Storage sai como está, para a
--      função montar a URL pública enquanto o bucket existir (até a
--      BP-54.15). Executável só por `service_role` (Edge Function
--      `media-kit`), com teto de 100 itens por grupo.
--   5. `property_media_public_read` (0005) passa a esconder a foto marcada
--      com menores, como o relatório público já faz (D10 da 0040).

-- ─── 1. Áreas e versões ─────────────────────────────────────────────────────
alter table public.stored_files drop constraint stored_files_area_check;
alter table public.stored_files add constraint stored_files_area_check check (
  area in (
    'contratos', 'propostas', 'patrocinadores', 'oportunidades', 'entregas', 'checklist', 'brandtrack', 'marca',
    'projetos', 'ativos', 'brandtrack_marcas'
  )
);

alter table public.stored_files
  add column original_id uuid references public.stored_files (id) on delete cascade,
  add column versao text not null default 'original';

alter table public.stored_files
  add constraint stored_files_versao_check check (versao in ('original', 'miniatura', 'exibicao')),
  add constraint stored_files_versao_original_check check ((versao = 'original') = (original_id is null));

create unique index stored_files_versao_unica_idx
  on public.stored_files (original_id, versao)
  where original_id is not null;

comment on column public.stored_files.area is
  'Área do arquivo; define a tabela dona de resource_id (contratos=contracts, propostas=proposals, patrocinadores=sponsors, oportunidades=opportunities, entregas=deliveries, checklist=property_checklist_items, brandtrack=brandtrack_events, marca=organizations, projetos=sports_properties, ativos=assets, brandtrack_marcas=brandtrack_brands).';
comment on column public.stored_files.original_id is
  'Versão de uma foto (0062): id do original. Nulo no próprio original. Apagar o original apaga as versões.';
comment on column public.stored_files.versao is
  'original, miniatura (720 px) ou exibicao (1.920 px). Versões só nas áreas projetos e ativos (0062, ADR-0018).';

-- ─── 2. Linha dona: visível, alterável, organização ─────────────────────────
create or replace function public.arquivo_dono_visivel(_area text, _resource_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select case _area
    when 'contratos'         then exists (select 1 from public.contracts t where t.id = _resource_id)
    when 'propostas'         then exists (select 1 from public.proposals t where t.id = _resource_id)
    when 'patrocinadores'    then exists (select 1 from public.sponsors t where t.id = _resource_id)
    when 'oportunidades'     then exists (select 1 from public.opportunities t where t.id = _resource_id)
    when 'entregas'          then exists (select 1 from public.deliveries t where t.id = _resource_id)
    when 'checklist'         then exists (select 1 from public.property_checklist_items t where t.id = _resource_id)
    when 'brandtrack'        then exists (select 1 from public.brandtrack_events t where t.id = _resource_id)
    when 'marca'             then exists (select 1 from public.organizations t where t.id = _resource_id)
    when 'projetos'          then exists (select 1 from public.sports_properties t where t.id = _resource_id)
    when 'ativos'            then exists (select 1 from public.assets t where t.id = _resource_id)
    when 'brandtrack_marcas' then exists (select 1 from public.brandtrack_brands t where t.id = _resource_id)
    else false
  end;
$$;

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
    when 'contratos'         then perform 1 from public.contracts t where t.id = _resource_id for update;
    when 'propostas'         then perform 1 from public.proposals t where t.id = _resource_id for update;
    when 'patrocinadores'    then perform 1 from public.sponsors t where t.id = _resource_id for update;
    when 'oportunidades'     then perform 1 from public.opportunities t where t.id = _resource_id for update;
    when 'entregas'          then perform 1 from public.deliveries t where t.id = _resource_id for update;
    when 'checklist'         then perform 1 from public.property_checklist_items t where t.id = _resource_id for update;
    when 'brandtrack'        then perform 1 from public.brandtrack_events t where t.id = _resource_id for update;
    when 'marca'             then perform 1 from public.organizations t where t.id = _resource_id for update;
    when 'projetos'          then perform 1 from public.sports_properties t where t.id = _resource_id for update;
    when 'ativos'            then perform 1 from public.assets t where t.id = _resource_id for update;
    when 'brandtrack_marcas' then perform 1 from public.brandtrack_brands t where t.id = _resource_id for update;
    else return false;
  end case;
  return found;
end;
$$;

-- Mesmo corpo da 0056, com as áreas novas e as versões.
create or replace function public.tg_arquivos_vinculos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _org uuid;
  _original public.stored_files%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.area is distinct from old.area
       or new.resource_id is distinct from old.resource_id
       or new.organization_id is distinct from old.organization_id
       or new.object_key is distinct from old.object_key
       or new.original_id is distinct from old.original_id
       or new.versao is distinct from old.versao
       or new.id is distinct from old.id then
      raise exception 'O arquivo não muda de dono, de organização nem de caminho' using errcode = '23514';
    end if;
    return new;
  end if;

  -- Versão: área, dono e organização vêm do original.
  if new.original_id is not null then
    select * into _original from public.stored_files f where f.id = new.original_id;
    if not found or _original.versao <> 'original' then
      raise exception 'Original da versão não encontrado' using errcode = '23503';
    end if;
    if _original.area not in ('projetos', 'ativos') then
      raise exception 'Esta área não tem versões de foto' using errcode = '23514';
    end if;
    new.area := _original.area;
    new.resource_id := _original.resource_id;
  end if;

  _org := case new.area
    when 'contratos'         then (select t.organization_id from public.contracts t where t.id = new.resource_id)
    when 'propostas'         then (select t.organization_id from public.proposals t where t.id = new.resource_id)
    when 'patrocinadores'    then (select t.organization_id from public.sponsors t where t.id = new.resource_id)
    when 'oportunidades'     then (select t.organization_id from public.opportunities t where t.id = new.resource_id)
    when 'entregas'          then (select t.organization_id from public.deliveries t where t.id = new.resource_id)
    when 'checklist'         then (select t.organization_id from public.property_checklist_items t where t.id = new.resource_id)
    when 'brandtrack'        then (select t.organization_id from public.brandtrack_events t where t.id = new.resource_id)
    when 'marca'             then (select t.id from public.organizations t where t.id = new.resource_id)
    when 'projetos'          then (select t.organization_id from public.sports_properties t where t.id = new.resource_id)
    when 'ativos'            then (select t.organization_id from public.assets t where t.id = new.resource_id)
    when 'brandtrack_marcas' then (select t.organization_id from public.brandtrack_brands t where t.id = new.resource_id)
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

-- Dono apagado leva os arquivos (0056).
create trigger trg_sports_properties_zz_arquivos
  after delete on public.sports_properties
  for each row execute function public.tg_arquivos_do_dono_apagado('projetos');
create trigger trg_assets_zz_arquivos
  after delete on public.assets
  for each row execute function public.tg_arquivos_do_dono_apagado('ativos');
create trigger trg_brandtrack_brands_zz_arquivos
  after delete on public.brandtrack_brands
  for each row execute function public.tg_arquivos_do_dono_apagado('brandtrack_marcas');

-- ─── 3. Colunas que apontam para o R2 (gatilho da 0059) ─────────────────────
create trigger trg_property_media_05_arquivo_r2
  before insert or update of storage_path, property_id on public.property_media
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'projetos', 'property_id');
create trigger trg_property_media_zz_arquivo_r2_apagado
  after update of storage_path or delete on public.property_media
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'projetos', 'property_id');

create trigger trg_sports_properties_05_capa_r2
  before insert or update of public_cover_path on public.sports_properties
  for each row execute function public.tg_referencia_de_arquivo_r2('public_cover_path', 'projetos', 'id');
create trigger trg_sports_properties_zz_capa_r2_apagada
  after update of public_cover_path or delete on public.sports_properties
  for each row execute function public.tg_referencia_de_arquivo_r2('public_cover_path', 'projetos', 'id');

create trigger trg_asset_photos_05_arquivo_r2
  before insert or update of storage_path, asset_id on public.asset_photos
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'ativos', 'asset_id');
create trigger trg_asset_photos_zz_arquivo_r2_apagado
  after update of storage_path or delete on public.asset_photos
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'ativos', 'asset_id');

create trigger trg_sponsors_05_logo_r2
  before insert or update of logo_path on public.sponsors
  for each row execute function public.tg_referencia_de_arquivo_r2('logo_path', 'patrocinadores', 'id');
create trigger trg_sponsors_zz_logo_r2_apagado
  after update of logo_path or delete on public.sponsors
  for each row execute function public.tg_referencia_de_arquivo_r2('logo_path', 'patrocinadores', 'id');

create trigger trg_organizations_05_logo_r2
  before insert or update of logo_path on public.organizations
  for each row execute function public.tg_referencia_de_arquivo_r2('logo_path', 'marca', 'id');
create trigger trg_organizations_zz_logo_r2_apagado
  after update of logo_path or delete on public.organizations
  for each row execute function public.tg_referencia_de_arquivo_r2('logo_path', 'marca', 'id');

create trigger trg_organization_brand_assets_05_arquivo_r2
  before insert or update of storage_path, organization_id on public.organization_brand_assets
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'marca', 'organization_id');
create trigger trg_organization_brand_assets_zz_arquivo_r2_apagado
  after update of storage_path or delete on public.organization_brand_assets
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'marca', 'organization_id');

create trigger trg_brandtrack_brands_05_logo_r2
  before insert or update of logo_path on public.brandtrack_brands
  for each row execute function public.tg_referencia_de_arquivo_r2('logo_path', 'brandtrack_marcas', 'id');
create trigger trg_brandtrack_brands_zz_logo_r2_apagado
  after update of logo_path or delete on public.brandtrack_brands
  for each row execute function public.tg_referencia_de_arquivo_r2('logo_path', 'brandtrack_marcas', 'id');

-- ─── 4. Arquivos do media kit (só service_role) ─────────────────────────────
-- Uma linha por arquivo a assinar. `grupo`: capa, galeria, ativo ou
-- patrocinador; `item_id`: o projeto, a mídia, o ativo ou o patrocinador.
-- Do R2 vêm `versao` e `object_key`; do Storage antigo, `caminho_antigo`.
create or replace function public.media_kit_arquivos(_slug text)
returns table (grupo text, item_id uuid, versao text, object_key text, caminho_antigo text)
language sql
stable
security definer
set search_path = ''
as $$
  with projeto as (
    select p.id, p.organization_id, p.public_cover_path
      from public.sports_properties p
     where p.public_slug = _slug
       and public.is_property_published(p.id)
     limit 1
  ),
  referencias as (
    select 'capa'::text as grupo, pr.id as item_id, pr.public_cover_path as caminho,
           'projetos'::text as area, pr.id as dono, false as video
      from projeto pr
     where pr.public_cover_path is not null
    union all
    select * from (
      select 'galeria'::text, m.id, m.storage_path, 'projetos'::text, pr.id, m.media_type = 'video'
        from public.property_media m
        join projeto pr on pr.id = m.property_id
       where m.storage_path is not null
         and m.media_type in ('photo', 'foto', 'video')
         and not m.contains_minors
       order by m.position, m.created_at
       limit 100
    ) galeria
    union all
    select * from (
      -- Capa do ativo: a marcada, senão a primeira na ordem.
      select distinct on (aa.asset_id)
             'ativo'::text, aa.asset_id, ph.storage_path, 'ativos'::text, aa.asset_id, false
        from public.asset_allocations aa
        join projeto pr on pr.id = aa.property_id
        join public.asset_photos ph on ph.asset_id = aa.asset_id
       order by aa.asset_id, ph.is_cover desc, ph.position, ph.created_at
       limit 100
    ) ativos
    union all
    select * from (
      select 'patrocinador'::text, s.id, s.logo_path, 'patrocinadores'::text, s.id, false
        from public.sponsors s
        join projeto pr on pr.organization_id = s.organization_id
       where s.logo_path is not null
         and (
           exists (
             select 1 from public.contracts c
              where c.sponsor_id = s.id
                and c.property_id = pr.id
                and c.status in ('ativo', 'vencendo')
           )
           or exists (
             select 1
               from public.tier_sales ts
               join public.sponsorship_tiers t on t.id = ts.tier_id
              where ts.sponsor_id = s.id
                and t.property_id = pr.id
           )
         )
       order by s.name
       limit 100
    ) patrocinadores
  ),
  do_r2 as (
    select r.*, substr(r.caminho, 4)::uuid as arquivo_id
      from referencias r
     where r.caminho ~* '^r2:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  -- R2: foto só pelas versões; logo e vídeo pelo original. O arquivo tem de
  -- ser da área e do dono esperados e da organização do projeto.
  select r.grupo, r.item_id, f.versao, f.object_key, null::text
    from do_r2 r
    join projeto pr on true
    join public.stored_files o
      on o.id = r.arquivo_id
     and o.versao = 'original'
     and o.area = r.area
     and o.resource_id = r.dono
     and o.organization_id = pr.organization_id
     and o.status = 'enviado'
    join public.stored_files f
      on (f.id = o.id or f.original_id = o.id)
     and f.status = 'enviado'
   where case
           when r.grupo = 'patrocinador' or r.video then f.versao = 'original'
           else f.versao in ('miniatura', 'exibicao')
         end
  union all
  select r.grupo, r.item_id, null::text, null::text, r.caminho
    from referencias r
   where r.caminho not like 'r2:%';
$$;

comment on function public.media_kit_arquivos(text) is
  'Arquivos do media kit público (0062, BP-54.13, ADR-0018), só para a Edge Function media-kit: o que a página /p/:slug mostra de um projeto publicado, sem menores; do R2 só as versões da foto (nunca o original) e o original de logo e vídeo.';

revoke all on function public.media_kit_arquivos(text) from public, anon, authenticated;
grant execute on function public.media_kit_arquivos(text) to service_role;

-- ─── 5. Media kit sem foto marcada com menores ──────────────────────────────
alter policy property_media_public_read on public.property_media
  using (public.is_property_published(property_id) and not contains_minors);

insert into migrations.schema_migrations (version)
values ('0062_arquivos_publicos_no_r2');
