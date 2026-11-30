-- 0054_segmentos_da_midia.sql
--
-- Segmentos do corte inteligente (BP-7.12, D6, seção 7.3 da BP-7): modelo de
-- dados dos trechos que a análise sugere em cada vídeo da edição e que a
-- organização revisa (BP-7.13). A classificação pela IA vem depois do spike
-- de corte (BP-7.11); aqui só o que ela e a revisão vão gravar e quem pode
-- ler e escrever.
--
--   1. edition_segments       um trecho de um vídeo: início/fim, categorias da
--                             lista base, nota, marcas vistas, motivo,
--                             qualidade técnica, situação da revisão.
--   2. organization_tags      etiquetas livres da organização (D6, item 4).
--   3. edition_segment_tags   etiquetas de cada trecho.
--
-- Decisões:
--
--   1. Lista base fixa (D6): oito categorias, iguais para todos os esportes e
--      organizações, validadas por `check` (como os módulos da 0036), não por
--      tabela editável. Um trecho tem uma ou mais categorias.
--   2. "Descartável" não se combina com outra categoria. Se um trecho
--      descartável ganha outra categoria, ele deixa de ser descartável: o
--      gatilho tira o `descartavel` da lista, em vez de recusar, porque é o
--      que a revisão quer dizer ao marcar outra categoria.
--   3. Descartar não apaga (D3): `status = 'descartado'` só esconde da
--      revisão. Sem DELETE físico de trecho nem de etiqueta (etiqueta se
--      arquiva). Tirar uma etiqueta de um trecho apaga só a ligação.
--   4. Quem cria trecho é o servidor (a análise, com service role). A
--      revisão altera tempos, categorias, situação e "contém menores". O que
--      a IA decidiu (nota, marcas, motivo, qualidade, origem) o cliente não
--      reescreve: sem `auth.uid()` (service role, migration, psql) o gatilho
--      deixa gravar.
--   5. A organização e a mídia vêm do vínculo, por gatilho, nunca do cliente:
--      o trecho herda a organização e o projeto do vídeo; a ligação herda a
--      do trecho e só aceita etiqueta da mesma organização (FK composta).
--      Nenhuma linha liga duas organizações; etiqueta nunca aparece para
--      outra organização (RNF3).
--   6. Escrita por módulo (padrão 7, crm ou operacional), como a 0049.
--      Leitura por membro. Sem acesso pelo portal do patrocinador (D11).
--   7. "Contém menores" é manual (a IA não estima idade).
--
-- Suposições (registradas em SCHEMA_NOTES.md): tempos em milissegundos;
-- marcas vistas como nomes (texto), porque a IA vê a marca, não o cadastro
-- de patrocinadores; qualidade técnica e nota de 0 a 100. Se o spike da
-- BP-7.11 pedir outra forma, uma migration nova ajusta.

-- ─── 1. Tabelas ─────────────────────────────────────────────────────────────
create table public.edition_segments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  property_id uuid not null,
  media_id uuid not null references public.edition_media (id) on delete cascade,
  start_ms integer not null,
  end_ms integer not null,
  categories text[] not null,
  status text not null default 'sugerido',
  score smallint,
  brands text[] not null default '{}',
  reason text,
  technical_quality smallint,
  origin text not null default 'ia',
  contains_minors boolean not null default false,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint edition_segments_tempo_check check (start_ms >= 0 and end_ms > start_ms),
  constraint edition_segments_categories_check check (
    cardinality(categories) between 1 and 8
    and categories <@ array[
      'lance_de_jogo', 'comemoracao', 'exposicao_de_marca', 'ativacao_de_patrocinio',
      'torcida_e_publico', 'entrevista_e_fala', 'bastidor', 'descartavel'
    ]::text[]
  ),
  constraint edition_segments_status_check check (status in ('sugerido', 'aprovado', 'descartado')),
  constraint edition_segments_score_check check (score is null or score between 0 and 100),
  constraint edition_segments_quality_check check (technical_quality is null or technical_quality between 0 and 100),
  constraint edition_segments_brands_check check (cardinality(brands) <= 20),
  constraint edition_segments_reason_check check (reason is null or length(reason) <= 500),
  constraint edition_segments_origin_check check (origin in ('ia', 'manual')),
  -- Projeto e organização do vídeo (FK composta: nada liga duas organizações).
  constraint edition_segments_property_fk foreign key (organization_id, property_id)
    references public.sports_properties (organization_id, id) on delete cascade
);

comment on table public.edition_segments is
  'Trechos sugeridos pela análise de um vídeo da edição e revisados pela organização (BP-7.12, D6). Descartar só esconde (D3).';
comment on column public.edition_segments.categories is
  'Uma ou mais categorias da lista base fixa (D6). "descartavel" não se combina com outra: o gatilho tira.';
comment on column public.edition_segments.brands is
  'Marcas vistas no trecho, como a IA as nomeou (texto, não cadastro de patrocinador).';

create index edition_segments_organization_id_idx on public.edition_segments (organization_id);
create index edition_segments_media_idx on public.edition_segments (media_id, start_ms);
create index edition_segments_property_idx on public.edition_segments (property_id, status);
create index edition_segments_categories_idx on public.edition_segments using gin (categories);

