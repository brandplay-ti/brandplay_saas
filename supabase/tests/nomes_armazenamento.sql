-- Nomes no armazenamento do /admin com sessão de suporte (0063, BP-54.17, D-B).
--
--   npm run supabase:test
--
-- Transação revertida no fim. A = owner da Org A, M = membro comercial da
-- Org A, B = owner da Org B, S = superadmin, P = suporte.
--
-- (a) anônimo não executa; membro e owner são recusados
-- (b) equipe sem sessão: recusa com hint sessao_suporte_necessaria e sem
--     registro na auditoria
-- (c) sessão em outra organização não vale
-- (d) com sessão: nomes só da organização da sessão, arquivo só dos ids
--     pedidos e da própria organização, envios por usuário sem e-mail, sem
--     legenda, caminho nem mensagem de erro
-- (e) cada leitura vai para a auditoria, ligada à sessão
-- (f) mais de 200 ids é recusado
-- (g) sessão encerrada não vale
-- (h) membro da equipe revogado não lê, mesmo com a sessão aberta

\echo ''
\echo '=== Testes dos nomes no armazenamento do /admin (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'nomes.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'nomes.m@teste.local', '{"full_name":"Membro M"}'),
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'nomes.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'nomes.s@teste.local', '{"full_name":"Superadmin S"}'),
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000f', 'authenticated', 'authenticated', 'nomes.p@teste.local', '{"full_name":"Suporte P"}');

insert into public.organizations (id, owner_id, name, client_type) values
  ('c7000000-0000-4000-8000-000000000001', '57000000-0000-4000-8000-00000000000a', 'Org A (nomes)', 'agencia'),
  ('c7000000-0000-4000-8000-000000000002', '57000000-0000-4000-8000-00000000000b', 'Org B (nomes)', 'marca');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('c7000000-0000-4000-8000-000000000001', '57000000-0000-4000-8000-00000000000c', 'comercial', 'ativo');

insert into public.sports_properties (id, organization_id, owner_id, name, category, created_at) values
  ('97000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', '57000000-0000-4000-8000-00000000000a', 'Copa Nomes A', 'campeonato', '2026-01-01'),
  ('97000000-0000-4000-8000-000000000009', 'c7000000-0000-4000-8000-000000000002', '57000000-0000-4000-8000-00000000000b', 'Copa Nomes B', 'campeonato', '2026-01-01');
insert into public.sports_properties (id, organization_id, owner_id, name, category, parent_property_id, season_year, created_at) values
  ('97000000-0000-4000-8000-000000000011', 'c7000000-0000-4000-8000-000000000001', '57000000-0000-4000-8000-00000000000a', 'Edicao Nomes 2026', 'campeonato', '97000000-0000-4000-8000-000000000001', 2026, '2026-03-01');

insert into public.edition_folders (id, property_id, name) values
  ('f7000000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-000000000011', 'Pasta Jogos'),
  ('f7000000-0000-4000-8000-000000000009', '97000000-0000-4000-8000-000000000009', 'Pasta de B');

insert into public.edition_media (id, property_id, folder_id, kind, file_name, mime_type, status, caption, error_message, created_by) values
  ('e7000000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-000000000011', 'f7000000-0000-4000-8000-000000000001',
   'video', 'final-do-campeonato.mp4', 'video/mp4', 'pronto', 'Legenda interna', null, '57000000-0000-4000-8000-00000000000c'),
  ('e7000000-0000-4000-8000-000000000002', '97000000-0000-4000-8000-000000000001', null,
   'foto', 'torcida.jpg', 'image/jpeg', 'erro', null, 'Mensagem interna de erro', '57000000-0000-4000-8000-00000000000a'),
  ('e7000000-0000-4000-8000-000000000003', '97000000-0000-4000-8000-000000000001', null,
   'foto', 'sem-autor.jpg', 'image/jpeg', 'enviado', null, null, null),
  ('e7000000-0000-4000-8000-000000000009', '97000000-0000-4000-8000-000000000009', null,
   'foto', 'arquivo-de-b.jpg', 'image/jpeg', 'enviado', null, null, '57000000-0000-4000-8000-00000000000b');

insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at) values
  ('e7000000-0000-4000-8000-000000000001', 'original', 'enviado', 3000000, now()),
  ('e7000000-0000-4000-8000-000000000003', 'original', 'enviado',  200000, now()),
  ('e7000000-0000-4000-8000-000000000009', 'original', 'enviado', 1000000, now());

select public.platform_admin_grant('nomes.s@teste.local', 'Teste dos nomes no armazenamento');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
select public.admin_equipe_conceder_suporte('nomes.p@teste.local', 'Teste dos nomes no armazenamento');
reset role;

-- (a) anônimo, membro e owner ---------------------------------------------
set local role anon;
do $$
begin
  begin perform public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): anon chamou admin_armazenamento_nomes';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (a): anônimo não executa';
end $$;
reset role;

set local role authenticated;
do $$
declare _u text;
begin
  foreach _u in array array['57000000-0000-4000-8000-00000000000c', '57000000-0000-4000-8000-00000000000a'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', _u, 'role', 'authenticated')::text, true);
    begin perform public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001');
      raise exception 'FALHA (a): % (membro ou owner) leu os nomes', _u;
    exception when insufficient_privilege then null; end;
  end loop;
  raise notice 'OK (a): membro e owner recusados';
end $$;

-- (b) equipe sem sessão ------------------------------------------------------
do $$
declare
  _hint text;
  _antes integer;
begin
  select count(*) into _antes from public.platform_admin_audit_log where action = 'armazenamento_nomes_lidos';
  perform set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
  begin
    perform public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (b): superadmin sem sessão leu os nomes';
  exception when insufficient_privilege then
    get stacked diagnostics _hint = pg_exception_hint;
  end;
  if _hint is distinct from 'sessao_suporte_necessaria' then
    raise exception 'FALHA (b): hint esperado sessao_suporte_necessaria, veio %', _hint;
  end if;
  raise notice 'OK (b): sem sessão, recusa com o hint';
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.platform_admin_audit_log where action = 'armazenamento_nomes_lidos') then
    raise exception 'FALHA (b): leitura recusada foi para a auditoria';
  end if;
end $$;

-- (c) sessão em outra organização ------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000f","role":"authenticated"}', true);
select public.admin_abrir_sessao_suporte('c7000000-0000-4000-8000-000000000002', 1, 'Teste: sessão em B');
do $$
begin
  begin perform public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (c): sessão em B abriu os nomes de A';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (c): sessão em outra organização não vale';
end $$;

-- (d) com sessão em A --------------------------------------------------------
select public.admin_abrir_sessao_suporte('c7000000-0000-4000-8000-000000000001', 1, 'Teste: sessão em A');
do $$
declare
  _r jsonb;
  _texto text;
  _usuarios jsonb;
