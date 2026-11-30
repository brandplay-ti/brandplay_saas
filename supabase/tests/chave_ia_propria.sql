-- Chave de IA própria cadastrada pelo cliente (0051, BP-7.19, ADR-0016).
-- Transação revertida no fim.
--
-- (a) ai_credentials continua sem acesso pela API, mesmo para o owner
-- (b) ia_chave_propria: owner/admin veem fornecedor, final e estado; nunca a chave
-- (c) demais membros só veem que existe e o fornecedor
-- (d) quem não é membro e anon não leem
-- (e) estados: inválida, sem saldo, revogada pelo suporte; removida e trocada somem
-- (f) revoked_origin: só em chave revogada e com valores conhecidos
-- (g) ai_credential_events: owner/admin leem a própria; ninguém grava pela API
-- (h) organização bloqueada pela cobrança não lê

\echo '=== Testes da chave de IA própria ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '7a000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'chave.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '7b000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'chave.owner.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '7c000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'chave.comercial.a@teste.local', '{"full_name":"Comercial A"}'),
  ('00000000-0000-0000-0000-000000000000', '7d000000-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'chave.admin.a@teste.local', '{"full_name":"Admin A"}');

insert into public.organizations (id, owner_id, name) values
  ('a7000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-00000000000a', 'Org A chave'),
  ('b7000000-0000-4000-8000-000000000002', '7b000000-0000-4000-8000-00000000000b', 'Org B chave');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('a7000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-00000000000c', 'comercial', 'ativo'),
  ('a7000000-0000-4000-8000-000000000001', '7d000000-0000-4000-8000-00000000000d', 'admin', 'ativo');

-- Org A: uma chave trocada (antiga) e a ativa. Org B: uma ativa.
insert into public.ai_credentials
  (id, organization_id, provider, key_ciphertext, key_iv, key_hint, model_rapido, model_padrao, status, revoked_at, revoked_origin, created_at)
values
  ('c7000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000001', 'openai', 'CIFRA-ANTIGA', 'IV', '0000',
   'r', 'p', 'revogada', now(), 'troca', now() - interval '2 days');
insert into public.ai_credentials
  (id, organization_id, provider, key_ciphertext, key_iv, key_hint, model_rapido, model_padrao, created_at)
values
  ('c7000000-0000-4000-8000-000000000002', 'a7000000-0000-4000-8000-000000000001', 'gemini', 'CIFRA-SECRETA-A', 'IV', 'abcd',
   'r', 'p', now() - interval '1 day'),
  ('c7000000-0000-4000-8000-000000000003', 'b7000000-0000-4000-8000-000000000002', 'anthropic', 'CIFRA-SECRETA-B', 'IV', 'zzzz',
   'r', 'p', now());

insert into public.ai_credential_events (organization_id, actor_id, action, provider, key_hint, previous_key_hint) values
  ('a7000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-00000000000a', 'trocada', 'gemini', 'abcd', '0000'),
  ('b7000000-0000-4000-8000-000000000002', '7b000000-0000-4000-8000-00000000000b', 'cadastrada', 'anthropic', 'zzzz', null);

-- (f) revoked_origin ---------------------------------------------------------
do $$
begin
  begin
    update public.ai_credentials set revoked_origin = 'cliente'
     where id = 'c7000000-0000-4000-8000-000000000002';
    raise exception 'FALHA (f): chave ativa aceitou origem de revogação';
  exception when check_violation then null;
  end;
  begin
    update public.ai_credentials set revoked_origin = 'qualquer'
     where id = 'c7000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (f): aceitou origem de revogação desconhecida';
  exception when check_violation then null;
  end;
  raise notice 'OK (f): revoked_origin só em chave revogada, com valores conhecidos';
end $$;

-- (a), (b) e (g) como Owner A ------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);

do $$
declare
  _r jsonb;
begin
  -- (a) A tabela de chaves segue fechada.
  begin
    perform 1 from public.ai_credentials limit 1;
    raise exception 'FALHA (a): owner lê ai_credentials';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (a): ai_credentials sem acesso pela API';

  -- (b) Resumo da própria chave, sem cifra nem IV.
  _r := public.ia_chave_propria('a7000000-0000-4000-8000-000000000001');
  if _r->>'estado' <> 'ativa' or _r->>'fornecedor' <> 'gemini' or _r->>'final_da_chave' <> 'abcd'
     or (_r->>'existe')::boolean is not true then
    raise exception 'FALHA (b): resumo do owner errado: %', _r;
  end if;
  if _r::text like '%CIFRA%' or _r::text like '%"IV"%' then
    raise exception 'FALHA (b): o resumo vazou a cifra';
  end if;
  raise notice 'OK (b): owner vê fornecedor, final e estado, sem a chave';

  -- (g) Auditoria: só a da própria organização; nada de gravar.
  if (select count(*) from public.ai_credential_events) <> 1 then
    raise exception 'FALHA (g): owner vê eventos de outra organização';
  end if;
  begin
    insert into public.ai_credential_events (organization_id, actor_id, action, provider, key_hint)
    values ('a7000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-00000000000a', 'removida', 'gemini', 'abcd');
    raise exception 'FALHA (g): owner gravou evento pela API';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.ai_credential_events;
    raise exception 'FALHA (g): owner apagou evento pela API';
  exception when insufficient_privilege then null;
  end;

  -- Outra organização: nem resumo.
  begin
    perform public.ia_chave_propria('b7000000-0000-4000-8000-000000000002');
    raise exception 'FALHA (d): owner leu a chave de outra organização';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (g): eventos só da própria organização e só leitura';