create table public.organization_tags (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organization_tags_org_id_key unique (organization_id, id),
  constraint organization_tags_name_check check (length(btrim(name)) between 1 and 40 and name = btrim(name))
);

comment on table public.organization_tags is
  'Etiquetas livres da organização para os trechos (D6). Só a organização dona as vê. Arquiva, não apaga.';

-- Nome não se repete entre as etiquetas ativas da organização (sem diferença
-- de maiúsculas).
create unique index organization_tags_nome_ativo_key
  on public.organization_tags (organization_id, lower(name))
  where archived_at is null;

create table public.edition_segment_tags (
  segment_id uuid not null references public.edition_segments (id) on delete cascade,
  tag_id uuid not null,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (segment_id, tag_id),
  -- A etiqueta é da mesma organização do trecho.
  constraint edition_segment_tags_tag_fk foreign key (organization_id, tag_id)
    references public.organization_tags (organization_id, id) on delete cascade
);

comment on table public.edition_segment_tags is
  'Etiquetas livres de cada trecho (D6). Organização vem do trecho; etiqueta só da mesma organização.';

create index edition_segment_tags_tag_idx on public.edition_segment_tags (tag_id);
create index edition_segment_tags_organization_id_idx on public.edition_segment_tags (organization_id);

-- ─── 2. Gatilhos ────────────────────────────────────────────────────────────
create or replace function public.tg_segmentos_regras()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _org uuid;
  _prop uuid;
  _kind text;
begin
  if tg_op = 'INSERT' then
    -- Trecho é criado pela análise (servidor), não pela tela.
    if _uid is not null then
      raise exception 'Os trechos são criados pela análise' using errcode = '42501';
    end if;
    select m.organization_id, m.property_id, m.kind into _org, _prop, _kind
      from public.edition_media m where m.id = new.media_id;
    if _org is null then
      raise exception 'Mídia não encontrada' using errcode = '23503';
    end if;
    if _kind <> 'video' then
      raise exception 'Só vídeo tem trechos' using errcode = '23514';
    end if;
    new.organization_id := _org;
    new.property_id := _prop;
  else
    if new.media_id is distinct from old.media_id
       or new.organization_id is distinct from old.organization_id
       or new.property_id is distinct from old.property_id then
      raise exception 'O trecho não muda de vídeo' using errcode = '23514';
    end if;
    if _uid is not null and (
         new.score is distinct from old.score
         or new.brands is distinct from old.brands
         or new.reason is distinct from old.reason
         or new.technical_quality is distinct from old.technical_quality
         or new.origin is distinct from old.origin
       )
    then
      raise exception 'Nota, marcas, motivo, qualidade e origem são gravados pela análise' using errcode = '42501';
    end if;
    -- Revisão: quem e quando, pelo banco.
    if _uid is not null and (
         new.status is distinct from old.status
         or new.categories is distinct from old.categories
         or new.start_ms is distinct from old.start_ms
         or new.end_ms is distinct from old.end_ms
         or new.contains_minors is distinct from old.contains_minors
       )
    then
      new.reviewed_by := _uid;
      new.reviewed_at := now();
    elsif _uid is not null then
      new.reviewed_by := old.reviewed_by;
      new.reviewed_at := old.reviewed_at;
    end if;
  end if;

  -- D6: "descartável" não se combina; outra categoria tira o descartável.
  -- Lista sem repetição, na ordem em que veio.
  new.categories := array(
    select c from unnest(new.categories) with ordinality as t(c, i)
     group by c order by min(i)
  );
  if 'descartavel' = any (new.categories) and cardinality(new.categories) > 1 then
    new.categories := array_remove(new.categories, 'descartavel');
  end if;
  if new.brands is not null then
    new.brands := array(
      select distinct on (lower(btrim(b))) btrim(b)
        from unnest(new.brands) as b
       where btrim(b) <> ''
    );
  end if;
  return new;
end;
$$;

revoke all on function public.tg_segmentos_regras() from public, anon, authenticated;
grant execute on function public.tg_segmentos_regras() to service_role;

comment on function public.tg_segmentos_regras() is
  'Segmentos (0054): criados só pelo servidor; organização e projeto do vídeo; campos da IA protegidos; revisão registrada; "descartavel" sai quando há outra categoria (D6).';

create or replace function public.tg_etiquetas_regras()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
begin
  new.name := btrim(new.name);
  if tg_op = 'INSERT' then
    new.created_by := coalesce(_uid, new.created_by);
    new.archived_at := case when new.archived_at is null then null else now() end;
  else
    if new.organization_id is distinct from old.organization_id then
      raise exception 'A etiqueta não muda de organização' using errcode = '23514';
    end if;
    new.created_by := old.created_by;
    if new.archived_at is not null and old.archived_at is null then
      new.archived_at := now();
    elsif new.archived_at is not null then
      new.archived_at := old.archived_at;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.tg_etiquetas_regras() from public, anon, authenticated;
grant execute on function public.tg_etiquetas_regras() to service_role;

