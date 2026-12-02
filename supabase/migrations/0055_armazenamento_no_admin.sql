-- 0055: métricas de armazenamento no /admin (BP-54.02, fase 1 do plano em
-- docs/architecture/plano-armazenamento-admin.md, regras em
-- docs/business/armazenamento.md, ADR-0017).
--
-- Funções da equipe da plataforma (superadmin e suporte, decisão D7):
--
--   admin_armazenamento_clientes(filtros)        uma linha por organização,
--                                                com totais, tipo e pendências.
--   admin_armazenamento_cliente(org)              resumo de uma organização:
--                                                tipo, formato, projeto/edição,
--                                                histograma, envios por mês.
--   admin_armazenamento_arquivos(org, filtros,    lista paginada no servidor
--                                ordem, pagina,   (mais pesados, mais leves,
--                                por_pagina)      recentes).
--
-- Decisões:
--
--   1. Só métricas e identificadores (D7, ADR-0008). Nenhuma função devolve
--      nome de projeto, edição, pasta ou arquivo, legenda, etiqueta, mensagem
--      de erro, caminho ou chave do objeto no R2, nem URL (D6). Nome só com
--      sessão de suporte (D-B, BP-54.17). O nome da ORGANIZAÇÃO sai, como em
--      admin_clientes: é cadastro do cliente, não dado de domínio.
--   2. Tamanho que conta (D5): `size_bytes` de objetos `enviado`. O tamanho de
--      um arquivo é a soma dos objetos dele (original e versões). Arquivados
--      contam, porque continuam ocupando o R2; aparecem também à parte.
--   3. Projeto e edição saem como número, além do id ("Projeto 3 › Edição
--      3.2"): projeto = ordem de criação entre os projetos raiz da organização;
--      edição = ordem de criação entre os descendentes daquele projeto. A
--      numeração é calculada na hora pela árvore atual de
--      `sports_properties.parent_property_id`; não é gravada, então muda se um
--      projeto anterior for excluído. Projeto fora de qualquer árvore com
--      raiz (cadeia com ciclo) fica sem número.
--   4. Filtros em `jsonb`, com chaves conferidas: chave desconhecida ou valor
--      fora do domínio dá erro 22023, para a tela não filtrar errado calada.
--   5. `revoke all ... from public, anon, authenticated` e `execute` só para
--      `authenticated`; a guarda é `platform_staff_require()`. Funções
--      auxiliares não têm `execute` para nenhum papel do cliente.

-- ─── Índices ────────────────────────────────────────────────────────────
create index if not exists edition_media_objects_org_status_idx
  on public.edition_media_objects (organization_id, status);
create index if not exists edition_media_org_created_idx
  on public.edition_media (organization_id, created_at desc);

-- ─── Auxiliar: chaves de filtro ─────────────────────────────────────────
create or replace function public.armazenamento_checar_filtros(_filtros jsonb, _permitidos text[])
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  _sobra text;
begin
  if _filtros is null or _filtros = 'null'::jsonb then
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(_filtros) <> 'object' then
    raise exception 'Filtros precisam ser um objeto.' using errcode = '22023';
  end if;
  select string_agg(k, ', ' order by k) into _sobra
    from jsonb_object_keys(_filtros) k
   where k <> all (_permitidos);
  if _sobra is not null then
    raise exception 'Filtro desconhecido: %', _sobra using errcode = '22023';
  end if;
  -- Valor nulo ou texto vazio vale como filtro ausente.
  return coalesce((
    select jsonb_object_agg(e.key, e.value)
      from jsonb_each(_filtros) e
     where e.value <> 'null'::jsonb and e.value <> '""'::jsonb
  ), '{}'::jsonb);
end;
$$;

comment on function public.armazenamento_checar_filtros(jsonb, text[]) is
  'Auxiliar das funções admin_armazenamento_* (0055): recusa chave fora da lista e descarta valor nulo ou vazio.';

-- ─── Auxiliar: numeração de projeto e edição ────────────────────────────
create or replace function public.armazenamento_numeracao(_org_id uuid)
returns table (
  property_id    uuid,
  raiz_id        uuid,
  projeto_numero integer,
  edicao_numero  integer
)
language sql
stable
set search_path = public
as $$
  with recursive raizes as (
    select p.id,
           row_number() over (order by p.created_at, p.id)::integer as n
      from public.sports_properties p
     where p.organization_id = _org_id
       and p.parent_property_id is null
  ),
  arvore as (
    select r.id, r.id as raiz, 0 as nivel
      from raizes r
    union all
    select c.id, a.raiz, a.nivel + 1
      from public.sports_properties c
      join arvore a on c.parent_property_id = a.id
     where c.organization_id = _org_id
       and a.nivel < 64
  ),
  edicoes as (
    select a.id,
           row_number() over (partition by a.raiz order by p.created_at, p.id)::integer as n
      from arvore a
      join public.sports_properties p on p.id = a.id
     where a.id <> a.raiz
  )
  select a.id, a.raiz, r.n, e.n
    from arvore a
    join raizes r on r.id = a.raiz
    left join edicoes e on e.id = a.id;
$$;

comment on function public.armazenamento_numeracao(uuid) is
  'Auxiliar das funções admin_armazenamento_* (0055): número do projeto raiz e da edição pela ordem de criação, na árvore atual. Nunca o nome.';

-- ─── Auxiliar: um arquivo (mídia) por linha, só métricas ────────────────
create or replace function public.armazenamento_arquivos_base(_org_id uuid)
returns table (
  media_id         uuid,
  property_id      uuid,
  raiz_id          uuid,
  projeto_numero   integer,
  edicao_numero    integer,
  pasta_id         uuid,
  tipo             text,
  formato          text,
  status           text,
  bytes            bigint,
  versoes          integer,
  variantes        text[],
  original_bytes   bigint,
  declarado_bytes  bigint,
  objetos_com_erro integer,
  envios_parados   integer,
  arquivado        boolean,
  no_relatorio     boolean,
  criado_em        timestamptz,
  enviado_em       timestamptz
)
language sql
stable
set search_path = public
as $$
  select
    m.id,
    m.property_id,
    n.raiz_id,
    n.projeto_numero,
    n.edicao_numero,
    m.folder_id,
    m.kind,
    m.mime_type,
    m.status,
    coalesce(o.bytes, 0),
    coalesce(o.versoes, 0),
    coalesce(o.variantes, '{}'::text[]),
    o.original_bytes,
    m.declared_size_bytes,
    coalesce(o.erros, 0),
    coalesce(o.parados, 0),
    m.archived_at is not null,
    m.in_report,
    m.created_at,
    o.enviado_em
  from public.edition_media m
  left join public.armazenamento_numeracao(_org_id) n on n.property_id = m.property_id
  left join lateral (
    select sum(x.size_bytes) filter (where x.status = 'enviado')::bigint as bytes,
           (count(*) filter (where x.status = 'enviado'))::integer as versoes,
           array_agg(x.variant order by x.variant) filter (where x.status = 'enviado') as variantes,
           max(x.size_bytes) filter (where x.status = 'enviado' and x.variant = 'original') as original_bytes,
           (count(*) filter (where x.status = 'erro'))::integer as erros,
           (count(*) filter (where x.status = 'enviando'
                               and x.created_at < now() - interval '24 hours'))::integer as parados,
           min(x.completed_at) filter (where x.status = 'enviado') as enviado_em
      from public.edition_media_objects x
     where x.media_id = m.id
  ) o on true
  where m.organization_id = _org_id;
$$;

comment on function public.armazenamento_arquivos_base(uuid) is
  'Auxiliar das funções admin_armazenamento_* (0055): uma linha por mídia da organização, com bytes enviados (D5) e números de projeto/edição. Sem nome, legenda, caminho nem URL.';

-- ─── Equipe da plataforma: todos os clientes ────────────────────────────
-- Filtros (todos opcionais): busca (nome do cliente), plano (id do plano),
-- status_cobranca (status da assinatura; 'sem_assinatura' para nenhuma),
-- tipo_cliente ('agencia' | 'marca'), min_bytes, max_bytes, com_erro
-- (boolean), sem_envio_dias (inteiro: nenhum envio concluído nesse prazo,
-- inclusive quem nunca enviou).
create or replace function public.admin_armazenamento_clientes(_filtros jsonb default '{}'::jsonb)
returns table (
  organization_id       uuid,
  name                  text,
  client_type           text,
  plan_id               text,
  plan_name             text,
  subscription_status   text,
  total_bytes           bigint,
  video_bytes           bigint,
  foto_bytes            bigint,
  arquivos              integer,
  objetos               integer,
  projetos_com_arquivos integer,
  ultimo_envio_em       timestamptz,
  arquivos_com_erro     integer,
  envios_parados        integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  _f        jsonb;
  _busca    text;
  _tipo     text;
  _com_erro boolean;
  _dias     integer;
  _min      bigint;
  _max      bigint;
begin
  perform public.platform_staff_require();

  _f := public.armazenamento_checar_filtros(_filtros, array[
    'busca', 'plano', 'status_cobranca', 'tipo_cliente', 'min_bytes', 'max_bytes',
    'com_erro', 'sem_envio_dias']);
  _busca    := lower(btrim(_f ->> 'busca'));
  _tipo     := _f ->> 'tipo_cliente';
  _com_erro := (_f ->> 'com_erro')::boolean;
  _dias     := (_f ->> 'sem_envio_dias')::integer;
  _min      := (_f ->> 'min_bytes')::bigint;
  _max      := (_f ->> 'max_bytes')::bigint;
  if _tipo is not null and _tipo not in ('agencia', 'marca') then
    raise exception 'tipo_cliente inválido: %', _tipo using errcode = '22023';
  end if;
  if _dias is not null and _dias < 0 then
    raise exception 'sem_envio_dias não pode ser negativo' using errcode = '22023';
  end if;

  return query
  with uso as (
    select m.organization_id,
           sum(x.size_bytes) filter (where x.status = 'enviado')::bigint as total,
           sum(x.size_bytes) filter (where x.status = 'enviado' and m.kind = 'video')::bigint as video,
           sum(x.size_bytes) filter (where x.status = 'enviado' and m.kind = 'foto')::bigint as foto,
           (count(distinct m.id) filter (where x.status = 'enviado'))::integer as arquivos,
           (count(x.id) filter (where x.status = 'enviado'))::integer as objetos,
           (count(distinct split_part(m.storage_prefix, '/', 2))
              filter (where x.status = 'enviado'))::integer as projetos,
           max(x.completed_at) filter (where x.status = 'enviado') as ultimo,
           (count(distinct m.id) filter (where m.status = 'erro' or x.status = 'erro'))::integer as erros,
           (count(x.id) filter (where x.status = 'enviando'
                                  and x.created_at < now() - interval '24 hours'))::integer as parados
      from public.edition_media m
      left join public.edition_media_objects x on x.media_id = m.id
     group by m.organization_id
  )
  select
    o.id,
    o.name,
    o.client_type,
    ap.id,
    ap.name,
    sub.status,
    coalesce(u.total, 0),
    coalesce(u.video, 0),
    coalesce(u.foto, 0),
    coalesce(u.arquivos, 0),
    coalesce(u.objetos, 0),
    coalesce(u.projetos, 0),
    u.ultimo,
    coalesce(u.erros, 0),
    coalesce(u.parados, 0)
  from public.organizations o
  left join uso u on u.organization_id = o.id
  left join lateral (
    select s.status
      from public.billing_subscriptions s
     where s.organization_id = o.id
     order by (s.status in ('incompleta', 'trialing', 'ativa', 'inadimplente')) desc, s.created_at desc
     limit 1
  ) sub on true
  left join lateral public.billing_access_plan(o.id) ap on true
  where (_busca is null or position(_busca in lower(o.name)) > 0)
    and (_f ->> 'plano' is null or ap.id = _f ->> 'plano')
    and (_f ->> 'status_cobranca' is null
         or (_f ->> 'status_cobranca' = 'sem_assinatura' and sub.status is null)
         or sub.status = _f ->> 'status_cobranca')
    and (_tipo is null or o.client_type = _tipo)
    and (_min is null or coalesce(u.total, 0) >= _min)
    and (_max is null or coalesce(u.total, 0) <= _max)
    and (_com_erro is null or (coalesce(u.erros, 0) + coalesce(u.parados, 0) > 0) = _com_erro)
    and (_dias is null or u.ultimo is null or u.ultimo < now() - make_interval(days => _dias))
  order by coalesce(u.total, 0) desc, o.name;
end;
$$;

comment on function public.admin_armazenamento_clientes(jsonb) is
  'Armazenamento no R2 por organização (BP-54.02): bytes enviados por tipo, arquivos, pendências e último envio. Só métricas. Equipe da plataforma (superadmin e suporte).';

-- ─── Equipe da plataforma: resumo de um cliente ─────────────────────────
-- Nulo quando a organização não existe.
create or replace function public.admin_armazenamento_cliente(_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _org public.organizations;
begin
  perform public.platform_staff_require();

  select * into _org from public.organizations where id = _org_id;
  if _org.id is null then
    return null;
  end if;

  return (
    with arq as materialized (select * from public.armazenamento_arquivos_base(_org_id)),
    env as materialized (select * from arq where versoes > 0)
    select jsonb_build_object(
      'organizacao', jsonb_build_object('id', _org.id, 'nome', _org.name, 'tipo_cliente', _org.client_type),
      'total_bytes', (select coalesce(sum(bytes), 0) from env),
      'arquivos', (select count(*) from env),
      'objetos', (select coalesce(sum(versoes), 0) from env),
      'tamanho_medio_bytes', (select round(avg(bytes))::bigint from env),
      'tamanho_mediano_bytes', (select percentile_disc(0.5) within group (order by bytes) from env),
      'maior_arquivo', (
        select jsonb_build_object(
                 'media_id', e.media_id, 'property_id', e.property_id,
                 'projeto_numero', e.projeto_numero, 'edicao_numero', e.edicao_numero,
                 'tipo', e.tipo, 'bytes', e.bytes)
          from env e order by e.bytes desc, e.media_id limit 1),
      'por_tipo', coalesce((
        select jsonb_agg(jsonb_build_object('tipo', t.tipo, 'bytes', t.bytes, 'arquivos', t.arquivos)
                         order by t.bytes desc, t.tipo)
          from (select tipo, sum(bytes)::bigint as bytes, count(*)::integer as arquivos
                  from env group by tipo) t), '[]'::jsonb),
      'por_formato', coalesce((
        select jsonb_agg(jsonb_build_object('formato', t.formato, 'bytes', t.bytes, 'arquivos', t.arquivos)
                         order by t.bytes desc, t.formato)
          from (select formato, sum(bytes)::bigint as bytes, count(*)::integer as arquivos
                  from env group by formato) t), '[]'::jsonb),
      'por_variante', coalesce((
        select jsonb_agg(jsonb_build_object('variante', t.variant, 'bytes', t.bytes, 'objetos', t.objetos)
                         order by t.bytes desc, t.variant)
          from (select x.variant, sum(x.size_bytes)::bigint as bytes, count(*)::integer as objetos
                  from public.edition_media_objects x
                 where x.organization_id = _org_id and x.status = 'enviado'
                 group by x.variant) t), '[]'::jsonb),
      -- Árvore projeto → edição: uma linha por projeto/edição com arquivo.
      'por_projeto', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'property_id', t.property_id, 'raiz_id', t.raiz_id,
                 'projeto_numero', t.projeto_numero, 'edicao_numero', t.edicao_numero,
                 'bytes', t.bytes, 'arquivos', t.arquivos)
                 order by t.projeto_numero nulls last, t.edicao_numero nulls first, t.property_id)
          from (select property_id, raiz_id, projeto_numero, edicao_numero,
                       sum(bytes)::bigint as bytes, count(*)::integer as arquivos
                  from env
                 group by property_id, raiz_id, projeto_numero, edicao_numero) t), '[]'::jsonb),
      'pendencias', (
        select jsonb_build_object(
                 'arquivos_com_erro', count(*) filter (where status = 'erro' or objetos_com_erro > 0),
                 'objetos_com_erro', coalesce(sum(objetos_com_erro), 0),
                 'envios_parados', coalesce(sum(envios_parados), 0),
                 'aguardando_envio', count(*) filter (where status = 'aguardando_envio'))
          from arq),
      'arquivados', (
        select jsonb_build_object('arquivos', count(*), 'bytes', coalesce(sum(bytes), 0))
          from env where arquivado),
      -- Tamanho informado pelo navegador diferente do original lido no R2:
      -- indica envio corrompido.
      'divergencia', (
        select jsonb_build_object(
                 'arquivos', count(*),
                 'declarado_bytes', coalesce(sum(declarado_bytes), 0),
                 'real_bytes', coalesce(sum(original_bytes), 0))
          from env
         where declarado_bytes is not null and original_bytes is not null
           and declarado_bytes <> original_bytes),
      'histograma', (
        select jsonb_agg(jsonb_build_object('faixa', f.faixa, 'arquivos', coalesce(c.arquivos, 0),
                                            'bytes', coalesce(c.bytes, 0))
                         order by f.ordem)
          from (values (1, 'ate_10mb'), (2, '10mb_100mb'), (3, '100mb_1gb'),
                       (4, '1gb_10gb'), (5, 'acima_10gb')) f(ordem, faixa)
          left join (
            select case
                     when bytes < 10000000 then 1
                     when bytes < 100000000 then 2
                     when bytes < 1000000000 then 3
                     when bytes < 10000000000 then 4
                     else 5
                   end as ordem,
                   count(*)::integer as arquivos, sum(bytes)::bigint as bytes
              from env group by 1
          ) c on c.ordem = f.ordem),
      -- Últimos 12 meses (inclusive o atual), pelo primeiro envio concluído do
      -- arquivo, no fuso de Brasília.
      'envios_por_mes', (
        select jsonb_agg(jsonb_build_object('mes', to_char(g.mes, 'YYYY-MM'),
                                            'arquivos', coalesce(c.arquivos, 0),
                                            'bytes', coalesce(c.bytes, 0))
                         order by g.mes)
          from generate_series(
                 date_trunc('month', (now() at time zone 'America/Sao_Paulo')) - interval '11 months',
                 date_trunc('month', (now() at time zone 'America/Sao_Paulo')),
                 interval '1 month') g(mes)
          left join (
            select date_trunc('month', enviado_em at time zone 'America/Sao_Paulo') as mes,
                   count(*)::integer as arquivos, sum(bytes)::bigint as bytes
              from env group by 1
          ) c on c.mes = g.mes)
    )
  );
