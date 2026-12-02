-- Histórico diário do armazenamento (0057, BP-54.07).
--
--   npm run supabase:test
--
-- Transação revertida no fim. A = owner da Org A, B = owner da Org B,
-- S = superadmin, P = suporte.

\echo ''
\echo '=== Testes do histórico de armazenamento (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'hist.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'hist.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'hist.s@teste.local', '{"full_name":"Superadmin S"}'),
  ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-00000000000f', 'authenticated', 'authenticated', 'hist.p@teste.local', '{"full_name":"Suporte P"}');

insert into public.organizations (id, owner_id, name) values
  ('c7000000-0000-4000-8000-000000000001', '57000000-0000-4000-8000-00000000000a', 'Org A (histórico)'),
  ('c7000000-0000-4000-8000-000000000002', '57000000-0000-4000-8000-00000000000b', 'Org B (histórico)');

insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('97000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', '57000000-0000-4000-8000-00000000000a', 'Projeto A', 'campeonato');

-- Org A: um vídeo (duas versões enviadas + uma com erro), uma foto arquivada
-- (continua no R2 e conta) e um documento. Org B: nada.
insert into public.edition_media (id, property_id, kind, file_name, mime_type, status) values
  ('e7000000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-000000000001', 'video', 'v.mp4', 'video/mp4', 'pronto'),
  ('e7000000-0000-4000-8000-000000000002', '97000000-0000-4000-8000-000000000001', 'foto', 'f.jpg', 'image/jpeg', 'enviado');
update public.edition_media set archived_at = now() where id = 'e7000000-0000-4000-8000-000000000002';

insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at) values
  ('e7000000-0000-4000-8000-000000000001', 'original', 'enviado', 3000000000, now()),
  ('e7000000-0000-4000-8000-000000000001', 'analise',  'enviado',  400000000, now()),
  ('e7000000-0000-4000-8000-000000000002', 'original', 'enviado',    6000000, now());
insert into public.edition_media_objects (media_id, variant, status) values
  ('e7000000-0000-4000-8000-000000000002', 'relatorio', 'erro');

