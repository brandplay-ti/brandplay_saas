-- Migração do Storage para o R2 (0064, BP-54.15). Transação revertida no fim.
--
-- (a) cliente (anon, authenticated) não lê os itens nem o token nem executa as funções
-- (b) inventário: um item por referência, com área e dono da linha; URL vira caminho;
--     sem objeto, sem dono e objeto sem referência ficam listados, sem cópia
-- (c) BrandTrack: mídia e detecção do mesmo projeto e caminho dividem um item;
--     logo da organização e peça do kit no mesmo caminho ficam em itens separados
-- (d) PDF de contrato antigo sem coluna: só o mais recente, e só com pdf_path vazio
-- (e) reexecutar não duplica
-- (f) concluir exige o arquivo enviado; troca a coluna para r2:<id> e o gatilho aceita
-- (g) coluna trocada pela tela durante a cópia: a cópia é descartada (fila de órfãos)
-- (h) referência que sumiu antes da cópia fica descartada no inventário seguinte
-- (i) desfazer devolve as colunas ao caminho antigo e a cópia sai

\echo '=== Testes da migração do Storage para o R2 ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '6e000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'mig.owner@teste.local', '{"full_name":"Owner Mig"}');

insert into public.organizations (id, owner_id, name, logo_path) values
  ('a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e', 'Org migração', 'a9000000-0000-4000-8000-000000000001/logo-1.png');

insert into public.organization_brand_assets (organization_id, kind, storage_path) values
  ('a9000000-0000-4000-8000-000000000001', 'horizontal', 'a9000000-0000-4000-8000-000000000001/logo-1.png');

insert into public.sponsors (id, organization_id, owner_id, name, logo_path) values
  ('59000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e', 'Marca M',
   'http://localhost:8010/storage/v1/object/public/sponsor-logos/6e000000-0000-4000-8000-00000000000e/marca-m.png?t=1');

insert into public.contracts (id, organization_id, owner_id, sponsor_id, title, brand, status, file_path) values
  ('c9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e',
   '59000000-0000-4000-8000-000000000001', 'Contrato M1', 'Marca M', 'ativo',
   '6e000000-0000-4000-8000-00000000000e/c9000000-0000-4000-8000-000000000001-1.pdf'),
  ('c9000000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e',
   '59000000-0000-4000-8000-000000000001', 'Contrato M2', 'Marca M', 'ativo', 'sumiu/do-bucket.pdf');

insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('19000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e', 'Copa M', 'clube');

