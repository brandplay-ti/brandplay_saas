-- Armazenamento no /admin (0055, BP-54.02).
--
--   npm run supabase:test
--
-- Transação revertida no fim. A = owner da Org A, M = membro comercial da
-- Org A, B = owner da Org B, S = superadmin, P = suporte.

\echo ''
\echo '=== Testes do armazenamento no /admin (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'armaz.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'armaz.m@teste.local', '{"full_name":"Membro M"}'),
  ('00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'armaz.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'armaz.s@teste.local', '{"full_name":"Superadmin S"}'),
  ('00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-00000000000f', 'authenticated', 'authenticated', 'armaz.p@teste.local', '{"full_name":"Suporte P"}');

insert into public.organizations (id, owner_id, name, client_type) values
  ('c5000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-00000000000a', 'Org A (armazenamento)', 'agencia'),
  ('c5000000-0000-4000-8000-000000000002', '55000000-0000-4000-8000-00000000000b', 'Org B (armazenamento)', 'marca');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('c5000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-00000000000c', 'comercial', 'ativo');

-- Org A: Projeto 1 (com a Edição 1.1) e Projeto 2. Org B: um projeto.
insert into public.sports_properties (id, organization_id, owner_id, name, category, created_at) values
  ('95000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-00000000000a', 'Projeto Secreto Um', 'campeonato', '2026-01-01'),
  ('95000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-00000000000a', 'Projeto Secreto Dois', 'campeonato', '2026-02-01'),
  ('95000000-0000-4000-8000-000000000009', 'c5000000-0000-4000-8000-000000000002', '55000000-0000-4000-8000-00000000000b', 'Projeto Secreto B', 'campeonato', '2026-01-01');
insert into public.sports_properties (id, organization_id, owner_id, name, category, parent_property_id, season_year, created_at) values
  ('95000000-0000-4000-8000-000000000011', 'c5000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-00000000000a', 'Edicao Secreta 2026', 'campeonato', '95000000-0000-4000-8000-000000000001', 2026, '2026-03-01');

insert into public.edition_folders (id, property_id, name) values
  ('f5000000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000011', 'Pasta Secreta');

-- Sem auth.uid() o gatilho deixa gravar status (como o servidor).
insert into public.edition_media (id, property_id, folder_id, kind, file_name, mime_type, declared_size_bytes, status) values
  ('e5000000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000011', 'f5000000-0000-4000-8000-000000000001',
   'video', 'segredo-video.mp4', 'video/mp4', 1999000000, 'pronto');
insert into public.edition_media (id, property_id, kind, file_name, mime_type, status, caption, in_report) values
  ('e5000000-0000-4000-8000-000000000002', '95000000-0000-4000-8000-000000000002', 'foto', 'segredo-foto.jpg', 'image/jpeg', 'enviado', 'Legenda secreta', true),
  ('e5000000-0000-4000-8000-000000000003', '95000000-0000-4000-8000-000000000001', 'foto', 'segredo-erro.jpg', 'image/jpeg', 'erro', null, false),
  ('e5000000-0000-4000-8000-000000000004', '95000000-0000-4000-8000-000000000001', 'video', 'segredo-parado.mp4', 'video/mp4', 'enviando', null, false),
  ('e5000000-0000-4000-8000-000000000009', '95000000-0000-4000-8000-000000000009', 'foto', 'segredo-b.jpg', 'image/jpeg', 'enviado', null, false);
update public.edition_media set archived_at = now() where id = 'e5000000-0000-4000-8000-000000000002';

insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at, created_at) values
  ('e5000000-0000-4000-8000-000000000001', 'original',  'enviado', 2000000000, '2026-11-10 12:00-03', now()),
  ('e5000000-0000-4000-8000-000000000001', 'analise',   'enviado',  500000000, '2026-11-10 13:00-03', now()),
  ('e5000000-0000-4000-8000-000000000002', 'original',  'enviado',    5000000, '2026-10-05 12:00-03', now()),
  ('e5000000-0000-4000-8000-000000000002', 'relatorio', 'enviado',     200000, '2026-10-05 12:01-03', now()),
  ('e5000000-0000-4000-8000-000000000003', 'original',  'erro',          null, null, now()),
  ('e5000000-0000-4000-8000-000000000004', 'original',  'enviando',      null, null, now() - interval '2 days'),
  ('e5000000-0000-4000-8000-000000000009', 'original',  'enviado',    1000000, '2026-11-01 12:00-03', now());

