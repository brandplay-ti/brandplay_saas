-- 0064_migracao_storage_para_r2.sql
--
-- Migração dos arquivos que ainda estão no Supabase Storage para o R2
-- (BP-54.15, ADR-0017). Desde as 0059–0062 arquivo novo vai para o R2 e a
-- coluna de caminho guarda `r2:<stored_files.id>`; o que já existia continua
-- com o caminho antigo do bucket. Esta migration prepara o banco para a cópia,
-- que é feita pela Edge Function `migrar-storage-r2`
-- (runbook `docs/runbooks/migracao-storage-r2.md`).
--
-- Decisões:
--
--   1. A unidade da migração é a **referência**, não o objeto do bucket: o
--      que precisa mudar é a coluna que aponta para o arquivo, e é a linha
--      dela que diz a área e o dono no R2 (a mesma tabela das 0059–0062).
--      Cada linha que aponta para o Storage vira um item próprio, com um
--      arquivo próprio no R2. Se duas linhas apontavam para o mesmo objeto
--      (o logo da organização e a peça horizontal do kit, por exemplo), cada
--      uma ganha a sua cópia: o gatilho da 0059 apaga o arquivo quando a
--      referência muda, e um arquivo compartilhado sairia de baixo da outra.
--      Exceção: no BrandTrack a mídia e as detecções do mesmo projeto
--      compartilham o arquivo, porque o gatilho da 0061 foi feito para isso.
--   2. O dono vem da linha que referencia, nunca do caminho. Objeto que
--      nenhuma linha referencia fica listado como `sem_referencia`, para
--      decisão, e não é copiado. Única leitura do caminho: o PDF de contrato
--      gerado antes da 0060 (`<user>/<contrato>/contrato-<ts>.pdf`), que não
--      tinha coluna; o contrato vem do segundo segmento, a mesma regra da
--      policy do bucket (0007), e só o mais recente vira `contracts.pdf_path`
--      quando ela está vazia.
--   3. Referência sem dono (mídia do BrandTrack sem projeto) fica
--      `sem_dono`; referência a objeto que não existe no bucket fica
--      `sem_objeto`. As duas ficam listadas, sem cópia.
--   4. A troca da coluna só acontece se ela ainda tem o valor inventariado.
--      Se a tela trocou o arquivo durante a cópia, a cópia é descartada (a
--      chave vai para a fila de órfãos da 0053).
--   5. Nada é apagado do Storage aqui: isso é a BP-54.18, depois da
--      convivência.
--   6. O bucket `billing-receipts` (comprovantes da cobrança, 0025) não está
--      entre os 11 e fica fora: é dado da plataforma, sem área no R2.

-- ─── 1. Colunas migradas ────────────────────────────────────────────────────
-- Tabela, coluna, bucket antigo, área no R2 e coluna do dono. É também a lista
-- branca do `update` dinâmico do item 4.
create or replace function public.storage_r2_migracao_colunas()
returns table (tabela text, coluna text, bucket text, area text, dono text)
language sql
immutable
set search_path = ''
as $$
  values
    ('contracts',                       'file_path',         'contracts',            'contratos',         'id'),
    ('contracts',                       'pdf_path',          'contracts',            'contratos',         'id'),
    ('proposals',                       'pdf_path',          'proposals',            'propostas',         'id'),
    ('sponsor_documents',               'file_path',         'sponsor-documents',    'patrocinadores',    'sponsor_id'),
    ('sponsor_interactions',            'attachment_url',    'sponsor-interactions', 'patrocinadores',    'sponsor_id'),
    ('opportunity_comment_attachments', 'storage_path',      'opportunity-comments', 'oportunidades',     'opportunity_id'),
    ('delivery_attachments',            'storage_path',      'delivery-evidence',    'entregas',          'delivery_id'),
    ('property_checklist_items',        'evidence_path',     'delivery-evidence',    'checklist',         'id'),
    ('property_media',                  'storage_path',      'property-media',       'projetos',          'property_id'),
    ('sports_properties',               'public_cover_path', 'property-media',       'projetos',          'id'),
    ('asset_photos',                    'storage_path',      'asset-photos',         'ativos',            'asset_id'),
    ('sponsors',                        'logo_path',         'sponsor-logos',        'patrocinadores',    'id'),
    ('organizations',                   'logo_path',         'org-logos',            'marca',             'id'),
    ('organization_brand_assets',       'storage_path',      'org-logos',            'marca',             'organization_id'),
    ('brandtrack_brands',               'logo_path',         'sponsor-logos',        'brandtrack_marcas', 'id'),
    -- BrandTrack: inventariado à parte (item 1, exceção), dono = projeto da mídia.
    ('brandtrack_media',                'storage_path',      'brandtrack-media',     'brandtrack',        'event_id'),
    ('brandtrack_detections',           'evidence_path',     'brandtrack-media',     'brandtrack',        'media_id')