insert into public.stored_files (id, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  ('f9000000-0000-4000-8000-000000000001', 'projetos', '19000000-0000-4000-8000-000000000001', 'ja-no-r2.jpg', '', 'enviado', 10, now());

insert into public.property_media (id, property_id, owner_id, media_type, storage_path) values
  ('79000000-0000-4000-8000-000000000001', '19000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e', 'photo',
   '6e000000-0000-4000-8000-00000000000e/19000000-0000-4000-8000-000000000001/foto.jpg'),
  ('79000000-0000-4000-8000-000000000002', '19000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e', 'photo',
   'r2:f9000000-0000-4000-8000-000000000001');

insert into public.brandtrack_events (id, organization_id, owner_id, name) values
  ('e9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e', 'Jogo M');

insert into public.brandtrack_media (id, organization_id, owner_id, event_id, title, media_type, storage_path) values
  ('b9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e',
   'e9000000-0000-4000-8000-000000000001', 'foto', 'image', '6e000000-0000-4000-8000-00000000000e/bt-1.jpg'),
  ('b9000000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e',
   null, 'sem projeto', 'image', '6e000000-0000-4000-8000-00000000000e/bt-2.jpg');

insert into public.brandtrack_detections (id, organization_id, owner_id, media_id, brand_name, evidence_path) values
  ('d9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', '6e000000-0000-4000-8000-00000000000e',
   'b9000000-0000-4000-8000-000000000001', 'Marca M', '6e000000-0000-4000-8000-00000000000e/bt-1.jpg');

-- Objetos no Storage (como o storage-api grava).
insert into storage.objects (bucket_id, name, owner, metadata, created_at) values
  ('org-logos', 'a9000000-0000-4000-8000-000000000001/logo-1.png', '6e000000-0000-4000-8000-00000000000e',
   '{"size": 1000, "mimetype": "image/png"}', now()),
  ('sponsor-logos', '6e000000-0000-4000-8000-00000000000e/marca-m.png', '6e000000-0000-4000-8000-00000000000e',
   '{"size": 2000, "mimetype": "image/png"}', now()),
  ('contracts', '6e000000-0000-4000-8000-00000000000e/c9000000-0000-4000-8000-000000000001-1.pdf', '6e000000-0000-4000-8000-00000000000e',
   '{"size": 3000, "mimetype": "application/pdf"}', now()),
  ('contracts', '6e000000-0000-4000-8000-00000000000e/c9000000-0000-4000-8000-000000000002/contrato-1.pdf', null,
   '{"size": 4000, "mimetype": "application/pdf"}', now() - interval '2 days'),
  ('contracts', '6e000000-0000-4000-8000-00000000000e/c9000000-0000-4000-8000-000000000002/contrato-2.pdf', null,
   '{"size": 4100, "mimetype": "application/pdf"}', now() - interval '1 day'),
  ('property-media', '6e000000-0000-4000-8000-00000000000e/19000000-0000-4000-8000-000000000001/foto.jpg', '6e000000-0000-4000-8000-00000000000e',
   '{"size": 5000, "mimetype": "image/jpeg"}', now()),
  ('brandtrack-media', '6e000000-0000-4000-8000-00000000000e/bt-1.jpg', '6e000000-0000-4000-8000-00000000000e',
   '{"size": 6000, "mimetype": "image/jpeg"}', now()),
  ('brandtrack-media', '6e000000-0000-4000-8000-00000000000e/bt-2.jpg', '6e000000-0000-4000-8000-00000000000e',
   '{"size": 6100, "mimetype": "image/jpeg"}', now()),
  ('sponsor-documents', 'a9000000-0000-4000-8000-000000000001/solto.pdf', null,
   '{"size": 7000, "mimetype": "application/pdf"}', now());

do $$
declare
  _falhou boolean;
  _r jsonb;
  _n integer;
  _item public.storage_r2_migracao;
  _arquivo uuid;
  _chave text;
begin
  -- (a) nada do lado do cliente
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"sub":"6e000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
  foreach _r in array array['"select count(*) from public.storage_r2_migracao"', '"select token from public.storage_r2_migracao_config"',
                            '"select public.storage_r2_migracao_inventariar()"', '"select public.storage_r2_migracao_reabrir()"', '"select public.storage_r2_migracao_desfazer()"',
                            '"select public.storage_r2_migracao_concluir(gen_random_uuid())"']::jsonb[] loop
    begin
      execute _r #>> '{}';
      _falhou := false;
    exception when insufficient_privilege then
      _falhou := true;
    end;
    if not _falhou then raise exception '(a) FALHOU: authenticated executou %', _r #>> '{}'; end if;
  end loop;
  reset role;
  set local role anon;
  begin
    perform public.storage_r2_migracao_inventariar();
    _falhou := false;
  exception when insufficient_privilege then
    _falhou := true;
  end;
  reset role;
  if not _falhou then raise exception '(a) FALHOU: anon inventariou'; end if;
  raise notice '(a) OK: cliente não lê nem executa a migração';

  -- (b) inventário
  _r := public.storage_r2_migracao_inventariar();

  select * into _item from public.storage_r2_migracao
   where grupo = 'contracts:file_path:c9000000-0000-4000-8000-000000000001';
  if _item.situacao <> 'pendente' or _item.area <> 'contratos' or _item.resource_id <> 'c9000000-0000-4000-8000-000000000001'
     or _item.tamanho_bytes <> 3000 or _item.mime_type <> 'application/pdf'
     or _item.criado_por <> '6e000000-0000-4000-8000-00000000000e' then
    raise exception '(b) FALHOU: contrato com arquivo: %', row_to_json(_item);
  end if;

  select * into _item from public.storage_r2_migracao where grupo = 'sponsors:logo_path:59000000-0000-4000-8000-000000000001';
  if _item.caminho <> '6e000000-0000-4000-8000-00000000000e/marca-m.png' or _item.situacao <> 'pendente'
     or _item.area <> 'patrocinadores' or _item.bucket <> 'sponsor-logos' then
    raise exception '(b) FALHOU: URL do logo não virou caminho: %', row_to_json(_item);
  end if;

  if (select situacao from public.storage_r2_migracao where grupo = 'contracts:file_path:c9000000-0000-4000-8000-000000000002') <> 'sem_objeto' then
    raise exception '(b) FALHOU: referência sem objeto não ficou sem_objeto';
  end if;
  if (select situacao from public.storage_r2_migracao where grupo = 'brandtrack:sem-projeto') <> 'sem_dono' then
    raise exception '(b) FALHOU: mídia sem projeto não ficou sem_dono';
  end if;
  select * into _item from public.storage_r2_migracao where grupo = '-' and bucket = 'sponsor-documents';
  if _item.caminho <> 'a9000000-0000-4000-8000-000000000001/solto.pdf' or _item.situacao <> 'sem_referencia'
     or _item.area is not null or _item.resource_id is not null then
    raise exception '(b) FALHOU: objeto sem referência: %', row_to_json(_item);
  end if;
  -- Os dois sem referência: o documento solto e o PDF de contrato que não é o mais recente.
  if (select count(*) from public.storage_r2_migracao where grupo = '-') <> 2
     or not exists (select 1 from public.storage_r2_migracao where grupo = '-' and caminho like '%/contrato-1.pdf') then
    raise exception '(b) FALHOU: objeto referenciado listado como sem referência';
  end if;
  if exists (select 1 from public.storage_r2_migracao where grupo like 'property_media:storage_path:79000000-0000-4000-8000-000000000002') then
    raise exception '(b) FALHOU: referência já no R2 entrou no inventário';
  end if;
  raise notice '(b) OK: um item por referência; sem objeto, sem dono e sem referência listados';

  -- (c) BrandTrack junto; marca separada
  select * into _item from public.storage_r2_migracao where grupo = 'brandtrack:e9000000-0000-4000-8000-000000000001';
  if jsonb_array_length(_item.referencias) <> 2 or _item.area <> 'brandtrack'
     or _item.resource_id <> 'e9000000-0000-4000-8000-000000000001' then
    raise exception '(c) FALHOU: BrandTrack: %', row_to_json(_item);
  end if;
  if (select count(*) from public.storage_r2_migracao
       where bucket = 'org-logos' and caminho = 'a9000000-0000-4000-8000-000000000001/logo-1.png') <> 2 then
    raise exception '(c) FALHOU: logo e peça do kit deveriam ter itens próprios';
  end if;
  raise notice '(c) OK: BrandTrack divide o arquivo; marca não';

  -- (d) PDF antigo de contrato
  select count(*) into _n from public.storage_r2_migracao where grupo = 'contracts:pdf_path:c9000000-0000-4000-8000-000000000002';
  select * into _item from public.storage_r2_migracao where grupo = 'contracts:pdf_path:c9000000-0000-4000-8000-000000000002';
  if _n <> 1 or _item.caminho not like '%/contrato-2.pdf' or (_item.referencias -> 0 ->> 'valor') is not null then
    raise exception '(d) FALHOU: PDF antigo: %', row_to_json(_item);
  end if;
  raise notice '(d) OK: só o PDF mais recente do contrato';

  -- (e) reexecutar
  select count(*) into _n from public.storage_r2_migracao;
  perform public.storage_r2_migracao_inventariar();
  if (select count(*) from public.storage_r2_migracao) <> _n then
    raise exception '(e) FALHOU: o inventário duplicou itens';
  end if;
  raise notice '(e) OK: inventário reexecutável';

  -- (f) concluir
  select * into _item from public.storage_r2_migracao where grupo = 'brandtrack:e9000000-0000-4000-8000-000000000001';
  insert into public.stored_files (area, resource_id, file_name, mime_type, object_key, status)
  values ('brandtrack', 'e9000000-0000-4000-8000-000000000001', 'bt-1.jpg', 'image/jpeg', '', 'enviando')
  returning id into _arquivo;
  update public.storage_r2_migracao set stored_file_id = _arquivo, situacao = 'copiando' where id = _item.id;
  begin
    perform public.storage_r2_migracao_concluir(_item.id);
    _falhou := false;
  exception when object_not_in_prerequisite_state then
    _falhou := true;
  end;
  if not _falhou then raise exception '(f) FALHOU: concluiu sem o arquivo enviado'; end if;

  update public.stored_files set status = 'enviado', size_bytes = 6000, completed_at = now() where id = _arquivo;
  if public.storage_r2_migracao_concluir(_item.id) <> 'migrado' then
    raise exception '(f) FALHOU: não migrou';
  end if;
  if (select storage_path from public.brandtrack_media where id = 'b9000000-0000-4000-8000-000000000001') <> 'r2:' || _arquivo
     or (select evidence_path from public.brandtrack_detections where id = 'd9000000-0000-4000-8000-000000000001') <> 'r2:' || _arquivo
     or (select migrado_em from public.storage_r2_migracao where id = _item.id) is null then
    raise exception '(f) FALHOU: colunas não trocadas';
  end if;

  select * into _item from public.storage_r2_migracao where grupo = 'contracts:pdf_path:c9000000-0000-4000-8000-000000000002';
  insert into public.stored_files (area, resource_id, file_name, mime_type, object_key, status, size_bytes, completed_at)
  values ('contratos', 'c9000000-0000-4000-8000-000000000002', 'contrato-2.pdf', 'application/pdf', '', 'enviado', 4100, now())
  returning id into _arquivo;
  update public.storage_r2_migracao set stored_file_id = _arquivo, situacao = 'copiando' where id = _item.id;
  perform public.storage_r2_migracao_concluir(_item.id);
  if (select pdf_path from public.contracts where id = 'c9000000-0000-4000-8000-000000000002') <> 'r2:' || _arquivo then
    raise exception '(f) FALHOU: pdf_path do contrato não preenchido';
  end if;

  -- Já migrado: o inventário seguinte não lista de novo nem mexe.
  perform public.storage_r2_migracao_inventariar();
  if (select situacao from public.storage_r2_migracao where id = _item.id) <> 'migrado' then
    raise exception '(f) FALHOU: item migrado mudou no inventário';
  end if;
  raise notice '(f) OK: concluir troca as colunas, com o arquivo enviado';

  -- (g) tela trocou a coluna durante a cópia
  select * into _item from public.storage_r2_migracao where grupo = 'contracts:file_path:c9000000-0000-4000-8000-000000000001';
  insert into public.stored_files (area, resource_id, file_name, mime_type, object_key, status, size_bytes, completed_at)
  values ('contratos', 'c9000000-0000-4000-8000-000000000001', 'copia.pdf', 'application/pdf', '', 'enviado', 3000, now())
  returning id, object_key into _arquivo, _chave;
  update public.storage_r2_migracao set stored_file_id = _arquivo, situacao = 'copiando' where id = _item.id;
  update public.contracts set file_path = '6e000000-0000-4000-8000-00000000000e/outro.pdf' where id = 'c9000000-0000-4000-8000-000000000001';
  if public.storage_r2_migracao_concluir(_item.id) <> 'descartado' then
    raise exception '(g) FALHOU: deveria descartar';
  end if;
  if exists (select 1 from public.stored_files where id = _arquivo)
     or not exists (select 1 from public.r2_orphan_objects where object_key = _chave) then
    raise exception '(g) FALHOU: cópia não foi para a fila de órfãos';
  end if;
  if (select file_path from public.contracts where id = 'c9000000-0000-4000-8000-000000000001') <> '6e000000-0000-4000-8000-00000000000e/outro.pdf' then
    raise exception '(g) FALHOU: a coluna da tela foi sobrescrita';
  end if;
  raise notice '(g) OK: troca feita pela tela vence; a cópia sai';

  -- (h) referência apagada antes da cópia
  update public.sponsors set logo_path = null where id = '59000000-0000-4000-8000-000000000001';
  perform public.storage_r2_migracao_inventariar();
  if (select situacao from public.storage_r2_migracao where grupo = 'sponsors:logo_path:59000000-0000-4000-8000-000000000001') <> 'descartado' then
    raise exception '(h) FALHOU: item sem referência não foi descartado';
  end if;
  if (select situacao from public.storage_r2_migracao
       where bucket = 'sponsor-logos' and caminho = '6e000000-0000-4000-8000-00000000000e/marca-m.png' and grupo = '-') <> 'sem_referencia' then
    raise exception '(h) FALHOU: o objeto que perdeu a referência deveria ficar sem_referencia';
  end if;
  raise notice '(h) OK: referência que sumiu descarta o item';

  -- (i) desfazer: as colunas migradas voltam ao caminho antigo
  select stored_file_id into _arquivo from public.storage_r2_migracao where grupo = 'brandtrack:e9000000-0000-4000-8000-000000000001';
  if public.storage_r2_migracao_desfazer() <> 2 then
    raise exception '(i) FALHOU: deveria desfazer 2 itens';
  end if;
  if (select storage_path from public.brandtrack_media where id = 'b9000000-0000-4000-8000-000000000001') <> '6e000000-0000-4000-8000-00000000000e/bt-1.jpg'
     or (select evidence_path from public.brandtrack_detections where id = 'd9000000-0000-4000-8000-000000000001') <> '6e000000-0000-4000-8000-00000000000e/bt-1.jpg'
     or (select pdf_path from public.contracts where id = 'c9000000-0000-4000-8000-000000000002') is not null
     or exists (select 1 from public.stored_files where id = _arquivo)
     or exists (select 1 from public.storage_r2_migracao where situacao = 'migrado') then
    raise exception '(i) FALHOU: desfazer não devolveu as colunas';
  end if;
  -- E o inventário seguinte lista de novo.
  perform public.storage_r2_migracao_inventariar();
  if (select situacao from public.storage_r2_migracao where grupo = 'brandtrack:e9000000-0000-4000-8000-000000000001') <> 'pendente' then
    raise exception '(i) FALHOU: item desfeito não voltou à fila';
  end if;
  raise notice '(i) OK: desfazer devolve as colunas ao Storage';
end;
$$;

rollback;
