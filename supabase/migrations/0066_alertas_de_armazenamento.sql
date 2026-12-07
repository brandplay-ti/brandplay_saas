-- 0066_alertas_de_armazenamento.sql
--
-- Alertas de armazenamento na Visão geral do /admin (BP-54.20, fase 4 do
-- plano em docs/architecture/plano-armazenamento-admin.md). Depende da 0065
-- (limite de 100 GB por plano).
--
-- Decisões:
--
--   1. Uma função, `admin_armazenamento_alertas(_percentual)`, devolve as
--      organizações que pedem atenção:
--        - perto do limite: uso >= `_percentual` do teto do plano (padrão 80%,
--          o mesmo padrão de alerta da IA, ADR-0016);
--        - com envio com erro (mídia ou arquivo em `erro`);
--        - com envio parado (objeto em `enviando` há mais de 24 horas, o mesmo
--          critério da 0055).
--   2. O uso é o da 0065 (`billing_armazenamento_usado`: mídia da edição e
--      demais arquivos, com versões e arquivados), não só a mídia: é o número
--      que bloqueia o cliente. O teto é o do plano com acesso
--      (`billing_access_plan`, como na 0055); sem plano ou sem teto, a linha
--      só aparece por erro ou envio parado.
--   3. Só métricas e cadastro (D7, ADR-0008): nome da organização e do plano,
--      bytes e contagens. Nenhum nome de arquivo, projeto ou mensagem de erro.
--   4. Equipe da plataforma (`platform_staff_require()`), como as demais
--      `admin_armazenamento_*`. A tela que mostra é a do superadmin.

create or replace function public.admin_armazenamento_alertas(_percentual integer default 80)
returns table (
  organization_id   uuid,
  name              text,
  plan_name         text,
  uso_bytes         bigint,
  limite_bytes      bigint,
  percentual        numeric,
  arquivos_com_erro integer,
  envios_parados    integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public.platform_staff_require();

  if _percentual is null or _percentual < 1 or _percentual > 100 then
    raise exception 'percentual deve ficar entre 1 e 100' using errcode = '22023';
  end if;

  return query
  with uso as (
    select x.organization_id, sum(x.size_bytes)::bigint as bytes
      from (
        select o.organization_id, o.size_bytes from public.edition_media_objects o where o.status = 'enviado'
        union all
        select f.organization_id, f.size_bytes from public.stored_files f where f.status = 'enviado'
      ) x
     group by x.organization_id
  ),
  erros as (
    select y.organization_id, count(*)::integer as qtd
      from (
        select distinct m.organization_id, m.id
          from public.edition_media m
          left join public.edition_media_objects o on o.media_id = m.id
         where m.status = 'erro' or o.status = 'erro'
        union all
        select f.organization_id, f.id from public.stored_files f where f.status = 'erro'
      ) y
     group by y.organization_id
  ),
  parados as (
    select z.organization_id, count(*)::integer as qtd
      from (
        select o.organization_id from public.edition_media_objects o
         where o.status = 'enviando' and o.created_at < now() - interval '24 hours'
        union all
        select f.organization_id from public.stored_files f
         where f.status = 'enviando' and f.created_at < now() - interval '24 hours'
      ) z
     group by z.organization_id
  ),
  linhas as (
    select org.id                         as organization_id,
           org.name                       as name,
           ap.name                        as plan_name,
           coalesce(u.bytes, 0)           as uso_bytes,
           ap.max_storage_bytes           as limite_bytes,
           case when ap.max_storage_bytes > 0
                then round(coalesce(u.bytes, 0) * 100.0 / ap.max_storage_bytes, 1)
           end                            as percentual,
           coalesce(e.qtd, 0)             as arquivos_com_erro,
           coalesce(p.qtd, 0)             as envios_parados
      from public.organizations org
      left join uso u on u.organization_id = org.id
      left join erros e on e.organization_id = org.id
      left join parados p on p.organization_id = org.id
      left join lateral public.billing_access_plan(org.id) ap on true
  )
  select l.organization_id, l.name, l.plan_name, l.uso_bytes, l.limite_bytes, l.percentual,
         l.arquivos_com_erro, l.envios_parados
    from linhas l
   where l.percentual >= _percentual
      or l.arquivos_com_erro > 0
      or l.envios_parados > 0
   order by l.percentual desc nulls last, l.arquivos_com_erro + l.envios_parados desc, l.name;
end;
$$;

revoke all on function public.admin_armazenamento_alertas(integer) from public, anon, authenticated;
grant execute on function public.admin_armazenamento_alertas(integer) to authenticated;

comment on function public.admin_armazenamento_alertas(integer) is
  'Alertas de armazenamento (BP-54.20): organizações a partir de _percentual do teto do plano, com envio com erro ou parado há mais de 24 horas. Só métricas. Equipe da plataforma.';

insert into migrations.schema_migrations (version)
values ('0066_alertas_de_armazenamento');