$$;

revoke all on function public.storage_r2_migracao_colunas() from public, anon, authenticated;
grant execute on function public.storage_r2_migracao_colunas() to service_role;

comment on function public.storage_r2_migracao_colunas() is
  'Migração do Storage para o R2 (0064, BP-54.15): colunas que apontam para os buckets antigos, com área e dono no R2.';

-- Os 11 buckets antigos (0007).
create or replace function public.storage_r2_migracao_buckets()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['contracts', 'proposals', 'sponsor-documents', 'sponsor-interactions', 'opportunity-comments',
               'delivery-evidence', 'brandtrack-media', 'property-media', 'asset-photos', 'sponsor-logos', 'org-logos']
$$;

revoke all on function public.storage_r2_migracao_buckets() from public, anon, authenticated;
grant execute on function public.storage_r2_migracao_buckets() to service_role;

-- Caminho do objeto a partir do valor da coluna. Quase sempre é o caminho
-- puro; valor herdado como URL do Storage (`/storage/v1/object/<tipo>/<bucket>/<caminho>`)
-- vira o caminho. Outro formato volta como está e, sem objeto, fica `sem_objeto`.
create or replace function public.storage_r2_caminho_antigo(_valor text, _bucket text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when _valor ~ '^https?://' then coalesce(
      (regexp_match(
        split_part(_valor, '?', 1),
        '/storage/v1/object/(?:public|sign|authenticated)/' || regexp_replace(_bucket, '([.-])', '\\\1', 'g') || '/(.+)$'
      ))[1],
      _valor)
    else ltrim(_valor, '/')
  end
$$;

revoke all on function public.storage_r2_caminho_antigo(text, text) from public, anon, authenticated;
grant execute on function public.storage_r2_caminho_antigo(text, text) to service_role;

-- ─── 2. Itens da migração ───────────────────────────────────────────────────
-- Dado da plataforma, não de uma organização: sem `organization_id` (a
-- organização sai do arquivo no R2, pelo dono), sem policy, só service_role.
create table public.storage_r2_migracao (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  caminho text not null,
  -- Identifica a referência: `<tabela>:<coluna>:<id>`; no BrandTrack,
  -- `brandtrack:<projeto>`; objeto sem referência, `-`.
  grupo text not null,
  area text,
  resource_id uuid,
  -- [{ tabela, coluna, id, valor }]: as linhas que passam a `r2:<id>` e o
  -- valor que cada uma tinha no inventário.
  referencias jsonb not null default '[]'::jsonb,
  situacao text not null default 'pendente',
  tamanho_bytes bigint,
  mime_type text,
  criado_por uuid,
  stored_file_id uuid references public.stored_files (id) on delete set null,
  -- Partes já copiadas do multipart: [{ numero, etag, bytes }].
  partes jsonb not null default '[]'::jsonb,
  tentativas integer not null default 0,
  ultimo_erro text,
  inventariado_em timestamptz not null default now(),
  migrado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint storage_r2_migracao_unica unique (bucket, caminho, grupo),
  constraint storage_r2_migracao_bucket_check check (bucket = any (public.storage_r2_migracao_buckets())),
  constraint storage_r2_migracao_situacao_check check (situacao in (
    'pendente', 'copiando', 'migrado', 'descartado', 'erro', 'sem_dono', 'sem_objeto', 'sem_referencia'
  )),
  constraint storage_r2_migracao_referencias_check check (jsonb_typeof(referencias) = 'array'),
  constraint storage_r2_migracao_partes_check check (jsonb_typeof(partes) = 'array'),
  constraint storage_r2_migracao_tentativas_check check (tentativas >= 0),
  constraint storage_r2_migracao_erro_check check (ultimo_erro is null or length(ultimo_erro) <= 500)
);

comment on table public.storage_r2_migracao is
  'Migração do Storage para o R2 (0064, BP-54.15): um item por referência a arquivo antigo. Só service_role; a Edge Function migrar-storage-r2 copia e o storage_r2_migracao_concluir troca a coluna.';

create index storage_r2_migracao_fila_idx on public.storage_r2_migracao (situacao, created_at);

alter table public.storage_r2_migracao enable row level security;
revoke all on table public.storage_r2_migracao from public, anon, authenticated;
grant select, update on table public.storage_r2_migracao to service_role;

create trigger trg_storage_r2_migracao_updated_at
  before update on public.storage_r2_migracao
  for each row execute function public.update_updated_at_column();

-- Token da chamada à Edge Function, como na limpeza do R2 (0053). Quem opera
-- a migração lê o token pelo banco; ninguém da API lê nem escreve.
create table public.storage_r2_migracao_config (
  id boolean primary key default true,
  token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint storage_r2_migracao_config_uma_linha check (id),
  constraint storage_r2_migracao_config_token_check check (length(token) >= 32)
);

comment on table public.storage_r2_migracao_config is
  'Migração do Storage para o R2 (0064): token da chamada à Edge Function migrar-storage-r2. Só service_role lê.';

alter table public.storage_r2_migracao_config enable row level security;
revoke all on table public.storage_r2_migracao_config from public, anon, authenticated, service_role;
grant select on table public.storage_r2_migracao_config to service_role;

create trigger trg_storage_r2_migracao_config_updated_at
  before update on public.storage_r2_migracao_config
  for each row execute function public.update_updated_at_column();

insert into public.storage_r2_migracao_config default values;

-- ─── 3. Troca das colunas ───────────────────────────────────────────────────
-- Depois da cópia: cada referência que ainda tem o valor inventariado passa a
-- `r2:<arquivo>`. Os gatilhos das 0059–0062 conferem área e dono. Se nenhuma
-- referência sobrou (a tela trocou o arquivo durante a cópia), o arquivo
-- copiado é apagado e o item fica `descartado`.
create or replace function public.storage_r2_migracao_concluir(_item uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  _i public.storage_r2_migracao;
  _ref jsonb;
  _valor_r2 text;
  _trocadas integer := 0;
  _n integer;
begin
  select * into _i from public.storage_r2_migracao where id = _item for update;
  if not found then
    raise exception 'Item da migração não encontrado' using errcode = 'P0002';
  end if;
  if _i.situacao = 'migrado' then
    return 'migrado';
  end if;
  if _i.stored_file_id is null or not exists (
    select 1 from public.stored_files f where f.id = _i.stored_file_id and f.status = 'enviado'
  ) then
    raise exception 'O arquivo do item ainda não foi copiado' using errcode = '55000';
  end if;

  _valor_r2 := 'r2:' || _i.stored_file_id;
  for _ref in select * from jsonb_array_elements(_i.referencias) loop
    if not exists (
      select 1 from public.storage_r2_migracao_colunas() c
       where c.tabela = _ref ->> 'tabela' and c.coluna = _ref ->> 'coluna' and c.bucket = _i.bucket
    ) then
      raise exception 'Coluna fora da migração' using errcode = '42501';
    end if;
    execute format('update public.%I set %I = $1 where id = $2 and %I is not distinct from $3',
                   _ref ->> 'tabela', _ref ->> 'coluna', _ref ->> 'coluna')
      using _valor_r2, (_ref ->> 'id')::uuid, _ref ->> 'valor';
    get diagnostics _n = row_count;
    if _n = 0 then
      -- Já trocada numa execução anterior (item reaberto pelo inventário).
      execute format('select count(*) from public.%I where id = $1 and %I = $2', _ref ->> 'tabela', _ref ->> 'coluna')
        into _n using (_ref ->> 'id')::uuid, _valor_r2;
    end if;
    _trocadas := _trocadas + _n;
  end loop;

  if _trocadas = 0 then
    -- Ninguém mais aponta para o caminho antigo: a cópia sobra.
    delete from public.stored_files where id = _i.stored_file_id;
    update public.storage_r2_migracao
       set situacao = 'descartado', ultimo_erro = null
     where id = _item;
    return 'descartado';
  end if;

  update public.storage_r2_migracao
     set situacao = 'migrado', migrado_em = now(), ultimo_erro = null
   where id = _item;
  return 'migrado';
end;
$$;

revoke all on function public.storage_r2_migracao_concluir(uuid) from public, anon, authenticated;
grant execute on function public.storage_r2_migracao_concluir(uuid) to service_role;

comment on function public.storage_r2_migracao_concluir(uuid) is
  'Migração do Storage para o R2 (0064): troca para r2:<id> as referências do item que ainda têm o valor inventariado; sem nenhuma, descarta a cópia.';

-- ─── 4. Inventário ──────────────────────────────────────────────────────────
-- Reexecutável: cria os itens novos e atualiza os que ainda não começaram.
-- Item que deixou de ter referência antes de começar fica `descartado`; o
-- que já foi migrado e ganhou referência nova ao caminho antigo (backup
-- restaurado, por exemplo) troca na hora. Devolve a contagem por situação.
create or replace function public.storage_r2_migracao_inventariar()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  _inicio timestamptz := clock_timestamp();
  _c record;
  _item uuid;
  _resultado jsonb;
begin
  -- Uma execução por vez.
  perform pg_advisory_xact_lock(hashtext('storage_r2_migracao_inventariar'));

  -- 4.1 Referências comuns: um item por linha.
  for _c in
    select * from public.storage_r2_migracao_colunas() c where c.area <> 'brandtrack'
  loop
    execute format($q$
      insert into public.storage_r2_migracao as m
        (bucket, caminho, grupo, area, resource_id, referencias, situacao, tamanho_bytes, mime_type, criado_por, inventariado_em)
      select %1$L, x.caminho, %2$L || x.id, %3$L, x.dono,
             jsonb_build_array(jsonb_build_object('tabela', %4$L, 'coluna', %5$L, 'id', x.id, 'valor', x.valor)),
             case when x.dono is null then 'sem_dono' when so.id is null then 'sem_objeto' else 'pendente' end,
             (so.metadata ->> 'size')::bigint, so.metadata ->> 'mimetype', so.owner, $1
        from (
          select t.id, t.%5$I as valor, public.storage_r2_caminho_antigo(t.%5$I, %1$L) as caminho, t.%6$I as dono
            from public.%4$I t
           where t.%5$I is not null and t.%5$I <> '' and t.%5$I not like 'r2:%%'
        ) x
        left join storage.objects so on so.bucket_id = %1$L and so.name = x.caminho
      on conflict (bucket, caminho, grupo) do update
        set referencias = excluded.referencias,
            area = excluded.area,
            resource_id = excluded.resource_id,
            tamanho_bytes = excluded.tamanho_bytes,
            mime_type = excluded.mime_type,
            criado_por = excluded.criado_por,
            situacao = case when m.situacao in ('pendente', 'sem_dono', 'sem_objeto', 'descartado')
                            then excluded.situacao else m.situacao end,
            inventariado_em = excluded.inventariado_em
    $q$, _c.bucket, _c.tabela || ':' || _c.coluna || ':', _c.area, _c.tabela, _c.coluna, _c.dono)
    using _inicio;
  end loop;

  -- 4.2 BrandTrack: a mídia e as detecções do mesmo projeto com o mesmo
  -- caminho compartilham o arquivo (0061). Dono = projeto da mídia.
  insert into public.storage_r2_migracao as m
    (bucket, caminho, grupo, area, resource_id, referencias, situacao, tamanho_bytes, mime_type, criado_por, inventariado_em)
  select 'brandtrack-media', r.caminho, 'brandtrack:' || coalesce(r.dono::text, 'sem-projeto'), 'brandtrack', r.dono,
         jsonb_agg(jsonb_build_object('tabela', r.tabela, 'coluna', r.coluna, 'id', r.id, 'valor', r.valor)
                   order by r.tabela desc, r.id),
         case when r.dono is null then 'sem_dono' when min(so.id::text) is null then 'sem_objeto' else 'pendente' end,
         max((so.metadata ->> 'size')::bigint), max(so.metadata ->> 'mimetype'), (array_agg(so.owner))[1], _inicio
    from (
      select bm.id, 'brandtrack_media' as tabela, 'storage_path' as coluna, bm.storage_path as valor,
             public.storage_r2_caminho_antigo(bm.storage_path, 'brandtrack-media') as caminho, bm.event_id as dono
        from public.brandtrack_media bm
       where bm.storage_path is not null and bm.storage_path <> '' and bm.storage_path not like 'r2:%'
      union all
      select d.id, 'brandtrack_detections', 'evidence_path', d.evidence_path,
             public.storage_r2_caminho_antigo(d.evidence_path, 'brandtrack-media'), bm.event_id
        from public.brandtrack_detections d
        join public.brandtrack_media bm on bm.id = d.media_id
       where d.evidence_path is not null and d.evidence_path <> '' and d.evidence_path not like 'r2:%'
    ) r
    left join storage.objects so on so.bucket_id = 'brandtrack-media' and so.name = r.caminho
   group by r.caminho, r.dono
  on conflict (bucket, caminho, grupo) do update
    set referencias = excluded.referencias,
        tamanho_bytes = excluded.tamanho_bytes,
        mime_type = excluded.mime_type,
        criado_por = excluded.criado_por,
        situacao = case when m.situacao in ('pendente', 'sem_dono', 'sem_objeto', 'descartado')
                        then excluded.situacao else m.situacao end,
        inventariado_em = excluded.inventariado_em;

  -- 4.3 PDF de contrato gerado antes da 0060, sem coluna (item 2): o mais
  -- recente de cada contrato com `pdf_path` vazio.
  insert into public.storage_r2_migracao as m
    (bucket, caminho, grupo, area, resource_id, referencias, situacao, tamanho_bytes, mime_type, criado_por, inventariado_em)
  select distinct on (c.id)
         'contracts', so.name, 'contracts:pdf_path:' || c.id, 'contratos', c.id,
         jsonb_build_array(jsonb_build_object('tabela', 'contracts', 'coluna', 'pdf_path', 'id', c.id, 'valor', null)),
         'pendente', (so.metadata ->> 'size')::bigint, so.metadata ->> 'mimetype', so.owner, _inicio
    from storage.objects so
    join public.contracts c on c.id = public.safe_uuid(split_part(so.name, '/', 2))
   where so.bucket_id = 'contracts'
     and so.name ~ '^[^/]+/[0-9a-fA-F-]{36}/contrato-[^/]*\.pdf$'
     and c.pdf_path is null
   order by c.id, so.created_at desc, so.name desc
  on conflict (bucket, caminho, grupo) do update
    set referencias = excluded.referencias,
        tamanho_bytes = excluded.tamanho_bytes,
        situacao = case when m.situacao in ('pendente', 'descartado') then excluded.situacao else m.situacao end,
        inventariado_em = excluded.inventariado_em;

  -- 4.4 Itens que não começaram e não apareceram de novo: a referência foi
  -- trocada ou apagada antes da cópia.
  update public.storage_r2_migracao
     set situacao = 'descartado'
   where grupo <> '-'
     and inventariado_em < _inicio
     and situacao in ('pendente', 'sem_dono', 'sem_objeto');

  -- 4.5 Item já migrado que voltou a ter referência ao caminho antigo.
  for _item in
    select m.id from public.storage_r2_migracao m
     where m.situacao = 'migrado' and m.inventariado_em = _inicio and m.stored_file_id is not null
  loop
    update public.storage_r2_migracao set situacao = 'copiando' where id = _item;
    perform public.storage_r2_migracao_concluir(_item);
  end loop;

  -- 4.6 Objetos dos 11 buckets que nenhuma referência aponta.
  insert into public.storage_r2_migracao as m
    (bucket, caminho, grupo, situacao, tamanho_bytes, mime_type, criado_por, inventariado_em)
  select so.bucket_id, so.name, '-', 'sem_referencia', (so.metadata ->> 'size')::bigint, so.metadata ->> 'mimetype', so.owner, _inicio
    from storage.objects so
   where so.bucket_id = any (public.storage_r2_migracao_buckets())
     and so.name !~ '(^|/)\.emptyFolderPlaceholder$'
     and not exists (
       select 1 from public.storage_r2_migracao i
        where i.bucket = so.bucket_id and i.caminho = so.name and i.grupo <> '-'
     )
  on conflict (bucket, caminho, grupo) do update
    set tamanho_bytes = excluded.tamanho_bytes, inventariado_em = excluded.inventariado_em;

  -- Objeto que passou a ter referência, ou que saiu do bucket, deixa a lista.
  delete from public.storage_r2_migracao i
   where i.grupo = '-'
     and (i.inventariado_em < _inicio
          or exists (select 1 from public.storage_r2_migracao o
                      where o.bucket = i.bucket and o.caminho = i.caminho and o.grupo <> '-'));

  select coalesce(jsonb_object_agg(situacao, n), '{}'::jsonb) into _resultado
    from (select situacao, count(*) as n from public.storage_r2_migracao group by situacao) s;
  return _resultado;
end;
$$;

revoke all on function public.storage_r2_migracao_inventariar() from public, anon, authenticated;
grant execute on function public.storage_r2_migracao_inventariar() to service_role;

comment on function public.storage_r2_migracao_inventariar() is
  'Migração do Storage para o R2 (0064, BP-54.15): lista as referências aos 11 buckets antigos e os objetos sem referência. Reexecutável.';

-- ─── 5. Reabrir os itens com erro ───────────────────────────────────────────
create or replace function public.storage_r2_migracao_reabrir()
returns integer
language sql
security definer
set search_path = ''
as $$
  with reabertos as (
    update public.storage_r2_migracao
       set situacao = case when stored_file_id is null then 'pendente' else 'copiando' end, tentativas = 0
     where situacao = 'erro'
    returning 1
  )
  select count(*)::integer from reabertos
$$;

revoke all on function public.storage_r2_migracao_reabrir() from public, anon, authenticated;
grant execute on function public.storage_r2_migracao_reabrir() to service_role;

comment on function public.storage_r2_migracao_reabrir() is
  'Migração do Storage para o R2 (0064): volta para a fila os itens que esgotaram as tentativas.';

-- ─── 6. Desfazer ────────────────────────────────────────────────────────────
-- Rollback sem restaurar backup: cada coluna que ainda aponta para a cópia
-- volta ao caminho antigo (o Storage não perdeu nada até a BP-54.18), e o
-- gatilho da 0059 manda a cópia para a fila de órfãos. A coluna que a tela já
-- trocou depois da migração fica como está. Só pelo banco, por quem opera.
create or replace function public.storage_r2_migracao_desfazer()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  _i public.storage_r2_migracao;
  _ref jsonb;
  _n integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext('storage_r2_migracao_inventariar'));
  for _i in
    select * from public.storage_r2_migracao where situacao = 'migrado' and stored_file_id is not null for update
  loop
    for _ref in select * from jsonb_array_elements(_i.referencias) loop
      if not exists (
        select 1 from public.storage_r2_migracao_colunas() c
         where c.tabela = _ref ->> 'tabela' and c.coluna = _ref ->> 'coluna' and c.bucket = _i.bucket
      ) then
        raise exception 'Coluna fora da migração' using errcode = '42501';
      end if;
      execute format('update public.%I set %I = $1 where id = $2 and %I = $3',
                     _ref ->> 'tabela', _ref ->> 'coluna', _ref ->> 'coluna')
        using _ref ->> 'valor', (_ref ->> 'id')::uuid, 'r2:' || _i.stored_file_id;
    end loop;
    -- A cópia sai mesmo se nenhuma coluna apontava mais para ela.
    delete from public.stored_files where id = _i.stored_file_id;
    update public.storage_r2_migracao
       set situacao = 'pendente', stored_file_id = null, partes = '[]'::jsonb, tentativas = 0,
           migrado_em = null, ultimo_erro = null
     where id = _i.id;
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

revoke all on function public.storage_r2_migracao_desfazer() from public, anon, authenticated;
grant execute on function public.storage_r2_migracao_desfazer() to service_role;

comment on function public.storage_r2_migracao_desfazer() is
  'Migração do Storage para o R2 (0064): devolve as colunas migradas ao caminho antigo e manda as cópias para a fila de órfãos. Rollback só pelo banco.';

insert into migrations.schema_migrations (version)
values ('0064_migracao_storage_para_r2');