create or replace function public.tg_etiquetas_do_trecho()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _org uuid;
begin
  select s.organization_id into _org from public.edition_segments s where s.id = new.segment_id;
  if _org is null then
    raise exception 'Trecho não encontrado' using errcode = '23503';
  end if;
  if exists (select 1 from public.organization_tags t where t.id = new.tag_id and t.archived_at is not null) then
    raise exception 'A etiqueta está arquivada' using errcode = '23514';
  end if;
  new.organization_id := _org;
  new.created_by := coalesce(auth.uid(), new.created_by);
  return new;
end;
$$;

revoke all on function public.tg_etiquetas_do_trecho() from public, anon, authenticated;
grant execute on function public.tg_etiquetas_do_trecho() to service_role;

comment on function public.tg_etiquetas_do_trecho() is
  'Segmentos (0054): a ligação herda a organização do trecho (a FK composta exige etiqueta da mesma organização) e recusa etiqueta arquivada.';

create trigger trg_edition_segments_10_regras
  before insert or update on public.edition_segments
  for each row execute function public.tg_segmentos_regras();
create trigger trg_edition_segments_updated_at
  before update on public.edition_segments
  for each row execute function public.update_updated_at_column();

create trigger trg_organization_tags_10_regras
  before insert or update on public.organization_tags
  for each row execute function public.tg_etiquetas_regras();
create trigger trg_organization_tags_updated_at
  before update on public.organization_tags
  for each row execute function public.update_updated_at_column();

create trigger trg_edition_segment_tags_10_vinculos
  before insert or update on public.edition_segment_tags
  for each row execute function public.tg_etiquetas_do_trecho();
create trigger trg_edition_segment_tags_updated_at
  before update on public.edition_segment_tags
  for each row execute function public.update_updated_at_column();

-- ─── 3. RLS ─────────────────────────────────────────────────────────────────
-- Padrão 7: leitura por membro; escrita por crm ou operacional. Trechos: só
-- UPDATE pela tela (a criação é do servidor). Etiquetas: criar e alterar
-- (arquivar). Ligações: criar e apagar. Sem DELETE de trecho nem de etiqueta.
alter table public.edition_segments enable row level security;
alter table public.organization_tags enable row level security;
alter table public.edition_segment_tags enable row level security;

create policy edition_segments_tenant_read on public.edition_segments
  for select to authenticated
  using (public.is_org_member(organization_id));
create policy edition_segments_module_update on public.edition_segments
  for update to authenticated
  using (
    public.can_access_module(auth.uid(), organization_id, 'crm', true)
    or public.can_access_module(auth.uid(), organization_id, 'operacional', true)
  )
  with check (
    public.can_access_module(auth.uid(), organization_id, 'crm', true)
    or public.can_access_module(auth.uid(), organization_id, 'operacional', true)
  );

create policy organization_tags_tenant_read on public.organization_tags
  for select to authenticated
  using (public.is_org_member(organization_id));
create policy organization_tags_module_insert on public.organization_tags
  for insert to authenticated
  with check (
    public.can_access_module(auth.uid(), organization_id, 'crm', true)
    or public.can_access_module(auth.uid(), organization_id, 'operacional', true)
  );
create policy organization_tags_module_update on public.organization_tags
  for update to authenticated
  using (
    public.can_access_module(auth.uid(), organization_id, 'crm', true)
    or public.can_access_module(auth.uid(), organization_id, 'operacional', true)
  )
  with check (
    public.can_access_module(auth.uid(), organization_id, 'crm', true)
    or public.can_access_module(auth.uid(), organization_id, 'operacional', true)
  );

create policy edition_segment_tags_tenant_read on public.edition_segment_tags
  for select to authenticated
  using (public.is_org_member(organization_id));
create policy edition_segment_tags_module_insert on public.edition_segment_tags
  for insert to authenticated
  with check (
    public.can_access_module(auth.uid(), organization_id, 'crm', true)
    or public.can_access_module(auth.uid(), organization_id, 'operacional', true)
  );
create policy edition_segment_tags_module_delete on public.edition_segment_tags
  for delete to authenticated
  using (
    public.can_access_module(auth.uid(), organization_id, 'crm', true)
    or public.can_access_module(auth.uid(), organization_id, 'operacional', true)
  );

-- Bloqueio de cobrança (formato da 0026).
create policy billing_access_restrictive on public.edition_segments
  as restrictive for all to authenticated
  using (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]))
  with check (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]));
create policy billing_access_restrictive on public.organization_tags
  as restrictive for all to authenticated
  using (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]))
  with check (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]));
create policy billing_access_restrictive on public.edition_segment_tags
  as restrictive for all to authenticated
  using (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]))
  with check (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]));

revoke all on public.edition_segments, public.organization_tags, public.edition_segment_tags from anon, authenticated;
grant select, update on public.edition_segments to authenticated;
grant select, insert, update on public.organization_tags to authenticated;
grant select, insert, delete on public.edition_segment_tags to authenticated;
grant all on public.edition_segments, public.organization_tags, public.edition_segment_tags to service_role;

insert into migrations.schema_migrations (version)
values ('0054_segmentos_da_midia');