insert into public.stored_files (id, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  ('d7000000-0000-4000-8000-000000000001', 'marca', 'c7000000-0000-4000-8000-000000000001', 'logo.png', 'x', 'enviado', 250000, now());
insert into public.stored_files (id, area, resource_id, file_name, object_key, status) values
  ('d7000000-0000-4000-8000-000000000002', 'marca', 'c7000000-0000-4000-8000-000000000001', 'logo2.png', 'x', 'enviando');

select public.platform_admin_grant('hist.s@teste.local', 'Teste do histórico de armazenamento');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
select public.admin_equipe_conceder_suporte('hist.p@teste.local', 'Teste do histórico de armazenamento');
reset role;

-- (a) o registro grava o uso enviado por tipo, com zero onde não há nada ----
do $$
declare _n integer; _r record;
begin
  _n := public.registrar_uso_de_armazenamento('2026-11-30');
  if _n < 6 then
    raise exception 'FALHA (a): esperava ao menos 6 linhas (2 orgs x 3 tipos), veio %', _n;
  end if;

  for _r in
    select tipo, bytes, objetos from public.storage_usage_daily
     where organization_id = 'c7000000-0000-4000-8000-000000000001' and dia = '2026-11-30'
  loop
    if (_r.tipo, _r.bytes, _r.objetos) not in (('video', 3400000000::bigint, 2), ('foto', 6000000::bigint, 1), ('documento', 250000::bigint, 1)) then
      raise exception 'FALHA (a): Org A % = % bytes / % objetos', _r.tipo, _r.bytes, _r.objetos;
    end if;
  end loop;

  if (select count(*) from public.storage_usage_daily
       where organization_id = 'c7000000-0000-4000-8000-000000000002' and dia = '2026-11-30'
         and bytes = 0 and objetos = 0) <> 3 then
    raise exception 'FALHA (a): Org B sem arquivos devia ter três linhas zeradas';
  end if;
  raise notice 'OK (a): uso enviado por tipo (vídeo, foto arquivada, documento) e zeros para quem não tem nada';
end $$;

-- (b) rodar de novo no mesmo dia atualiza; outro dia é outra linha ----------
do $$
begin
  update public.stored_files set status = 'enviado', size_bytes = 750000, completed_at = now()
   where id = 'd7000000-0000-4000-8000-000000000002';
  perform public.registrar_uso_de_armazenamento('2026-11-30');
  if (select bytes from public.storage_usage_daily
       where organization_id = 'c7000000-0000-4000-8000-000000000001' and dia = '2026-11-30' and tipo = 'documento') <> 1000000 then
    raise exception 'FALHA (b): a segunda rodada do dia não atualizou o documento';
  end if;
  if (select count(*) from public.storage_usage_daily
       where organization_id = 'c7000000-0000-4000-8000-000000000001' and dia = '2026-11-30') <> 3 then
    raise exception 'FALHA (b): a segunda rodada duplicou linhas';
  end if;

  perform public.registrar_uso_de_armazenamento('2026-12-01');
  if (select count(distinct dia) from public.storage_usage_daily
       where organization_id = 'c7000000-0000-4000-8000-000000000001' and dia in ('2026-11-30', '2026-12-01')) <> 2 then
    raise exception 'FALHA (b): outro dia devia gerar outra linha';
  end if;
  raise notice 'OK (b): mesma data sobrescreve, data nova acrescenta';
end $$;

-- (c) job diário agendado no pg_cron ----------------------------------------
do $$
begin
  if not exists (
    select 1 from cron.job
     where jobname = 'registrar-uso-de-armazenamento'
       and schedule = '55 2 * * *'
       and command = 'select public.registrar_uso_de_armazenamento()'
  ) then
    raise exception 'FALHA (c): job registrar-uso-de-armazenamento ausente ou diferente';
  end if;
  raise notice 'OK (c): job diário às 02:55 UTC (23:55 em Brasília)';
end $$;

-- (d) ninguém do cliente lê, grava nem roda o registro ----------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  if exists (select 1 from public.storage_usage_daily) then
    raise exception 'FALHA (d): owner leu o histórico (dado da plataforma)';
  end if;
  begin
    insert into public.storage_usage_daily (organization_id, dia, tipo, bytes)
    values ('c7000000-0000-4000-8000-000000000001', '2026-01-01', 'video', 1);
    raise exception 'FALHA (d): owner gravou no histórico';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.storage_usage_daily set bytes = 0;
    raise exception 'FALHA (d): owner alterou o histórico';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.registrar_uso_de_armazenamento();
    raise exception 'FALHA (d): owner rodou o registro';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (d): owner não lê, não grava e não roda o registro';
end $$;

-- Suporte: a leitura direta é só do superadmin; o suporte usa as funções.
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000f","role":"authenticated"}', true);
do $$
begin
  if exists (select 1 from public.storage_usage_daily) then
    raise exception 'FALHA (d): suporte leu o histórico direto';
  end if;
  raise notice 'OK (d): suporte não lê o histórico direto';
end $$;
reset role;

set local role anon;
do $$
begin
  begin
    perform 1 from public.storage_usage_daily limit 1;
    raise exception 'FALHA (d): anônimo leu o histórico';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (d): anônimo sem acesso';
end $$;
reset role;

-- (e) superadmin lê o histórico --------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"57000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
do $$
begin
  if (select count(*) from public.storage_usage_daily
       where organization_id in ('c7000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000002')
         and dia = '2026-11-30') <> 6 then
    raise exception 'FALHA (e): superadmin devia ler as 6 linhas do dia';
  end if;
  raise notice 'OK (e): superadmin lê o histórico';
end $$;
reset role;

-- (f) organização excluída leva o histórico junto --------------------------
do $$
begin
  delete from public.organizations where id = 'c7000000-0000-4000-8000-000000000002';
  if exists (select 1 from public.storage_usage_daily where organization_id = 'c7000000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (f): histórico da organização excluída ficou';
  end if;
  raise notice 'OK (f): exclusão da organização apaga o histórico';
end $$;

rollback;