select public.platform_admin_grant('armaz.s@teste.local', 'Teste do armazenamento no admin');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
select public.admin_equipe_conceder_suporte('armaz.p@teste.local', 'Teste do armazenamento no admin');
reset role;

-- (a) anônimo, membro e owner recebem erro nas três funções ----------------
set local role anon;
do $$
begin
  begin perform public.admin_armazenamento_clientes('{}');
    raise exception 'FALHA (a): anon chamou admin_armazenamento_clientes';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_armazenamento_cliente('c5000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): anon chamou admin_armazenamento_cliente';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): anon chamou admin_armazenamento_arquivos';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (a): anônimo não executa as funções';
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
do $$
begin
  begin perform public.admin_armazenamento_clientes('{}');
    raise exception 'FALHA (a): membro chamou admin_armazenamento_clientes';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_armazenamento_cliente('c5000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): membro leu o resumo da própria organização';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): membro leu a lista da própria organização';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (a): membro da organização recebe erro';
end $$;

select set_config('request.jwt.claims', '{"sub":"55000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  begin perform public.admin_armazenamento_clientes('{}');
    raise exception 'FALHA (a): owner chamou admin_armazenamento_clientes';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_armazenamento_cliente('c5000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): owner leu o resumo pela função do admin';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000002');
    raise exception 'FALHA (a): owner leu arquivos de outra organização';
  exception when insufficient_privilege then null; end;
  -- Funções auxiliares não são da API.
  begin perform public.armazenamento_arquivos_base('c5000000-0000-4000-8000-000000000002');
    raise exception 'FALHA (a): owner chamou a auxiliar armazenamento_arquivos_base';
  exception when insufficient_privilege then null; end;
  begin perform public.armazenamento_numeracao('c5000000-0000-4000-8000-000000000002');
    raise exception 'FALHA (a): owner chamou a auxiliar armazenamento_numeracao';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (a): owner recebe erro, inclusive nas auxiliares';
end $$;
reset role;

-- (b) superadmin e suporte: totais por cliente, com filtros ----------------
set local role authenticated;
do $$
declare
  _quem text;
  _r    record;
  _n    integer;
begin
  foreach _quem in array array['55000000-0000-4000-8000-00000000000e', '55000000-0000-4000-8000-00000000000f'] loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', _quem, 'role', 'authenticated')::text, true);

    select * into _r from public.admin_armazenamento_clientes('{}')
     where organization_id = 'c5000000-0000-4000-8000-000000000001';
    if _r.total_bytes <> 2505200000 or _r.video_bytes <> 2500000000 or _r.foto_bytes <> 5200000
       or _r.arquivos <> 2 or _r.objetos <> 4 or _r.projetos_com_arquivos <> 2
       or _r.arquivos_com_erro <> 1 or _r.envios_parados <> 1
       or _r.ultimo_envio_em <> '2026-11-10 13:00-03'::timestamptz
       or _r.client_type <> 'agencia' then
      raise exception 'FALHA (b): totais da Org A errados para %: %', _quem, row_to_json(_r);
    end if;

    select count(*) into _n from public.admin_armazenamento_clientes('{}')
     where organization_id = 'c5000000-0000-4000-8000-000000000002' and total_bytes = 1000000;
    if _n <> 1 then
      raise exception 'FALHA (b): equipe não viu a Org B';
    end if;

    select count(*) into _n from public.admin_armazenamento_clientes('{"tipo_cliente":"marca","busca":"armazenamento"}');
    if _n <> 1 then
      raise exception 'FALHA (b): filtro por tipo e busca devolveu %', _n;
    end if;
    select count(*) into _n from public.admin_armazenamento_clientes('{"com_erro":true,"busca":"ARMAZENAMENTO"}');
    if _n <> 1 then
      raise exception 'FALHA (b): filtro com_erro devolveu %', _n;
    end if;
    select count(*) into _n from public.admin_armazenamento_clientes('{"min_bytes":2000000000,"busca":"armazenamento"}');
    if _n <> 1 then
      raise exception 'FALHA (b): filtro min_bytes devolveu %', _n;
    end if;
    select count(*) into _n from public.admin_armazenamento_clientes('{"sem_envio_dias":0,"busca":"armazenamento"}');
    if _n <> 2 then
      raise exception 'FALHA (b): filtro sem_envio_dias devolveu %', _n;
    end if;

    begin perform public.admin_armazenamento_clientes('{"nome":"x"}');
      raise exception 'FALHA (b): filtro desconhecido aceito';
    exception when invalid_parameter_value then null; end;
    begin perform public.admin_armazenamento_clientes('{"tipo_cliente":"outro"}');
      raise exception 'FALHA (b): tipo_cliente inválido aceito';
    exception when invalid_parameter_value then null; end;
  end loop;
  raise notice 'OK (b): superadmin e suporte veem os totais de todos os clientes, com filtros';
end $$;

-- (c) resumo de um cliente: só métricas e números -------------------------
do $$
declare
  _quem text;
  _j    jsonb;
begin
  foreach _quem in array array['55000000-0000-4000-8000-00000000000e', '55000000-0000-4000-8000-00000000000f'] loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', _quem, 'role', 'authenticated')::text, true);

    _j := public.admin_armazenamento_cliente('c5000000-0000-4000-8000-000000000001');
    if (_j ->> 'total_bytes')::bigint <> 2505200000 or (_j ->> 'arquivos')::int <> 2
       or (_j ->> 'objetos')::int <> 4 then
      raise exception 'FALHA (c): totais errados: %', _j;
    end if;
    if (_j -> 'maior_arquivo' ->> 'media_id') <> 'e5000000-0000-4000-8000-000000000001'
       or (_j -> 'maior_arquivo' ->> 'projeto_numero')::int <> 1
       or (_j -> 'maior_arquivo' ->> 'edicao_numero')::int <> 1 then
      raise exception 'FALHA (c): maior arquivo ou numeração errados: %', _j -> 'maior_arquivo';
    end if;
    if not (_j -> 'por_projeto') @> '[{"projeto_numero":1,"edicao_numero":1,"bytes":2500000000},
                                       {"projeto_numero":2,"edicao_numero":null,"bytes":5200000}]'::jsonb then
      raise exception 'FALHA (c): árvore por projeto errada: %', _j -> 'por_projeto';
    end if;
    if (_j -> 'arquivados' ->> 'bytes')::bigint <> 5200000
       or (_j -> 'divergencia' ->> 'arquivos')::int <> 1
       or (_j -> 'pendencias' ->> 'arquivos_com_erro')::int <> 1
       or (_j -> 'pendencias' ->> 'envios_parados')::int <> 1 then
      raise exception 'FALHA (c): arquivados, divergência ou pendências errados: %', _j;
    end if;
    if not (_j -> 'histograma') @> '[{"faixa":"ate_10mb","arquivos":1},{"faixa":"1gb_10gb","arquivos":1}]'::jsonb
       or jsonb_array_length(_j -> 'histograma') <> 5
       or jsonb_array_length(_j -> 'envios_por_mes') <> 12 then
      raise exception 'FALHA (c): histograma ou envios por mês errados: %', _j;
    end if;
    if not (_j -> 'por_variante') @> '[{"variante":"relatorio","objetos":1}]'::jsonb then
      raise exception 'FALHA (c): por variante errado: %', _j -> 'por_variante';
    end if;

    if _j::text ~* '(secret|segredo|legenda|http|8000-000000000001/|r2)' then
      raise exception 'FALHA (c): resumo vazou nome, legenda, caminho ou URL: %', _j;
    end if;

    if public.admin_armazenamento_cliente('c5000000-0000-4000-8000-0000000000ff') is not null then
      raise exception 'FALHA (c): organização inexistente não devolveu nulo';
    end if;
  end loop;
  raise notice 'OK (c): resumo do cliente traz só métricas, com projeto e edição por número';
end $$;

-- (d) lista de arquivos: ordem, filtros e paginação ------------------------
do $$
declare
  _quem text;
  _j    jsonb;
begin
  foreach _quem in array array['55000000-0000-4000-8000-00000000000e', '55000000-0000-4000-8000-00000000000f'] loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', _quem, 'role', 'authenticated')::text, true);

    _j := public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001', '{}', 'mais_pesados', 1, 2);
    if (_j ->> 'total')::int <> 4 or jsonb_array_length(_j -> 'itens') <> 2
       or (_j -> 'itens' -> 0 ->> 'media_id') <> 'e5000000-0000-4000-8000-000000000001'
       or (_j -> 'itens' -> 0 ->> 'bytes')::bigint <> 2500000000
       or (_j -> 'itens' -> 0 ->> 'versoes')::int <> 2
       or (_j -> 'itens' -> 0 ->> 'pasta_id') <> 'f5000000-0000-4000-8000-000000000001'
       or (_j -> 'itens' -> 1 ->> 'media_id') <> 'e5000000-0000-4000-8000-000000000002' then
      raise exception 'FALHA (d): mais pesados errado: %', _j;
    end if;
    _j := public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001', '{}', 'mais_pesados', 2, 2);
    if jsonb_array_length(_j -> 'itens') <> 2 or (_j -> 'itens' -> 0 ->> 'bytes')::bigint <> 0 then
      raise exception 'FALHA (d): segunda página errada: %', _j;
    end if;
    if _j::text ~* '(secret|segredo|legenda|http|8000-000000000001/|r2)' then
      raise exception 'FALHA (d): lista vazou nome, legenda, caminho ou URL: %', _j;
    end if;

    _j := public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001',
            '{"status":"enviado"}', 'mais_leves', 1, 10);
    if (_j ->> 'total')::int <> 1 or (_j -> 'itens' -> 0 ->> 'media_id') <> 'e5000000-0000-4000-8000-000000000002' then
      raise exception 'FALHA (d): mais leves com status errado: %', _j;
    end if;
    _j := public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001', '{}', 'recentes', 1, 1);
    if (_j -> 'itens' -> 0 ->> 'media_id') not in ('e5000000-0000-4000-8000-000000000003', 'e5000000-0000-4000-8000-000000000004') then
      raise exception 'FALHA (d): recentes errado: %', _j;
    end if;

    if (public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001',
          '{"projeto_id":"95000000-0000-4000-8000-000000000001"}') ->> 'total')::int <> 3
       or (public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001',
          '{"edicao_id":"95000000-0000-4000-8000-000000000011"}') ->> 'total')::int <> 1
       or (public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001',
          '{"arquivados":true}') ->> 'total')::int <> 1
       or (public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001',
          '{"variante":"relatorio","no_relatorio":true,"tipo":"foto"}') ->> 'total')::int <> 1
       or (public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001',
          '{"enviado_de":"2026-11-01","enviado_ate":"2026-11-30","min_bytes":1000000000}') ->> 'total')::int <> 1
       or (public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001',
          '{"formato":"image/jpeg","tipo":""}') ->> 'total')::int <> 2 then
      raise exception 'FALHA (d): filtros da lista errados';
    end if;

    -- A lista de uma organização não traz arquivo de outra.
    if (public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000002') ->> 'total')::int <> 1 then
      raise exception 'FALHA (d): lista da Org B errada';
    end if;

    begin perform public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001', '{"nome":"x"}');
      raise exception 'FALHA (d): filtro desconhecido aceito';
    exception when invalid_parameter_value then null; end;
    begin perform public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001', '{}', 'maiores');
      raise exception 'FALHA (d): ordem inválida aceita';
    exception when invalid_parameter_value then null; end;
    begin perform public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-000000000001', '{}', 'recentes', 1, 500);
      raise exception 'FALHA (d): página de 500 itens aceita';
    exception when invalid_parameter_value then null; end;

    if public.admin_armazenamento_arquivos('c5000000-0000-4000-8000-0000000000ff') is not null then
      raise exception 'FALHA (d): organização inexistente não devolveu nulo';
    end if;
  end loop;
  raise notice 'OK (d): lista de arquivos ordena, filtra e pagina no servidor, só com métricas';
end $$;

-- (e) suporte revogado perde o acesso -------------------------------------
reset role;
update public.platform_admins set revoked_at = now()
 where user_id = '55000000-0000-4000-8000-00000000000f';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55000000-0000-4000-8000-00000000000f","role":"authenticated"}', true);
do $$
begin
  begin perform public.admin_armazenamento_clientes('{}');
    raise exception 'FALHA (e): suporte revogado leu o armazenamento';
  exception when insufficient_privilege then null; end;
  raise notice 'OK (e): suporte revogado perde o acesso';
end $$;
reset role;

rollback;

\echo '=== Fim dos testes do armazenamento no /admin ==='
