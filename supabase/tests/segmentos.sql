-- Segmentos do corte inteligente (0054, BP-7.12). Transação revertida no fim.
--
-- (a) o servidor cria trechos; a tela não cria; foto não tem trecho
-- (b) organização e projeto vêm do vídeo, não de quem grava
-- (c) lista base de categorias; "descartável" sai quando há outra categoria
-- (d) revisão: comercial altera tempos, categorias, situação e menores, com autor e data do banco
-- (e) campos da IA (nota, marcas, motivo, qualidade, origem) protegidos
-- (f) financeiro lê e não altera; outra organização não vê
-- (g) etiquetas: criadas pelo módulo, nome único por organização, arquivam
-- (h) etiqueta de outra organização não liga ao trecho; etiqueta arquivada também não
-- (i) ninguém apaga trecho nem etiqueta; a ligação sai
-- (j) tempo inválido e categoria fora da lista são recusados

\echo ''
\echo '=== Testes dos segmentos da mídia (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '7c000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'seg.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '7c000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'seg.owner.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '7c000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'seg.comercial.a@teste.local', '{"full_name":"Comercial A"}'),
  ('00000000-0000-0000-0000-000000000000', '7c000000-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'seg.financeiro.a@teste.local', '{"full_name":"Financeiro A"}');

insert into public.organizations (id, owner_id, name) values
  ('ac000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-00000000000a', 'Org A segmentos'),
  ('bc000000-0000-4000-8000-000000000002', '7c000000-0000-4000-8000-00000000000b', 'Org B segmentos');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('ac000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-00000000000c', 'comercial', 'ativo'),
  ('ac000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-00000000000d', 'financeiro', 'ativo');

insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('9c000000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-00000000000a', 'Copa A', 'campeonato'),
  ('9c000000-0000-4000-8000-000000000002', 'bc000000-0000-4000-8000-000000000002', '7c000000-0000-4000-8000-00000000000b', 'Copa B', 'campeonato');

insert into public.edition_media (id, property_id, kind, file_name) values
  ('ec100000-0000-4000-8000-000000000001', '9c000000-0000-4000-8000-000000000001', 'video', 'jogo.mp4'),
  ('ec100000-0000-4000-8000-000000000002', '9c000000-0000-4000-8000-000000000001', 'foto', 'foto.jpg'),
  ('ec100000-0000-4000-8000-000000000003', '9c000000-0000-4000-8000-000000000002', 'video', 'copa-b.mp4');

-- (a) + (b) + (c) O servidor (sem auth.uid) cria; organização e projeto do vídeo.
do $$
declare
  _s record;
begin
  insert into public.edition_segments
    (id, media_id, organization_id, property_id, start_ms, end_ms, categories, score, brands, reason, technical_quality)
  values
    ('5c000000-0000-4000-8000-000000000001', 'ec100000-0000-4000-8000-000000000001',
     'bc000000-0000-4000-8000-000000000002', '9c000000-0000-4000-8000-000000000002',
     1000, 9000, array['lance_de_jogo', 'exposicao_de_marca', 'lance_de_jogo'], 87,
     array['Marca X', ' marca x ', 'Marca Y', ''], 'Gol com a placa ao fundo', 70),
    ('5c000000-0000-4000-8000-000000000002', 'ec100000-0000-4000-8000-000000000001', null, null,
     10000, 15000, array['descartavel', 'torcida_e_publico'], 10, '{}', 'Arquibancada', 40),
    ('5c000000-0000-4000-8000-000000000003', 'ec100000-0000-4000-8000-000000000001', null, null,
     20000, 25000, array['descartavel'], 5, '{}', 'Tela preta', 10),
    ('5c000000-0000-4000-8000-000000000009', 'ec100000-0000-4000-8000-000000000003', null, null,
     0, 5000, array['bastidor'], 50, '{}', 'Outra org', 50);

  select * into _s from public.edition_segments where id = '5c000000-0000-4000-8000-000000000001';
  if _s.organization_id <> 'ac000000-0000-4000-8000-000000000001'
     or _s.property_id <> '9c000000-0000-4000-8000-000000000001' then
    raise exception 'FALHA (b): organização ou projeto aceitos de quem gravou';
  end if;
  if _s.categories <> array['lance_de_jogo', 'exposicao_de_marca'] then
    raise exception 'FALHA (c): categorias repetidas não foram unificadas: %', _s.categories;
  end if;
  if _s.brands <> array['Marca X', 'Marca Y'] and _s.brands <> array['Marca Y', 'Marca X'] then
    raise exception 'FALHA (c): marcas sem limpeza: %', _s.brands;
  end if;
  if (select categories from public.edition_segments where id = '5c000000-0000-4000-8000-000000000002') <> array['torcida_e_publico'] then
    raise exception 'FALHA (c): "descartavel" combinado com outra categoria ficou na lista';
  end if;
  if (select categories from public.edition_segments where id = '5c000000-0000-4000-8000-000000000003') <> array['descartavel'] then
    raise exception 'FALHA (c): "descartavel" sozinho foi alterado';
  end if;

  begin
    insert into public.edition_segments (media_id, start_ms, end_ms, categories)
    values ('ec100000-0000-4000-8000-000000000002', 0, 1000, array['bastidor']);
    raise exception 'FALHA (a): foto ganhou trecho';
  exception when check_violation then null;
  end;
  raise notice 'OK (a/b/c): servidor cria, organização e projeto do vídeo, regras da lista base';
end $$;

-- (d) + (e) Revisão pelo comercial (módulo crm).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
do $$
declare
  _s record;
begin
  begin
    insert into public.edition_segments (media_id, start_ms, end_ms, categories)
    values ('ec100000-0000-4000-8000-000000000001', 0, 1000, array['bastidor']);
    raise exception 'FALHA (a): a tela criou trecho';
  exception when insufficient_privilege then null;
  end;

  update public.edition_segments
     set status = 'aprovado', start_ms = 1500, contains_minors = true,
         categories = array['comemoracao', 'descartavel'], reviewed_by = '7c000000-0000-4000-8000-00000000000a'
   where id = '5c000000-0000-4000-8000-000000000001';
  select * into _s from public.edition_segments where id = '5c000000-0000-4000-8000-000000000001';
  if _s.status <> 'aprovado' or _s.start_ms <> 1500 or not _s.contains_minors then
    raise exception 'FALHA (d): revisão não gravou';
  end if;
  if _s.categories <> array['comemoracao'] then
    raise exception 'FALHA (d): marcar outra categoria não tirou o descartável: %', _s.categories;
  end if;
  if _s.reviewed_by <> '7c000000-0000-4000-8000-00000000000c' or _s.reviewed_at is null then
    raise exception 'FALHA (d): autor da revisão aceito do cliente ou sem data';
  end if;

  -- Descartar trecho descartável com outra categoria também tira o descartável.
  update public.edition_segments set categories = array['descartavel', 'bastidor'], status = 'descartado'
   where id = '5c000000-0000-4000-8000-000000000003';
  if (select categories from public.edition_segments where id = '5c000000-0000-4000-8000-000000000003') <> array['bastidor'] then
    raise exception 'FALHA (d): descartável combinado continuou na lista';
  end if;

  begin
    update public.edition_segments set score = 99 where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (e): o cliente reescreveu a nota da IA';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.edition_segments set brands = array['Outra'] where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (e): o cliente reescreveu as marcas';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.edition_segments set origin = 'manual' where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (e): o cliente trocou a origem';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.edition_segments set media_id = 'ec100000-0000-4000-8000-000000000003' where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (b): o trecho mudou de vídeo';
  exception when check_violation then null;
  end;
  raise notice 'OK (d/e): revisão com autor do banco; campos da IA protegidos';
end $$;

-- (j) Tempo e categoria inválidos.
do $$
begin
  begin
    update public.edition_segments set end_ms = 100 where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (j): fim antes do início aceito';
  exception when check_violation then null;
  end;
  begin
    update public.edition_segments set categories = array['gol'] where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (j): categoria fora da lista base aceita';
  exception when check_violation then null;
  end;
  begin
    update public.edition_segments set categories = '{}' where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (j): trecho sem categoria aceito';
  exception when check_violation then null;
  end;
  raise notice 'OK (j): tempo e categoria validados';
end $$;

-- (g) Etiquetas da organização.
do $$
begin
  insert into public.organization_tags (id, organization_id, name) values
    ('7a900000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-000000000001', '  Gol  '),
    ('7a900000-0000-4000-8000-000000000002', 'ac000000-0000-4000-8000-000000000001', 'Pênalti');
  if (select name from public.organization_tags where id = '7a900000-0000-4000-8000-000000000001') <> 'Gol' then
    raise exception 'FALHA (g): nome sem aparar';
  end if;
  begin
    insert into public.organization_tags (organization_id, name) values ('ac000000-0000-4000-8000-000000000001', 'gol');
    raise exception 'FALHA (g): etiqueta repetida aceita';
  exception when unique_violation then null;
  end;
  begin
    insert into public.organization_tags (organization_id, name) values ('bc000000-0000-4000-8000-000000000002', 'Invasora');
    raise exception 'FALHA (g): etiqueta criada em outra organização';
  exception when insufficient_privilege then null;
  end;
  update public.organization_tags set archived_at = '2000-01-01' where id = '7a900000-0000-4000-8000-000000000002';
  if (select archived_at from public.organization_tags where id = '7a900000-0000-4000-8000-000000000002') < now() - interval '1 minute' then
    raise exception 'FALHA (g): data de arquivamento aceita do cliente';
  end if;
  raise notice 'OK (g): etiquetas por organização, únicas e arquiváveis';
end $$;

-- (h) Ligação: só etiqueta ativa da mesma organização.
do $$
begin
  insert into public.edition_segment_tags (segment_id, tag_id) values
    ('5c000000-0000-4000-8000-000000000001', '7a900000-0000-4000-8000-000000000001');
  if (select organization_id from public.edition_segment_tags
       where segment_id = '5c000000-0000-4000-8000-000000000001') <> 'ac000000-0000-4000-8000-000000000001' then
    raise exception 'FALHA (h): organização da ligação não veio do trecho';
  end if;
  begin
    insert into public.edition_segment_tags (segment_id, tag_id) values
      ('5c000000-0000-4000-8000-000000000001', '7a900000-0000-4000-8000-000000000002');
    raise exception 'FALHA (h): etiqueta arquivada ligada';
  exception when check_violation then null;
  end;
  raise notice 'OK (h): ligação herda a organização e recusa etiqueta arquivada';
end $$;
reset role;

-- Etiqueta da Org B ligada a trecho da Org A: a FK composta recusa (mesmo pelo servidor).
insert into public.organization_tags (id, organization_id, name)
values ('7a900000-0000-4000-8000-000000000009', 'bc000000-0000-4000-8000-000000000002', 'Da B');
do $$
begin
  begin
    insert into public.edition_segment_tags (segment_id, tag_id) values
      ('5c000000-0000-4000-8000-000000000001', '7a900000-0000-4000-8000-000000000009');
    raise exception 'FALHA (h): etiqueta de outra organização ligada ao trecho';
  exception when foreign_key_violation then null;
  end;
  raise notice 'OK (h): etiqueta de outra organização não liga';
end $$;

-- (f) Financeiro lê e não altera; Owner B não vê a Org A.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7c000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
do $$
declare
  _n int;
begin
  select count(*) into _n from public.edition_segments where organization_id = 'ac000000-0000-4000-8000-000000000001';
  if _n <> 3 then
    raise exception 'FALHA (f): financeiro deveria ler os 3 trechos da Org A, leu %', _n;
  end if;
  update public.edition_segments set status = 'descartado' where id = '5c000000-0000-4000-8000-000000000001';
  if (select status from public.edition_segments where id = '5c000000-0000-4000-8000-000000000001') <> 'aprovado' then
    raise exception 'FALHA (f): financeiro alterou trecho';
  end if;
  begin
    insert into public.organization_tags (organization_id, name) values ('ac000000-0000-4000-8000-000000000001', 'Financeiro');
    raise exception 'FALHA (f): financeiro criou etiqueta';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"7c000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
do $$
begin
  if exists (select 1 from public.edition_segments where organization_id = 'ac000000-0000-4000-8000-000000000001')
     or exists (select 1 from public.organization_tags where organization_id = 'ac000000-0000-4000-8000-000000000001')
     or exists (select 1 from public.edition_segment_tags where organization_id = 'ac000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (f): outra organização viu trechos ou etiquetas da Org A';
  end if;
  if (select count(*) from public.edition_segments) <> 1 then
    raise exception 'FALHA (f): Owner B deveria ver só o próprio trecho';
  end if;
  raise notice 'OK (f): financeiro só lê; outra organização não vê';
end $$;

-- (i) Sem DELETE de trecho e de etiqueta; a ligação sai.
select set_config('request.jwt.claims', '{"sub":"7c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
do $$
begin
  begin
    delete from public.edition_segments where id = '5c000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (i): trecho apagado';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.organization_tags where id = '7a900000-0000-4000-8000-000000000001';
    raise exception 'FALHA (i): etiqueta apagada';
  exception when insufficient_privilege then null;
  end;
  delete from public.edition_segment_tags where segment_id = '5c000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.edition_segment_tags where segment_id = '5c000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (i): ligação não saiu';
  end if;
  raise notice 'OK (i): trecho e etiqueta não se apagam; a ligação sai';
end $$;
reset role;

-- Funções de gatilho fora da API.
do $$
declare
  _f text;
begin
  foreach _f in array array['public.tg_segmentos_regras()', 'public.tg_etiquetas_regras()', 'public.tg_etiquetas_do_trecho()'] loop
    if has_function_privilege('anon', _f, 'execute') or has_function_privilege('authenticated', _f, 'execute') then
      raise exception 'FALHA: % executável pela API', _f;
    end if;
  end loop;
  raise notice 'OK: gatilhos fora da API';
end $$;

rollback;
