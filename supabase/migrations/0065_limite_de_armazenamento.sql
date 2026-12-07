-- 0065_limite_de_armazenamento.sql
--
-- Limite de armazenamento por plano (BP-54.19, ADR-0007, ADR-0017). Decisão
-- do produto (2026-12-06): **todo plano tem 100 GB**, e passar do limite
-- **bloqueia** o envio de arquivo novo.
--
-- Decisões:
--
--   1. O teto fica em `billing_plans.max_storage_bytes` (bytes, como o resto
--      da medição; 100 GB = 100 * 10^9, GB decimal da D1). Nulo = sem teto,
--      como `max_properties` e `max_users`. Plano novo nasce com 100 GB.
--   2. Uso = soma de `size_bytes` dos objetos `enviado` da organização, na
--      mídia da edição (`edition_media_objects`, 0049) e nos demais arquivos
--      (`stored_files`, 0056), com versões e arquivados: é o que ocupa o R2,
--      a mesma conta da 0055. Envio em andamento não conta até terminar.
--   3. O bloqueio é no **início** do envio, pelo gatilho `trg_zz_billing_limit`
--      (padrão da 0024, `hint = 'limite_plano:armazenamento'`):
--        - `stored_files`: ao criar o registro do arquivo;
--        - `edition_media_objects`: ao criar ou recomeçar o envio do
--          `original`.
--      Recusa quando o uso já chegou ao limite ou quando uso + tamanho
--      declarado do arquivo passa dele. Arquivo que já começou termina.
--   4. Não bloqueiam: versões de foto (`original_id`, 0062) e variantes da
--      mídia (`analise`, `miniatura`, `relatorio`), que acompanham um
--      original já aceito; e a migração do Storage (0064), que só muda de
--      lugar o que o cliente já tinha. Os dois contam no uso.
--   5. Ninguém perde arquivo nem acesso: acima do limite, só o envio novo
--      para. Apagar arquivo libera espaço.
--   6. `billing_status` passa a devolver o teto e o uso, para a tela.

-- ─── 1. Teto no plano ───────────────────────────────────────────────────────
alter table public.billing_plans
  add column max_storage_bytes bigint default 100000000000
    check (max_storage_bytes is null or max_storage_bytes >= 0);

comment on column public.billing_plans.max_storage_bytes is
  'Teto de armazenamento da organização em bytes (GB decimal: 100 GB = 100000000000). Nulo = sem teto.';

update public.billing_plans set max_storage_bytes = 100000000000;

-- ─── 2. Uso ─────────────────────────────────────────────────────────────────
create or replace function public.billing_armazenamento_usado(_org_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(o.size_bytes) from public.edition_media_objects o
                    where o.organization_id = _org_id and o.status = 'enviado'), 0)
       + coalesce((select sum(f.size_bytes) from public.stored_files f
                    where f.organization_id = _org_id and f.status = 'enviado'), 0)
$$;

revoke all on function public.billing_armazenamento_usado(uuid) from public, anon, authenticated;
grant execute on function public.billing_armazenamento_usado(uuid) to service_role;

comment on function public.billing_armazenamento_usado(uuid) is
  'Limite de armazenamento (0065): bytes enviados da organização no R2 (mídia da edição e demais arquivos, com versões e arquivados).';