end $$;
reset role;

-- Admin A também gere: vê o resumo completo e os eventos.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7d000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
do $$
begin
  if public.ia_chave_propria('a7000000-0000-4000-8000-000000000001')->>'final_da_chave' <> 'abcd' then
    raise exception 'FALHA (b): admin não vê o final da chave';
  end if;
  if (select count(*) from public.ai_credential_events) <> 1 then
    raise exception 'FALHA (b): admin não lê os eventos';
  end if;
  raise notice 'OK (b): admin vê o mesmo que o owner';
end $$;
reset role;

-- (c) Comercial A ------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
do $$
declare
  _r jsonb;
begin
  _r := public.ia_chave_propria('a7000000-0000-4000-8000-000000000001');
  if _r <> jsonb_build_object('existe', true, 'fornecedor', 'gemini') then
    raise exception 'FALHA (c): comercial recebeu mais que existe e fornecedor: %', _r;
  end if;
  if exists (select 1 from public.ai_credential_events) then
    raise exception 'FALHA (c): comercial lê a auditoria da chave';
  end if;
  raise notice 'OK (c): demais membros só veem que existe e o fornecedor';
end $$;
reset role;

-- (d) anon -------------------------------------------------------------------
set local role anon;
do $$
begin
  begin
    perform public.ia_chave_propria('a7000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (d): anon chamou ia_chave_propria';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.ai_credential_events limit 1;
    raise exception 'FALHA (d): anon lê ai_credential_events';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (d): sem acesso para anon nem para outra organização';
end $$;
reset role;

-- (e) Estados ----------------------------------------------------------------
-- Cada leitura roda como o usuário e guarda o resultado numa variável da
-- transação (`teste.*`), conferida no fim como superusuário.

-- Inválida.
update public.ai_credentials set last_error = 'chave_invalida', last_error_at = now()
 where id = 'c7000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select set_config('teste.e1', public.ia_chave_propria('a7000000-0000-4000-8000-000000000001')::text, true);
reset role;

-- Sem saldo.
update public.ai_credentials set last_error = 'sem_saldo'
 where id = 'c7000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select set_config('teste.e2', public.ia_chave_propria('a7000000-0000-4000-8000-000000000001')::text, true);
reset role;

-- Revogada pelo suporte: o owner vê; o comercial não vê chave nenhuma.
update public.ai_credentials
   set status = 'revogada', revoked_at = now(), revoked_origin = 'suporte'
 where id = 'c7000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select set_config('teste.e3', public.ia_chave_propria('a7000000-0000-4000-8000-000000000001')::text, true);
select set_config('request.jwt.claims', '{"sub":"7c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
select set_config('teste.e4', public.ia_chave_propria('a7000000-0000-4000-8000-000000000001')::text, true);
reset role;

-- Removida pelo cliente: some.
update public.ai_credentials set revoked_origin = 'cliente'
 where id = 'c7000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select set_config('teste.e5', public.ia_chave_propria('a7000000-0000-4000-8000-000000000001')::text, true);
reset role;

do $$
declare
  e1 jsonb := current_setting('teste.e1')::jsonb;
  e2 jsonb := current_setting('teste.e2')::jsonb;
  e3 jsonb := current_setting('teste.e3')::jsonb;
  e4 jsonb := current_setting('teste.e4')::jsonb;
  e5 jsonb := current_setting('teste.e5')::jsonb;
begin
  if e1->>'estado' <> 'invalida' or (e1->>'existe')::boolean is not true then
    raise exception 'FALHA (e): chave recusada deveria aparecer inválida: %', e1;
  end if;
  if e2->>'estado' <> 'sem_saldo' then
    raise exception 'FALHA (e): chave sem saldo: %', e2;
  end if;
  if e3->>'estado' <> 'revogada_suporte' or (e3->>'existe')::boolean is not false
     or e3->>'final_da_chave' <> 'abcd' then
    raise exception 'FALHA (e): revogada pelo suporte: %', e3;
  end if;
  if e4 <> jsonb_build_object('existe', false) then
    raise exception 'FALHA (e): comercial viu chave revogada pelo suporte: %', e4;
  end if;
  if e5 <> jsonb_build_object('existe', false) then
    raise exception 'FALHA (e): chave removida pelo cliente continuou aparecendo: %', e5;
  end if;
  raise notice 'OK (e): inválida, sem saldo e revogada pelo suporte; removida some';
end $$;

-- (h) Org A bloqueada pela cobrança: o owner não lê nem a chave nem os eventos.
update public.billing_accounts set trial_ends_at = now() - interval '1 day'
 where organization_id = 'a7000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  if not ('a7000000-0000-4000-8000-000000000001' = any (public.billing_blocked_orgs())) then
    raise exception 'FALHA (h): o teste não conseguiu bloquear a organização pela cobrança';
  end if;
  begin
    perform public.ia_chave_propria('a7000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (h): organização bloqueada leu a chave';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.ai_credential_events) then
    raise exception 'FALHA (h): organização bloqueada leu a auditoria';
  end if;
  raise notice 'OK (h): organização bloqueada pela cobrança não lê';
end $$;
reset role;

rollback;

\echo '=== Fim dos testes da chave de IA própria ==='
