-- 0058_evolucao_e_custo_do_armazenamento.sql
--
-- Crescimento no mês, evolução em 12 meses e custo estimado do armazenamento
-- no R2 (BP-54.08, fase 2 do `docs/architecture/plano-armazenamento-admin.md`).
--
--   storage_settings                       preço do GB-mês (linha única)
--   admin_armazenamento_definir_preco      superadmin define o preço, auditado
--   admin_armazenamento_evolucao           série mensal, crescimento e custo
--
-- Decisões:
--
--   1. A fonte é o histórico diário da 0057. O valor de um mês é o do último
--      dia registrado nele; mês sem registro sai com `bytes` nulo, para o
--      gráfico mostrar o buraco em vez de inventar zero.
--   2. Crescimento no mês = último registro − último registro antes do mês
--      (Brasília). Se o histórico começou neste mês, a base é o primeiro
--      registro do mês.
--   3. Custo estimado = GB atuais (decimal, 10^9 bytes, D1) × preço do GB-mês,
--      arredondado em centavos. É o custo de um mês inteiro com o volume de
--      hoje, não o rateio por dia.
--   4. Preço em centavos de real por GB-mês, como os planos (`price_cents`).
--      Nulo = não configurado: a tela pede o preço em vez de mostrar R$ 0.
--   5. Custo e preço só para o superadmin, como o faturamento: o suporte vê
--      evolução e crescimento, mas recebe `custo_centavos` e o preço nulos.
--      Só o superadmin define o preço, e a troca vai para
--      `platform_admin_audit_log` (`armazenamento_preco_alterado`).
--   6. `storage_settings` não tem `organization_id` nem policy: RLS ligada e
--      tudo revogado de `anon`/`authenticated`. Só as funções leem e gravam.

-- ─── 1. Preço ───────────────────────────────────────────────────────────────
create table public.storage_settings (
  id boolean primary key default true,
  price_per_gb_month_cents integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint storage_settings_unica check (id),
  constraint storage_settings_preco_check check (
    price_per_gb_month_cents is null or price_per_gb_month_cents between 0 and 100000
  )
);

comment on table public.storage_settings is
  'Configuração do armazenamento da plataforma (0058, BP-54.08): linha única com o preço do GB-mês em centavos (nulo = não configurado). Lida e gravada só pelas funções admin_armazenamento_*.';

insert into public.storage_settings default values;

alter table public.storage_settings enable row level security;
revoke all on public.storage_settings from anon, authenticated;