end;
$$;

comment on function public.admin_armazenamento_cliente(uuid) is
  'Resumo do armazenamento no R2 de uma organização (BP-54.02): totais, tipo, formato, projeto/edição por número, pendências, arquivados, divergência, histograma e envios por mês. Só métricas e ids. Equipe da plataforma.';

-- ─── Equipe da plataforma: arquivos de um cliente, paginados ────────────
-- Filtros (todos opcionais): projeto_id (projeto raiz), edicao_id (projeto
-- ou edição em que a mídia está), pasta_id, tipo ('video' | 'foto'), formato
-- (MIME exato), status (da mídia), variante (tem objeto enviado nessa
-- variante), enviado_de / enviado_ate (data do primeiro envio concluído, em
-- Brasília, inclusive), min_bytes, max_bytes, arquivados (true = só
-- arquivados, false = só ativos), no_relatorio (boolean).
-- Ordem: 'mais_pesados' (padrão), 'mais_leves', 'recentes'.
-- Nulo quando a organização não existe.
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
  if _tipo is not null and _tipo not in ('video', 'foto') then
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
  'Arquivos (mídias) de uma organização no R2, filtrados e paginados no servidor (BP-54.02). Só métricas e ids: nunca nome, legenda, caminho nem URL. Equipe da plataforma.';

-- ─── Permissões ─────────────────────────────────────────────────────────
revoke all on function public.armazenamento_checar_filtros(jsonb, text[]) from public, anon, authenticated;
revoke all on function public.armazenamento_numeracao(uuid) from public, anon, authenticated;
revoke all on function public.armazenamento_arquivos_base(uuid) from public, anon, authenticated;
revoke all on function public.admin_armazenamento_clientes(jsonb) from public, anon, authenticated;
revoke all on function public.admin_armazenamento_cliente(uuid) from public, anon, authenticated;
revoke all on function public.admin_armazenamento_arquivos(uuid, jsonb, text, integer, integer)
  from public, anon, authenticated;

grant execute on function public.admin_armazenamento_clientes(jsonb) to authenticated;
grant execute on function public.admin_armazenamento_cliente(uuid) to authenticated;
grant execute on function public.admin_armazenamento_arquivos(uuid, jsonb, text, integer, integer)
  to authenticated;

insert into migrations.schema_migrations (version)
values ('0055_armazenamento_no_admin');
