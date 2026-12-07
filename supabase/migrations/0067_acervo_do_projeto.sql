-- 0067_acervo_do_projeto.sql
--
-- BP-7.21: acervo do projeto compartilhado com as edições. Os arquivos fixos
-- de um projeto (logos, PDFs, PSD/AI, fontes, apresentações) passam a viver no
-- material do projeto raiz e a edição os lê dali, sem cópia.
--
-- Decisões:
--
--   1. `edition_media.kind` ganha `arquivo`: tudo que não é vídeo nem foto. A
--      mídia `arquivo` não tem versão gerada; fica `pronto` assim que o
--      original sobe (`statusDaMidiaAposEnvio`, midia-r2).
--   2. Nada muda na RLS: o acervo é mídia do projeto raiz (decisão 1 da 0049),
--      e quem é membro da organização já lê o raiz e as edições dele.
--   3. No histórico de armazenamento (0057), `arquivo` conta como `documento`,
--      junto dos `stored_files`: a lista de tipos de `storage_usage_daily` não
--      muda e a série antiga continua comparável.
--   4. No admin (0055), `arquivo` aparece como tipo próprio: o filtro da
--      lista de arquivos passa a aceitá-lo. Os totais por organização já
--      somavam tudo de `edition_media_objects`.

alter table public.edition_media drop constraint edition_media_kind_check;
alter table public.edition_media
  add constraint edition_media_kind_check check (kind in ('video', 'foto', 'arquivo'));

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
  with brutos as (
    select m.organization_id,
           case when m.kind = 'arquivo' then 'documento' else m.kind::text end as tipo,
           o.size_bytes as bytes
      from public.edition_media_objects o
      join public.edition_media m on m.id = o.media_id
     where o.status = 'enviado'
    union all
    select f.organization_id, 'documento', f.size_bytes
      from public.stored_files f
     where f.status = 'enviado'
  ),
  uso as (
    select b.organization_id, b.tipo, sum(b.bytes)::bigint as bytes, count(*)::integer as objetos
      from brutos b
     group by 1, 2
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
  'Histórico do armazenamento (0057, BP-54.07; 0067): grava em storage_usage_daily o uso enviado (D5) de cada organização no dia (Brasília), por tipo. Mídia `arquivo` do acervo conta como documento. Rodada diária pelo job registrar-uso-de-armazenamento do pg_cron; idempotente no mesmo dia.';

revoke all on function public.registrar_uso_de_armazenamento(date) from public, anon, authenticated, service_role;

-- Lista de arquivos do admin (0055): o filtro por tipo aceita `arquivo`.
-- Mesmo corpo da 0055; só a lista do filtro muda. `create or replace` mantém
-- as permissões (só a equipe da plataforma, por platform_staff_require()).
create or replace function public.admin_armazenamento_arquivos(
  _org_id     uuid,
  _filtros    jsonb default '{}'::jsonb,
  _ordem      text default 'mais_pesados',
  _pagina     integer default 1,
  _por_pagina integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _f      jsonb;
  _status text;
  _tipo   text;
  _total  bigint;
  _itens  jsonb;
begin
  perform public.platform_staff_require();

  _ordem := coalesce(_ordem, 'mais_pesados');
  if _ordem not in ('mais_pesados', 'mais_leves', 'recentes') then
    raise exception 'Ordem inválida: %', _ordem using errcode = '22023';
  end if;
  if _pagina is null or _pagina < 1 then
    raise exception 'A página começa em 1' using errcode = '22023';
  end if;
  if _por_pagina is null or _por_pagina < 1 or _por_pagina > 200 then
    raise exception 'Itens por página entre 1 e 200' using errcode = '22023';
  end if;

  _f := public.armazenamento_checar_filtros(_filtros, array[
    'projeto_id', 'edicao_id', 'pasta_id', 'tipo', 'formato', 'status', 'variante',
    'enviado_de', 'enviado_ate', 'min_bytes', 'max_bytes', 'arquivados', 'no_relatorio']);
  _tipo   := _f ->> 'tipo';
  _status := _f ->> 'status';
  if _tipo is not null and _tipo not in ('video', 'foto', 'arquivo') then
    raise exception 'tipo inválido: %', _tipo using errcode = '22023';
  end if;
  if _status is not null
     and _status not in ('aguardando_envio', 'enviando', 'enviado', 'processando', 'pronto', 'erro') then
    raise exception 'status inválido: %', _status using errcode = '22023';
  end if;

  if not exists (select 1 from public.organizations where id = _org_id) then
    return null;
  end if;

  with filtrados as (
    select a.*
      from public.armazenamento_arquivos_base(_org_id) a
     where (_f ->> 'projeto_id' is null or a.raiz_id = (_f ->> 'projeto_id')::uuid)
       and (_f ->> 'edicao_id' is null or a.property_id = (_f ->> 'edicao_id')::uuid)
       and (_f ->> 'pasta_id' is null or a.pasta_id = (_f ->> 'pasta_id')::uuid)
       and (_tipo is null or a.tipo = _tipo)
       and (_f ->> 'formato' is null or a.formato = _f ->> 'formato')
       and (_status is null or a.status = _status)
       and (_f ->> 'variante' is null or (_f ->> 'variante') = any (a.variantes))
       and (_f ->> 'enviado_de' is null
            or (a.enviado_em at time zone 'America/Sao_Paulo')::date >= (_f ->> 'enviado_de')::date)
       and (_f ->> 'enviado_ate' is null
            or (a.enviado_em at time zone 'America/Sao_Paulo')::date <= (_f ->> 'enviado_ate')::date)
       and (_f ->> 'min_bytes' is null or a.bytes >= (_f ->> 'min_bytes')::bigint)
       and (_f ->> 'max_bytes' is null or a.bytes <= (_f ->> 'max_bytes')::bigint)
       and (_f ->> 'arquivados' is null or a.arquivado = (_f ->> 'arquivados')::boolean)
       and (_f ->> 'no_relatorio' is null or a.no_relatorio = (_f ->> 'no_relatorio')::boolean)
  ),
  ordenados as (
    select f.*,
           row_number() over (order by
             case when _ordem = 'mais_pesados' then f.bytes end desc nulls last,
             case when _ordem = 'mais_leves' then f.bytes end asc nulls last,
             case when _ordem = 'recentes' then coalesce(f.enviado_em, f.criado_em) end desc nulls last,
             f.criado_em desc, f.media_id) as pos,
           count(*) over () as total
      from filtrados f
  )
  select coalesce(max(o.total), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'media_id', o.media_id,
           'property_id', o.property_id,
           'raiz_id', o.raiz_id,
           'projeto_numero', o.projeto_numero,
           'edicao_numero', o.edicao_numero,
           'pasta_id', o.pasta_id,
           'tipo', o.tipo,
           'formato', o.formato,
           'status', o.status,
           'bytes', o.bytes,
           'versoes', o.versoes,
           'variantes', to_jsonb(o.variantes),
           'declarado_bytes', o.declarado_bytes,
           'arquivado', o.arquivado,
           'no_relatorio', o.no_relatorio,
           'criado_em', o.criado_em,
           'enviado_em', o.enviado_em
         ) order by o.pos) filter (where o.pos > (_pagina - 1) * _por_pagina
                                      and o.pos <= _pagina * _por_pagina), '[]'::jsonb)
    into _total, _itens
    from ordenados o;

  return jsonb_build_object(
    'total', _total,
    'pagina', _pagina,
    'por_pagina', _por_pagina,
    'ordem', _ordem,
    'itens', _itens
  );
end;
$$;

comment on function public.admin_armazenamento_arquivos(uuid, jsonb, text, integer, integer) is
  'Arquivos (mídias) de uma organização no R2, filtrados e paginados no servidor (BP-54.02). Só métricas e ids: nunca nome, legenda, caminho nem URL. Equipe da plataforma. Tipo `arquivo` desde a 0067 (acervo, BP-7.21).';

insert into migrations.schema_migrations (version)
values ('0067_acervo_do_projeto');