create or replace function public.admin_armazenamento_definir_preco(_centavos integer, _comentario text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  _antes integer;
begin
  perform public.platform_admin_require();

  if _centavos is not null and _centavos not between 0 and 100000 then
    raise exception 'Preço do GB-mês fora da faixa (0 a R$ 1.000,00).' using errcode = 'check_violation';
  end if;

  select price_per_gb_month_cents into _antes from public.storage_settings where id for update;

  update public.storage_settings
     set price_per_gb_month_cents = _centavos,
         updated_at = now(),
         updated_by = auth.uid()
   where id;

  insert into public.platform_admin_audit_log
    (admin_user_id, action, organization_id, target_type, target_id, before, after, comment)
  values
    (auth.uid(), 'armazenamento_preco_alterado', null, 'storage_settings', 'preco_gb_mes',
     jsonb_build_object('price_per_gb_month_cents', _antes),
     jsonb_build_object('price_per_gb_month_cents', _centavos),
     nullif(btrim(_comentario), ''));

  return jsonb_build_object('preco_gb_mes_centavos', _centavos);
end;
$$;

comment on function public.admin_armazenamento_definir_preco(integer, text) is
  'Armazenamento (0058, BP-54.08): superadmin define o preço do GB-mês em centavos (nulo limpa), com auditoria em platform_admin_audit_log.';

revoke all on function public.admin_armazenamento_definir_preco(integer, text) from public, anon, authenticated;
grant execute on function public.admin_armazenamento_definir_preco(integer, text) to authenticated;

-- ─── 2. Evolução, crescimento e custo ───────────────────────────────────────
-- `_org` nulo = a plataforma inteira. Devolve:
--   { meses, serie: [{mes 'AAAA-MM', dia, bytes, video_bytes, foto_bytes,
--     documento_bytes}], atual: {dia, bytes} | null, base_do_mes: {dia, bytes}
--     | null, crescimento_mes_bytes, custo_visivel, preco_gb_mes_centavos,
--     custo_centavos }
create or replace function public.admin_armazenamento_evolucao(_org uuid default null, _meses integer default 12)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _hoje         constant date := (now() at time zone 'America/Sao_Paulo')::date;
  _inicio_mes   constant date := date_trunc('month', _hoje)::date;
  _primeiro_mes date;
  _serie        jsonb;
  _dia_atual    date;
  _bytes_atual  bigint;
  _dia_base     date;
  _bytes_base   bigint;
  _super        boolean;
  _preco        integer;
begin
  perform public.platform_staff_require();

  if _meses is null or _meses not between 1 and 36 then
    raise exception 'Quantidade de meses inválida (1 a 36).' using errcode = '22023';
  end if;
  if _org is not null and not exists (select 1 from public.organizations where id = _org) then
    raise exception 'Organização não encontrada.' using errcode = 'no_data_found';
  end if;

  _primeiro_mes := (_inicio_mes - make_interval(months => _meses - 1))::date;

  with dias as (
    select u.dia,
           sum(u.bytes)::bigint as bytes,
           (sum(u.bytes) filter (where u.tipo = 'video'))::bigint as video_bytes,
           (sum(u.bytes) filter (where u.tipo = 'foto'))::bigint as foto_bytes,
           (sum(u.bytes) filter (where u.tipo = 'documento'))::bigint as documento_bytes
      from public.storage_usage_daily u
     where (_org is null or u.organization_id = _org)
       and u.dia >= _primeiro_mes
     group by u.dia
  ), ultimo as (
    select distinct on (date_trunc('month', d.dia)) date_trunc('month', d.dia)::date as mes, d.*
      from dias d
     order by date_trunc('month', d.dia), d.dia desc
  )
  select jsonb_agg(
           jsonb_build_object(
             'mes', to_char(m.mes, 'YYYY-MM'),
             'dia', u.dia,
             'bytes', u.bytes,
             'video_bytes', u.video_bytes,
             'foto_bytes', u.foto_bytes,
             'documento_bytes', u.documento_bytes)
           order by m.mes)
    into _serie
    from (select generate_series(_primeiro_mes, _inicio_mes, interval '1 month')::date as mes) m
    left join ultimo u on u.mes = m.mes;

  select max(u.dia) into _dia_atual
    from public.storage_usage_daily u
   where (_org is null or u.organization_id = _org);

  if _dia_atual is not null then
    select sum(u.bytes)::bigint into _bytes_atual
      from public.storage_usage_daily u
     where (_org is null or u.organization_id = _org) and u.dia = _dia_atual;

    select max(u.dia) into _dia_base
      from public.storage_usage_daily u
     where (_org is null or u.organization_id = _org) and u.dia < _inicio_mes;
    if _dia_base is null then
      select min(u.dia) into _dia_base
        from public.storage_usage_daily u
       where (_org is null or u.organization_id = _org) and u.dia >= _inicio_mes;
    end if;
    select sum(u.bytes)::bigint into _bytes_base
      from public.storage_usage_daily u
     where (_org is null or u.organization_id = _org) and u.dia = _dia_base;
  end if;

  _super := public.is_platform_admin();
  if _super then
    select price_per_gb_month_cents into _preco from public.storage_settings where id;
  end if;

  return jsonb_build_object(
    'meses', _meses,
    'serie', coalesce(_serie, '[]'::jsonb),
    'atual', case when _dia_atual is null then null
                  else jsonb_build_object('dia', _dia_atual, 'bytes', _bytes_atual) end,
    'base_do_mes', case when _dia_base is null then null
                        else jsonb_build_object('dia', _dia_base, 'bytes', _bytes_base) end,
    'crescimento_mes_bytes', _bytes_atual - _bytes_base,
    'custo_visivel', _super,
    'preco_gb_mes_centavos', _preco,
    'custo_centavos', case when _preco is null or _bytes_atual is null then null
                           else round(_bytes_atual::numeric / 1e9 * _preco)::bigint end
  );
end;
$$;

comment on function public.admin_armazenamento_evolucao(uuid, integer) is
  'Armazenamento (0058, BP-54.08): série mensal (último dia de cada mês) do histórico da 0057, crescimento no mês e custo estimado, da plataforma (_org nulo) ou de um cliente. Equipe da plataforma; custo e preço só para o superadmin.';

revoke all on function public.admin_armazenamento_evolucao(uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_armazenamento_evolucao(uuid, integer) to authenticated;

insert into migrations.schema_migrations (version)
values ('0058_evolucao_e_custo_do_armazenamento');