-- Plano mais barato à venda que comporta o uso pretendido. Nulo quando nenhum
-- comporta (hoje, todos têm 100 GB): a tela manda falar com o comercial.
create or replace function public.billing_suggest_storage_plan(_bytes bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
    from public.billing_plans p
   where p.active
     and (p.max_storage_bytes is null or p.max_storage_bytes >= _bytes)
   order by p.price_cents asc nulls last, p.sort_order asc
   limit 1
$$;

revoke all on function public.billing_suggest_storage_plan(bigint) from public, anon, authenticated;
grant execute on function public.billing_suggest_storage_plan(bigint) to service_role;

-- `12,3 GB` (D1: GB decimal, uma casa).
create or replace function public.billing_formatar_gb(_bytes bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(round(coalesce(_bytes, 0) / 1e9, 1)::text, '.', ',') || ' GB'
$$;

revoke all on function public.billing_formatar_gb(bigint) from public, anon, authenticated;
grant execute on function public.billing_formatar_gb(bigint) to service_role;

-- ─── 3. Bloqueio ────────────────────────────────────────────────────────────
create or replace function public.tg_billing_limit_armazenamento()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _plan      public.billing_plans;
  _org       uuid := new.organization_id;
  _declarado bigint;
  _usado     bigint;
begin
  if public.billing_limits_bypassed() or _org is null then
    return new;
  end if;

  if tg_table_name = 'stored_files' then
    if new.original_id is not null then
      return new; -- versão de foto: acompanha um original já aceito
    end if;
    _declarado := coalesce(new.declared_size_bytes, 0);
  else
    -- edition_media_objects: só o original, ao começar (ou recomeçar) o envio.
    if new.variant <> 'original' or new.status <> 'enviando'
       or (tg_op = 'UPDATE' and old.status = 'enviando') then
      return new;
    end if;
    select coalesce(m.declared_size_bytes, 0) into _declarado
      from public.edition_media m where m.id = new.media_id;
    _declarado := coalesce(_declarado, 0);
  end if;

  _plan := public.billing_effective_plan(_org);
  if _plan.id is null then
    perform public.billing_raise_without_plan();
  end if;
  if _plan.max_storage_bytes is null then
    return new;
  end if;

  _usado := public.billing_armazenamento_usado(_org);
  if _usado >= _plan.max_storage_bytes then
    raise exception using
      errcode = 'check_violation',
      message = format('Limite de armazenamento do plano %s atingido: %s de %s em uso. Apague arquivos para liberar espaço.',
                       _plan.name, public.billing_formatar_gb(_usado), public.billing_formatar_gb(_plan.max_storage_bytes)),
      detail = coalesce(public.billing_suggest_storage_plan(_usado + greatest(_declarado, 1)), ''),
      hint = 'limite_plano:armazenamento';
  end if;
  if _usado + _declarado > _plan.max_storage_bytes then
    raise exception using
      errcode = 'check_violation',
      message = format('O arquivo (%s) não cabe no limite de armazenamento do plano %s: %s de %s em uso.',
                       public.billing_formatar_gb(_declarado), _plan.name,
                       public.billing_formatar_gb(_usado), public.billing_formatar_gb(_plan.max_storage_bytes)),
      detail = coalesce(public.billing_suggest_storage_plan(_usado + _declarado), ''),
      hint = 'limite_plano:armazenamento';
  end if;
  return new;
end;
$$;

revoke all on function public.tg_billing_limit_armazenamento() from public, anon, authenticated;
grant execute on function public.tg_billing_limit_armazenamento() to service_role;

comment on function public.tg_billing_limit_armazenamento() is
  'Limite de armazenamento do plano (0065, BP-54.19): recusa o início de um envio quando o uso chegou ao teto ou o arquivo não cabe.';

-- `zz`: depois dos gatilhos `_10_vinculos`, que preenchem a organização.
create trigger trg_zz_billing_limit
  before insert on public.stored_files
  for each row execute function public.tg_billing_limit_armazenamento();

create trigger trg_zz_billing_limit
  before insert or update of status on public.edition_media_objects
  for each row execute function public.tg_billing_limit_armazenamento();

-- ─── 4. Migração do Storage (0064) fora do limite ───────────────────────────
-- O registro do arquivo copiado passa a ser criado aqui, com os limites
-- desligados só nesta transação (`brandplay.ignorar_limites`, 0024).
create or replace function public.storage_r2_migracao_criar_arquivo(_item uuid, _nome text, _mime text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  _i public.storage_r2_migracao;
  _id uuid;
begin
  select * into _i from public.storage_r2_migracao where id = _item for update;
  if not found then
    raise exception 'Item da migração não encontrado' using errcode = 'P0002';
  end if;
  if _i.stored_file_id is not null then
    return _i.stored_file_id;
  end if;
  if _i.area is null or _i.resource_id is null or _i.situacao not in ('pendente', 'copiando') then
    raise exception 'Item fora da fila de cópia' using errcode = '55000';
  end if;

  perform set_config('brandplay.ignorar_limites', 'on', true);
  insert into public.stored_files
    (area, resource_id, file_name, mime_type, declared_size_bytes, status, created_by, object_key)
  values
    (_i.area, _i.resource_id, _nome, _mime, _i.tamanho_bytes, 'enviando', _i.criado_por, '')
  returning id into _id;
  perform set_config('brandplay.ignorar_limites', 'off', true);

  update public.storage_r2_migracao
     set stored_file_id = _id, situacao = 'copiando', partes = '[]'::jsonb
   where id = _item;
  return _id;
end;
$$;

revoke all on function public.storage_r2_migracao_criar_arquivo(uuid, text, text) from public, anon, authenticated;
grant execute on function public.storage_r2_migracao_criar_arquivo(uuid, text, text) to service_role;

comment on function public.storage_r2_migracao_criar_arquivo(uuid, text, text) is
  'Migração do Storage para o R2 (0064/0065): cria o registro do arquivo copiado sem passar pelo limite de armazenamento.';

-- ─── 5. Teto e uso no resumo da cobrança ────────────────────────────────────
create or replace function public.billing_status(_org_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  _account  public.billing_accounts;
  _plan     public.billing_plans;
  _sub      public.billing_subscriptions;
  _grant    public.billing_access_grants;
  _settings public.billing_settings;
  _usage    record;
  _isencao  timestamptz;
  _source   text;
begin
  if not public.is_org_member(_org_id) then
    raise exception 'sem acesso à organização' using errcode = 'insufficient_privilege';
  end if;

  _account := public.billing_ensure_account(_org_id);
  select * into _settings from public.billing_settings;

  select * into _sub
    from public.billing_subscriptions
   where organization_id = _org_id
     and status in ('incompleta', 'trialing', 'ativa', 'inadimplente')
   order by created_at desc
   limit 1;

  select * into _grant
    from public.billing_access_grants
   where organization_id = _org_id
     and revoked_at is null
     and expires_at > now()
   order by expires_at desc
   limit 1;

  _plan := public.billing_access_plan(_org_id);
  _isencao := public.billing_isencao_ate(_org_id);

  if _sub.id is not null and _sub.status in ('ativa', 'trialing', 'inadimplente') then
    _source := 'subscription';
  elsif _isencao is not null then
    _source := 'exemption';
  elsif _account.trial_ends_at > now() then
    _source := 'trial';
  elsif _grant.id is not null then
    _source := 'provisional';
  else
    _source := 'none';
  end if;

  select * into _usage from public.billing_usage(_org_id);

  return jsonb_build_object(
    'organization_id', _org_id,
    'access', _source <> 'none',
    'source', _source,
    'trial_ends_at', _account.trial_ends_at,
    'exemption_ends_at', _isencao,
    'has_customer', _account.stripe_customer_id is not null,
    'provisional_access_hours', _settings.provisional_access_hours,
    'provisional_access', case when _grant.id is null then null else jsonb_build_object(
      'kind', _grant.kind,
      'expires_at', _grant.expires_at
    ) end,
    'plan', case when _plan.id is null then null else jsonb_build_object(
      'id', _plan.id,
      'name', _plan.name,
      'price_cents', _plan.price_cents,
      'max_properties', _plan.max_properties,
      'max_users', _plan.max_users,
      'max_storage_bytes', _plan.max_storage_bytes
    ) end,
    'subscription', case when _sub.id is null then null else jsonb_build_object(
      'plan_id', _sub.plan_id,
      'status', _sub.status,
      'payment_method', _sub.payment_method,
      'current_period_end', _sub.current_period_end,
      'cancel_at_period_end', _sub.cancel_at_period_end
    ) end,
    'usage', jsonb_build_object(
      'properties', _usage.properties,
      'users_active', _usage.users_active,
      'invites_pending', _usage.invites_pending,
      'storage_bytes', public.billing_armazenamento_usado(_org_id)
    )
  );
end;
$$;

comment on function public.billing_status(uuid) is
  'Resumo de acesso, plano e uso para o membro. source: subscription, exemption (isenção de 100%), trial, provisional ou none. Inclui teto e uso de armazenamento (0065).';

insert into migrations.schema_migrations (version)
values ('0065_limite_de_armazenamento');
