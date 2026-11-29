-- 0051_chave_ia_propria.sql
--
-- Chave de IA própria cadastrada pelo cliente (BP-7.19, D9a, ADR-0016).
-- O owner/admin da organização cadastra, testa, troca e remove a própria
-- chave pela Edge Function `ia-chave-propria`; até aqui só o superadmin fazia
-- isso, pela `admin-ai` (ADR-0010).
--
-- Decisões:
--
--   1. `ai_credentials` continua sem acesso nenhum pela API: a gravação é da
--      Edge Function com service role. O que muda é quem pode pedir.
--   2. `revoked_origin` diz por que a chave saiu de uso: `cliente` (o
--      owner/admin removeu), `suporte` (o superadmin revogou pela `admin-ai`)
--      ou `troca` (outra chave entrou no lugar). Só "revogada pelo suporte"
--      continua aparecendo para o cliente. Linhas revogadas antes desta
--      migration ficam sem origem.
--   3. `ai_credential_events` audita as ações do cliente (cadastrar, trocar,
--      remover): quem, quando, fornecedor e final da chave, nunca a chave.
--      Leitura por owner/admin da organização; escrita só pelo servidor. As
--      ações do superadmin continuam em `platform_admin_audit_log`.
--   4. `ia_chave_propria(_org_id)` é a única leitura da chave para o portal:
--      owner/admin veem fornecedor, final da chave e estado; os demais
--      membros, só que existe chave própria e de qual fornecedor.

-- ─── 1. Origem da revogação ─────────────────────────────────────────────────
alter table public.ai_credentials
  add column revoked_origin text null;

alter table public.ai_credentials
  add constraint ai_credentials_revoked_origin_check
    check (revoked_origin is null or revoked_origin in ('cliente', 'suporte', 'troca')),
  add constraint ai_credentials_revoked_origin_status_check
    check (revoked_origin is null or status = 'revogada');

comment on column public.ai_credentials.revoked_origin is
  'Por que a chave saiu de uso: cliente (owner/admin removeu), suporte (superadmin revogou) ou troca (outra chave entrou). Nulo em chave ativa e nas revogadas antes da 0051.';

-- ─── 2. Auditoria das ações do cliente ──────────────────────────────────────
create table public.ai_credential_events (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  actor_id          uuid null references auth.users (id) on delete set null,
  action            text not null,
  provider          text not null,
  key_hint          text not null,
  -- Final da chave que saiu, na troca.
  previous_key_hint text null,
  created_at        timestamptz not null default now(),
  constraint ai_credential_events_action_check check (action in ('cadastrada', 'trocada', 'removida')),
  constraint ai_credential_events_provider_check check (provider in ('openai', 'gemini', 'anthropic')),
  constraint ai_credential_events_key_hint_check check (char_length(key_hint) between 1 and 8),
  constraint ai_credential_events_previous_key_hint_check
    check (previous_key_hint is null or char_length(previous_key_hint) between 1 and 8)
);

comment on table public.ai_credential_events is
  'Auditoria da chave de IA própria pelo cliente (BP-7.19): quem cadastrou, trocou ou removeu, com o final da chave. Nunca a chave. Escrita só pelo servidor.';

create index ai_credential_events_org_idx
  on public.ai_credential_events (organization_id, created_at desc);

alter table public.ai_credential_events enable row level security;

create policy ai_credential_events_admin_read on public.ai_credential_events
  for select to authenticated
  using (public.has_org_role(organization_id, array['owner', 'admin']));

-- Bloqueio de cobrança (formato da 0026).
create policy billing_access_restrictive on public.ai_credential_events
  as restrictive for all to authenticated
  using (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]))
  with check (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]));

revoke all on public.ai_credential_events from anon, authenticated;
grant select on public.ai_credential_events to authenticated;
grant all on public.ai_credential_events to service_role;

-- ─── 3. Leitura da chave própria pelo portal ────────────────────────────────
create or replace function public.ia_chave_propria(_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _c       record;
  _estado  text;
begin
  if not public.is_org_member(_org_id) then
    raise exception 'Acesso restrito a membros da organização.' using errcode = 'insufficient_privilege';
  end if;
  -- Mesma regra da policy restritiva (0026).
  if _org_id = any (public.billing_blocked_orgs()) then
    raise exception 'Organização sem acesso.' using errcode = 'insufficient_privilege';
  end if;

  -- A linha mais recente decide: a ativa, ou a última revogada (só conta se
  -- foi o suporte que revogou; removida pelo cliente ou trocada não aparece).
  select c.provider, c.key_hint, c.status, c.last_error, c.last_validated_at,
         c.created_at, c.revoked_at, c.revoked_origin
    into _c
    from public.ai_credentials c
   where c.organization_id = _org_id
   order by (c.status = 'ativa') desc, c.created_at desc
   limit 1;

  if not found then
    _estado := null;
  elsif _c.status = 'ativa' then
    _estado := case _c.last_error
                 when 'chave_invalida' then 'invalida'
                 when 'sem_saldo' then 'sem_saldo'
                 else 'ativa'
               end;
  elsif _c.revoked_origin = 'suporte' then
    _estado := 'revogada_suporte';
  else
    _estado := null;
  end if;

  if _estado is null then
    return jsonb_build_object('existe', false);
  end if;

  if not public.has_org_role(_org_id, array['owner', 'admin']) then
    -- Demais membros: só que existe chave própria em uso, e de quem.
    if _estado = 'revogada_suporte' then
      return jsonb_build_object('existe', false);
    end if;
    return jsonb_build_object('existe', true, 'fornecedor', _c.provider);
  end if;

  return jsonb_build_object(
    'existe', _estado <> 'revogada_suporte',
    'fornecedor', _c.provider,
    'final_da_chave', _c.key_hint,
    'estado', _estado,
    'validada_em', _c.last_validated_at,
    'cadastrada_em', _c.created_at,
    'revogada_em', _c.revoked_at
  );
end;
$$;

comment on function public.ia_chave_propria(uuid) is
  'Chave de IA própria da organização (BP-7.19): owner/admin veem fornecedor, final da chave e estado (ativa, invalida, sem_saldo, revogada_suporte); demais membros, só se existe e o fornecedor. Nunca a chave.';

revoke all on function public.ia_chave_propria(uuid) from public, anon, authenticated;
grant execute on function public.ia_chave_propria(uuid) to authenticated, service_role;

insert into migrations.schema_migrations (version)
values ('0051_chave_ia_propria');