begin
  _r := public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001', array[
    'e7000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000009']::uuid[]);
  _texto := _r::text;

  if _r -> 'projetos' ->> '97000000-0000-4000-8000-000000000001' is distinct from 'Copa Nomes A'
     or _r -> 'projetos' ->> '97000000-0000-4000-8000-000000000011' is distinct from 'Edicao Nomes 2026' then
    raise exception 'FALHA (d): faltou nome de projeto ou edição: %', _r -> 'projetos';
  end if;
  if _r -> 'projetos' ? '97000000-0000-4000-8000-000000000009' or position('Copa Nomes B' in _texto) > 0 then
    raise exception 'FALHA (d): veio projeto de outra organização';
  end if;
  if jsonb_array_length(_r -> 'pastas') <> 1 or _r -> 'pastas' -> 0 ->> 'nome' <> 'Pasta Jogos' then
    raise exception 'FALHA (d): pastas erradas: %', _r -> 'pastas';
  end if;
  if _r -> 'arquivos' ->> 'e7000000-0000-4000-8000-000000000001' is distinct from 'final-do-campeonato.mp4' then
    raise exception 'FALHA (d): faltou o nome do arquivo pedido';
  end if;
  if _r -> 'arquivos' ? 'e7000000-0000-4000-8000-000000000009' or position('arquivo-de-b' in _texto) > 0 then
    raise exception 'FALHA (d): veio arquivo de outra organização';
  end if;
  if _r -> 'arquivos' ? 'e7000000-0000-4000-8000-000000000002' then
    raise exception 'FALHA (d): veio nome de arquivo que não foi pedido';
  end if;
  if position('@' in _texto) > 0 or position('Legenda interna' in _texto) > 0
     or position('Mensagem interna' in _texto) > 0 or position('c7000000-0000-4000-8000-000000000001/' in _texto) > 0 then
    raise exception 'FALHA (d): veio e-mail, legenda, mensagem de erro ou caminho';
  end if;

  _usuarios := _r -> 'envios_por_usuario';
  if jsonb_array_length(_usuarios) <> 3 then
    raise exception 'FALHA (d): envios por usuário deveriam ser 3 (M, A e sem autor): %', _usuarios;
  end if;
  if _usuarios -> 0 ->> 'nome' <> 'Membro M' or (_usuarios -> 0 ->> 'bytes')::bigint <> 3000000 then
    raise exception 'FALHA (d): o primeiro por bytes deveria ser o Membro M com 3 MB: %', _usuarios -> 0;
  end if;
  if not exists (select 1 from jsonb_array_elements(_usuarios) u where u ->> 'user_id' is null and (u ->> 'arquivos')::int = 1) then
    raise exception 'FALHA (d): faltou o grupo sem autor';
  end if;
  raise notice 'OK (d): nomes só de A, arquivo só dos ids pedidos, sem e-mail nem legenda';
end $$;

-- (f) teto de ids ------------------------------------------------------------
do $$
begin
  begin
    perform public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001',
      array(select gen_random_uuid() from generate_series(1, 201)));
    raise exception 'FALHA (f): aceitou 201 ids';
  exception when invalid_parameter_value then null; end;
  raise notice 'OK (f): mais de 200 ids recusado';
end $$;
reset role;

-- (e) auditoria --------------------------------------------------------------
do $$
declare _l public.platform_admin_audit_log%rowtype;
begin
  select * into _l from public.platform_admin_audit_log where action = 'armazenamento_nomes_lidos';
  if not found then
    raise exception 'FALHA (e): a leitura não foi para a auditoria';
  end if;
  if (select count(*) from public.platform_admin_audit_log where action = 'armazenamento_nomes_lidos') <> 1 then
    raise exception 'FALHA (e): leituras recusadas também foram registradas';
  end if;
  if _l.admin_user_id <> '57000000-0000-4000-8000-00000000000f'
     or _l.organization_id <> 'c7000000-0000-4000-8000-000000000001'
     or _l.target_type <> 'platform_support_session'
     or _l.target_id <> (select id::text from public.platform_support_sessions
                          where admin_user_id = '57000000-0000-4000-8000-00000000000f' and ended_at is null)
     or (_l.after ->> 'arquivos')::int <> 1 then
    raise exception 'FALHA (e): registro de auditoria incompleto: % % % % %',
      _l.admin_user_id, _l.organization_id, _l.target_type, _l.target_id, _l.after;
  end if;
  raise notice 'OK (e): leitura auditada e ligada à sessão';
end $$;

-- (g) sessão encerrada ------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000f","role":"authenticated"}', true);
select public.admin_encerrar_sessao_suporte(
  (select id from public.platform_support_sessions
    where admin_user_id = '57000000-0000-4000-8000-00000000000f' and ended_at is null),
  'Teste: fim da sessão');
do $$
begin
  begin perform public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (g): sessão encerrada ainda abriu os nomes';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (g): sessão encerrada não vale';
end $$;

-- (h) equipe revogada com sessão aberta ------------------------------------
select public.admin_abrir_sessao_suporte('c7000000-0000-4000-8000-000000000001', 1, 'Teste: antes da revogação');
reset role;
update public.platform_admins set revoked_at = now()
 where user_id = '57000000-0000-4000-8000-00000000000f';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000f","role":"authenticated"}', true);
do $$
begin
  begin perform public.admin_armazenamento_nomes('c7000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (h): suporte revogado leu os nomes';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (h): equipe revogada não lê';
end $$;
reset role;

rollback;
