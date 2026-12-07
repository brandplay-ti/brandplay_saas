-- Alertas de armazenamento na Visão geral do /admin (0066, BP-54.20).
-- Transação revertida no fim.
--
-- (a) membro de organização e anon não chamam a função
-- (b) cliente a partir do percentual do teto aparece, com uso, teto e percentual
-- (c) cliente abaixo do percentual aparece só por erro ou envio parado
-- (d) cliente sem nada a alertar não aparece
-- (e) percentual fora de 1..100 é recusado
-- (f) superadmin e suporte chamam

\echo '=== Testes dos alertas de armazenamento ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '66000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'alerta.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '66000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'alerta.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '66000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'alerta.c@teste.local', '{"full_name":"Owner C"}'),
  ('00000000-0000-0000-0000-000000000000', '66000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'alerta.s@teste.local', '{"full_name":"Superadmin S"}'),
  ('00000000-0000-0000-0000-000000000000', '66000000-0000-4000-8000-00000000000f', 'authenticated', 'authenticated', 'alerta.p@teste.local', '{"full_name":"Suporte P"}');

insert into public.organizations (id, owner_id, name) values
  ('a6600000-0000-4000-8000-000000000001', '66000000-0000-4000-8000-00000000000a', 'Org A alerta'),
  ('a6600000-0000-4000-8000-000000000002', '66000000-0000-4000-8000-00000000000b', 'Org B alerta'),
  ('a6600000-0000-4000-8000-000000000003', '66000000-0000-4000-8000-00000000000c', 'Org C alerta');

insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('96600000-0000-4000-8000-000000000001', 'a6600000-0000-4000-8000-000000000001', '66000000-0000-4000-8000-00000000000a', 'Projeto A', 'campeonato'),
  ('96600000-0000-4000-8000-000000000002', 'a6600000-0000-4000-8000-000000000002', '66000000-0000-4000-8000-00000000000b', 'Projeto B', 'campeonato'),
  ('96600000-0000-4000-8000-000000000003', 'a6600000-0000-4000-8000-000000000003', '66000000-0000-4000-8000-00000000000c', 'Projeto C', 'campeonato');

-- A: 6.000 em arquivo + 2.500 em mídia = 8.500 (85% de 10.000).
-- B: 1.000 em arquivo, um arquivo com erro e uma mídia parada há 2 dias.
-- C: 1.000 em arquivo, nada pendente.
insert into public.stored_files (area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  ('projetos', '96600000-0000-4000-8000-000000000001', 'a.pdf', 'x', 'enviado', 6000, now()),
  ('projetos', '96600000-0000-4000-8000-000000000002', 'b.pdf', 'x', 'enviado', 1000, now()),
  ('projetos', '96600000-0000-4000-8000-000000000002', 'b-erro.pdf', 'x', 'erro', null, null),
  ('projetos', '96600000-0000-4000-8000-000000000003', 'c.pdf', 'x', 'enviado', 1000, now());
insert into public.edition_media (id, property_id, kind, file_name) values
  ('e6600000-0000-4000-8000-000000000001', '96600000-0000-4000-8000-000000000001', 'video', 'a.mp4'),
  ('e6600000-0000-4000-8000-000000000002', '96600000-0000-4000-8000-000000000002', 'video', 'b.mp4');
insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at, created_at) values
  ('e6600000-0000-4000-8000-000000000001', 'original', 'enviado', 2500, now(), now()),
  ('e6600000-0000-4000-8000-000000000002', 'original', 'enviando', null, null, now() - interval '2 days');

update public.billing_plans set max_storage_bytes = 10000;

select public.platform_admin_grant('alerta.s@teste.local', 'Teste dos alertas de armazenamento');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"66000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
select public.admin_equipe_conceder_suporte('alerta.p@teste.local', 'Teste dos alertas de armazenamento');
reset role;

-- (a) ----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"66000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.admin_armazenamento_alertas();
    raise exception 'FALHA (a): owner de organização chamou admin_armazenamento_alertas';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
do $$
begin
  begin
    perform public.admin_armazenamento_alertas();
    raise exception 'FALHA (a): anon chamou admin_armazenamento_alertas';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (a): membro e anon não chamam';
end $$;
reset role;

-- (b)–(f) --------------------------------------------------------------------
set local role authenticated;
do $$
declare
  _quem text;
  _r    record;
begin
  foreach _quem in array array['66000000-0000-4000-8000-00000000000e', '66000000-0000-4000-8000-00000000000f'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', _quem, 'role', 'authenticated')::text, true);

    select * into _r from public.admin_armazenamento_alertas()
     where organization_id = 'a6600000-0000-4000-8000-000000000001';
    if not found or _r.uso_bytes <> 8500 or _r.limite_bytes <> 10000 or _r.percentual <> 85.0
       or _r.arquivos_com_erro <> 0 or _r.envios_parados <> 0 then
      raise exception 'FALHA (b): Org A perto do limite: %', _r;
    end if;
    if exists (select 1 from public.admin_armazenamento_alertas(90)
                where organization_id = 'a6600000-0000-4000-8000-000000000001') then
      raise exception 'FALHA (b): Org A apareceu com 85%% num corte de 90%%';
    end if;

    select * into _r from public.admin_armazenamento_alertas()
     where organization_id = 'a6600000-0000-4000-8000-000000000002';
    if not found or _r.percentual <> 10.0 or _r.arquivos_com_erro <> 1 or _r.envios_parados <> 1 then
      raise exception 'FALHA (c): Org B com erro e envio parado: %', _r;
    end if;

    if exists (select 1 from public.admin_armazenamento_alertas()
                where organization_id = 'a6600000-0000-4000-8000-000000000003') then
      raise exception 'FALHA (d): Org C sem alerta apareceu';
    end if;

    begin
      perform public.admin_armazenamento_alertas(0);
      raise exception 'FALHA (e): percentual 0 aceito';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  raise notice 'OK (b): cliente a partir do percentual aparece com uso, teto e percentual';
  raise notice 'OK (c): abaixo do percentual, só por erro ou envio parado';
  raise notice 'OK (d): cliente sem alerta não aparece';
  raise notice 'OK (e): percentual fora da faixa recusado';
  raise notice 'OK (f): superadmin e suporte chamam';
end $$;
reset role;

rollback;

\echo '=== Alertas de armazenamento: todos os testes passaram ==='
