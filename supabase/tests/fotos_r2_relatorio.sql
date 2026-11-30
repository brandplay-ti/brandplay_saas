-- Fotos da edição no R2 no relatório (0052, BP-7.16). Transação revertida no fim.
--
-- (a) curadoria pelo módulo; financeiro não marca foto para o relatório
-- (b) só foto pode ser marcada; patrocinador e momento de fora são recusados
-- (c) entra só a foto marcada, não arquivada, com a versão relatorio enviada
-- (d) modo público sem foto de menores (D10)
-- (e) relatório de patrocinador sem foto de outro patrocinador
-- (f) foto de outro projeto ou de relatório excluído não entra
-- (g) função só para service_role

\echo '=== Testes das fotos do R2 no relatório ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '6a000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'r2rel.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '6b000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'r2rel.owner.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '6c000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'r2rel.comercial.a@teste.local', '{"full_name":"Comercial A"}'),
  ('00000000-0000-0000-0000-000000000000', '6d000000-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'r2rel.financeiro.a@teste.local', '{"full_name":"Financeiro A"}');

insert into public.organizations (id, owner_id, name) values
  ('a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Org A fotos R2'),
  ('b6000000-0000-4000-8000-000000000002', '6b000000-0000-4000-8000-00000000000b', 'Org B fotos R2');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('a6000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'comercial', 'ativo'),
  ('a6000000-0000-4000-8000-000000000001', '6d000000-0000-4000-8000-00000000000d', 'financeiro', 'ativo');

insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('96000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Copa A', 'campeonato'),
  ('96000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Copa A outra', 'campeonato'),
  ('96000000-0000-4000-8000-000000000003', 'b6000000-0000-4000-8000-000000000002', '6b000000-0000-4000-8000-00000000000b', 'Copa B', 'campeonato');

insert into public.sponsors (id, organization_id, owner_id, name) values
  ('56000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Marca A1'),
  ('56000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Marca A2 concorrente'),
  ('56000000-0000-4000-8000-000000000003', 'b6000000-0000-4000-8000-000000000002', '6b000000-0000-4000-8000-00000000000b', 'Marca B');

insert into public.property_events (id, organization_id, owner_id, property_id, title, starts_at) values
  ('e6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', '96000000-0000-4000-8000-000000000001', 'Abertura', now()),
  ('e6000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', '96000000-0000-4000-8000-000000000002', 'Abertura outra', now());

-- Mídias da Copa A, criadas pelo Comercial A (módulo crm):
--   1 geral, marcada               → entra
--   2 menores, marcada             → só fora do modo público
--   3 Marca A1, marcada            → entra, do patrocinador no relatório da A1
--   4 Marca A2, marcada            → não entra no relatório da A1
--   5 não marcada                  → não entra
--   6 marcada, sem versão relatorio → não entra
--   7 marcada e arquivada          → não entra
--   8 vídeo                        → não pode ser marcado
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"6c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);

do $$
begin
  insert into public.edition_media (id, property_id, kind, file_name) values
    ('e6100000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001', 'foto', 'geral.jpg'),
    ('e6100000-0000-4000-8000-000000000002', '96000000-0000-4000-8000-000000000001', 'foto', 'criancas.jpg'),
    ('e6100000-0000-4000-8000-000000000003', '96000000-0000-4000-8000-000000000001', 'foto', 'marca-a1.jpg'),
    ('e6100000-0000-4000-8000-000000000004', '96000000-0000-4000-8000-000000000001', 'foto', 'marca-a2.jpg'),
    ('e6100000-0000-4000-8000-000000000005', '96000000-0000-4000-8000-000000000001', 'foto', 'fora.jpg'),
    ('e6100000-0000-4000-8000-000000000006', '96000000-0000-4000-8000-000000000001', 'foto', 'sem-versao.jpg'),
    ('e6100000-0000-4000-8000-000000000007', '96000000-0000-4000-8000-000000000001', 'foto', 'arquivada.jpg'),
    ('e6100000-0000-4000-8000-000000000008', '96000000-0000-4000-8000-000000000001', 'video', 'jogo.mp4');

  -- (a) O comercial faz a curadoria.
  update public.edition_media
     set in_report = true, caption = 'Abertura geral', event_id = 'e6000000-0000-4000-8000-000000000001',
         tags = array['Torcida']
   where id = 'e6100000-0000-4000-8000-000000000001';
  update public.edition_media set in_report = true, contains_minors = true
   where id = 'e6100000-0000-4000-8000-000000000002';
  update public.edition_media set in_report = true, sponsor_id = '56000000-0000-4000-8000-000000000001'
   where id = 'e6100000-0000-4000-8000-000000000003';
  update public.edition_media set in_report = true, sponsor_id = '56000000-0000-4000-8000-000000000002'
   where id = 'e6100000-0000-4000-8000-000000000004';
  update public.edition_media set in_report = true
   where id in ('e6100000-0000-4000-8000-000000000006', 'e6100000-0000-4000-8000-000000000007');
  update public.edition_media set archived_at = now()
   where id = 'e6100000-0000-4000-8000-000000000007';
  if (select count(*) from public.edition_media where in_report) <> 6 then
    raise exception 'FALHA (a): comercial não marcou as fotos para o relatório';
  end if;
  raise notice 'OK (a): módulo faz a curadoria da foto do R2';

  -- (b) Vídeo não vai para o relatório por aqui.
  begin
    update public.edition_media set in_report = true where id = 'e6100000-0000-4000-8000-000000000008';
    raise exception 'FALHA (b): vídeo marcado para o relatório';
  exception when check_violation then null;
  end;
  begin
    update public.edition_media set sponsor_id = '56000000-0000-4000-8000-000000000003'
     where id = 'e6100000-0000-4000-8000-000000000005';
    raise exception 'FALHA (b): foto ligada a patrocinador de outra organização';
  exception when foreign_key_violation then null;
  end;
  begin
    update public.edition_media set event_id = 'e6000000-0000-4000-8000-000000000002'
     where id = 'e6100000-0000-4000-8000-000000000005';
    raise exception 'FALHA (b): foto ligada a momento de outro projeto';
  exception when foreign_key_violation then null;
  end;
  begin
    update public.edition_media set tags = array['1','2','3','4','5','6','7','8','9','10','11','12','13']
     where id = 'e6100000-0000-4000-8000-000000000005';
    raise exception 'FALHA (b): foto com mais de 12 etiquetas';
  exception when check_violation then null;
  end;
  raise notice 'OK (b): só foto é marcada; patrocinador e momento de fora recusados';
end;
$$;

-- (a) O financeiro lê, mas não muda a curadoria (padrão 7).
select set_config('request.jwt.claims', '{"sub":"6d000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
update public.edition_media set in_report = true where id = 'e6100000-0000-4000-8000-000000000005';
update public.edition_media set contains_minors = false where id = 'e6100000-0000-4000-8000-000000000002';
reset role;
-- Daqui até (g), papel do servidor: sem usuário no JWT.
select set_config('request.jwt.claims', '', true);

do $$
begin
  if (select in_report from public.edition_media where id = 'e6100000-0000-4000-8000-000000000005')
     or not (select contains_minors from public.edition_media where id = 'e6100000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (a): financeiro mudou a curadoria da foto';
  end if;
  raise notice 'OK (a): financeiro não muda a curadoria';
end;
$$;

-- Objetos no R2: só o servidor grava (0049). A foto 6 só tem o original.
insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at)
select m.id, v.variant, 'enviado', 1000, now()
  from public.edition_media m
  cross join (values ('original'), ('relatorio')) v(variant)
 where m.kind = 'foto'
   and m.property_id = '96000000-0000-4000-8000-000000000001'
   and not (m.id = 'e6100000-0000-4000-8000-000000000006' and v.variant = 'relatorio');

-- Foto marcada na Copa B, com versão de relatório: não pode aparecer na Copa A.
insert into public.edition_media (id, property_id, kind, file_name, in_report)
values ('e6100000-0000-4000-8000-000000000009', '96000000-0000-4000-8000-000000000003', 'foto', 'copa-b.jpg', true);
insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at)
values ('e6100000-0000-4000-8000-000000000009', 'relatorio', 'enviado', 1000, now());

insert into public.reports (id, property_id, sponsor_id, title, status, access_mode) values
  ('a6a00000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001', null, 'Copa A geral', 'publicado', 'publico'),
  ('a6a00000-0000-4000-8000-000000000002', '96000000-0000-4000-8000-000000000001', '56000000-0000-4000-8000-000000000001', 'Copa A × Marca A1', 'publicado', 'organizacao'),
  ('a6a00000-0000-4000-8000-000000000003', '96000000-0000-4000-8000-000000000001', null, 'Copa A excluído', 'rascunho', 'organizacao');
update public.reports set status = 'excluido' where id = 'a6a00000-0000-4000-8000-000000000003';

do $$
declare
  _priv  jsonb := public.report_landing_fotos_r2('a6a00000-0000-4000-8000-000000000001', false);
  _pub   jsonb := public.report_landing_fotos_r2('a6a00000-0000-4000-8000-000000000001', true);
  _a1    jsonb := public.report_landing_fotos_r2('a6a00000-0000-4000-8000-000000000002', false);
  _ids   text[];
  _geral jsonb;
begin
  -- (c) Geral, menores, A1 e A2 no relatório geral privado; nada mais.
  select array_agg(f->>'id' order by f->>'id') into _ids from jsonb_array_elements(_priv) f;
  if _ids is distinct from array[
       'e6100000-0000-4000-8000-000000000001', 'e6100000-0000-4000-8000-000000000002',
       'e6100000-0000-4000-8000-000000000003', 'e6100000-0000-4000-8000-000000000004'] then
    raise exception 'FALHA (c): fotos do relatório geral: %', _ids;
  end if;
  select f into _geral from jsonb_array_elements(_priv) f where f->>'id' = 'e6100000-0000-4000-8000-000000000001';
  if _geral->>'chave' <> 'a6000000-0000-4000-8000-000000000001/96000000-0000-4000-8000-000000000001/'
                        || '96000000-0000-4000-8000-000000000001/e6100000-0000-4000-8000-000000000001/relatorio' then
    raise exception 'FALHA (c): a página não recebe a chave da versão relatorio: %', _geral->>'chave';
  end if;
  if _geral->>'legenda' <> 'Abertura geral' or _geral->>'momento_id' <> 'e6000000-0000-4000-8000-000000000001'
     or _geral->'etiquetas' <> '["Torcida"]'::jsonb then
    raise exception 'FALHA (c): curadoria não chegou à página: %', _geral;
  end if;
  if _priv::text ~ '/original' or _priv::text ~ 'arquivada|sem-versao|fora\.jpg' then
    raise exception 'FALHA (c): original, arquivada ou não marcada na página';
  end if;
  raise notice 'OK (c): só foto marcada, ativa, pela versão relatorio';

  -- (d) Público: sem a foto de menores.
  if _pub::text ~ 'e6100000-0000-4000-8000-000000000002' or jsonb_array_length(_pub) <> 3 then
    raise exception 'FALHA (d): foto com menores no modo público: %', _pub;
  end if;
  raise notice 'OK (d): modo público sem menores';

  -- (e) Relatório da Marca A1: geral, menores (não público) e A1 primeiro; nunca A2.
  if _a1::text ~ 'e6100000-0000-4000-8000-000000000004' then
    raise exception 'FALHA (e): foto do concorrente no relatório da Marca A1';
  end if;
  if _a1->0->>'id' <> 'e6100000-0000-4000-8000-000000000003' or (_a1->0->>'do_patrocinador')::boolean is not true then
    raise exception 'FALHA (e): foto da Marca A1 não vem primeiro e marcada como dela: %', _a1;
  end if;
  raise notice 'OK (e): relatório de patrocinador sem foto de outro patrocinador';

  -- (f) Outro projeto e relatório excluído.
  if _priv::text ~ 'e6100000-0000-4000-8000-000000000009' then
    raise exception 'FALHA (f): foto de outro projeto no relatório';
  end if;
  if public.report_landing_fotos_r2('a6a00000-0000-4000-8000-000000000003', false) <> '[]'::jsonb then
    raise exception 'FALHA (f): relatório excluído devolveu fotos';
  end if;
  raise notice 'OK (f): sem foto de outro projeto nem de relatório excluído';
end;
$$;

-- (g) Só service_role executa a função.
set local role anon;
do $$
begin
  begin
    perform public.report_landing_fotos_r2('a6a00000-0000-4000-8000-000000000001', true);
    raise exception 'FALHA (g): anon executou report_landing_fotos_r2';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"6c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.report_landing_fotos_r2('a6a00000-0000-4000-8000-000000000001', false);
    raise exception 'FALHA (g): authenticated executou report_landing_fotos_r2';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (g): função só para service_role';
end;
$$;
reset role;

rollback;
