-- Arquivos hoje públicos no R2 (0062, BP-54.13, ADR-0018).
-- Transação revertida no fim.
--
-- (a) versões: área, dono e organização vêm do original; só projetos e
--     ativos têm versões; uma de cada por original; apagar o original apaga
--     as versões e põe as chaves na fila de órfãos
-- (b) colunas novas seguem o gatilho da 0059: foto do projeto, foto do
--     ativo, logo da organização, peça do kit, logo do patrocinador e da
--     marca do BrandTrack só aceitam arquivo da área e do dono da linha
-- (c) dono apagado (projeto, ativo, marca do BrandTrack) leva os arquivos
-- (d) media_kit_arquivos: o conjunto da página e só ele — projeto não
--     publicado, foto com menores, ativo de outro projeto e patrocinador sem
--     contrato nem cota não entram; do R2, a foto só pelas versões e o logo
--     pelo original; caminho antigo sai como está
-- (e) media_kit_arquivos só para service_role
-- (f) anônimo não lê foto marcada com menores no media kit (policy)

\echo '=== Testes dos arquivos públicos no R2 ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '6c000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'pub.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '6d000000-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'pub.owner.b@teste.local', '{"full_name":"Owner B"}');

insert into public.organizations (id, owner_id, name, client_type) values
  ('a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Org A públicos', 'agencia'),
  ('b8000000-0000-4000-8000-000000000002', '6d000000-0000-4000-8000-00000000000d', 'Org B públicos', 'agencia');

-- Projeto publicado (P1), não publicado (P2) e de outra organização (PB).
insert into public.sports_properties (id, organization_id, owner_id, name, category, is_published, public_slug) values
  ('18000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Copa A', 'clube', true, 'copa-a-teste'),
  ('18000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Copa rascunho', 'clube', false, 'copa-rascunho-teste'),
  ('18000000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000002', '6d000000-0000-4000-8000-00000000000d', 'Copa B', 'clube', true, 'copa-b-teste');

insert into public.assets (id, organization_id, owner_id, name, category) values
  ('28000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Placa', 'Placa'),
  ('28000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Backdrop', 'Backdrop');

insert into public.asset_allocations (asset_id, property_id, organization_id) values
  ('28000000-0000-4000-8000-000000000001', '18000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001'),
  ('28000000-0000-4000-8000-000000000002', '18000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000001');

insert into public.sponsors (id, organization_id, owner_id, name) values
  ('58000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Com contrato'),
  ('58000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Com cota'),
  ('58000000-0000-4000-8000-000000000003', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Sem vínculo');

insert into public.contracts (organization_id, owner_id, sponsor_id, property_id, title, brand, status) values
  ('a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', '58000000-0000-4000-8000-000000000001',
   '18000000-0000-4000-8000-000000000001', 'Contrato', 'Com contrato', 'ativo');

insert into public.sponsorship_tiers (id, organization_id, owner_id, property_id, name) values
  ('38000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c',
   '18000000-0000-4000-8000-000000000001', 'Ouro');
insert into public.tier_sales (organization_id, owner_id, tier_id, sponsor_id) values
  ('a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c',
   '38000000-0000-4000-8000-000000000001', '58000000-0000-4000-8000-000000000002');

insert into public.brandtrack_brands (id, organization_id, owner_id, name) values
  ('48000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Marca BT');

-- Arquivos (como a Edge Function grava, service role).
insert into public.stored_files (id, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  -- galeria de P1: foto, foto com menores, vídeo
  ('f8000000-0000-4000-8000-000000000001', 'projetos', '18000000-0000-4000-8000-000000000001', 'foto.jpg', '', 'enviado', 1000, now()),
  ('f8000000-0000-4000-8000-000000000002', 'projetos', '18000000-0000-4000-8000-000000000001', 'menores.jpg', '', 'enviado', 1000, now()),
  ('f8000000-0000-4000-8000-000000000003', 'projetos', '18000000-0000-4000-8000-000000000001', 'video.mp4', '', 'enviado', 5000, now()),
  -- fotos dos ativos
  ('f8000000-0000-4000-8000-000000000004', 'ativos', '28000000-0000-4000-8000-000000000001', 'placa.jpg', '', 'enviado', 900, now()),
  ('f8000000-0000-4000-8000-000000000005', 'ativos', '28000000-0000-4000-8000-000000000002', 'backdrop.jpg', '', 'enviado', 900, now()),
  -- logos
  ('f8000000-0000-4000-8000-000000000006', 'patrocinadores', '58000000-0000-4000-8000-000000000001', 'logo1.png', '', 'enviado', 50, now()),
  ('f8000000-0000-4000-8000-000000000007', 'patrocinadores', '58000000-0000-4000-8000-000000000002', 'logo2.png', '', 'enviado', 50, now()),
  ('f8000000-0000-4000-8000-000000000008', 'patrocinadores', '58000000-0000-4000-8000-000000000003', 'logo3.png', '', 'enviado', 50, now()),
  ('f8000000-0000-4000-8000-000000000009', 'marca', 'a8000000-0000-4000-8000-000000000001', 'org.png', '', 'enviado', 50, now()),
  ('f8000000-0000-4000-8000-000000000010', 'marca', 'a8000000-0000-4000-8000-000000000001', 'horizontal.png', '', 'enviado', 50, now()),
  ('f8000000-0000-4000-8000-000000000011', 'brandtrack_marcas', '48000000-0000-4000-8000-000000000001', 'bt.png', '', 'enviado', 50, now()),
  ('f8000000-0000-4000-8000-000000000012', 'marca', 'b8000000-0000-4000-8000-000000000002', 'org-b.png', '', 'enviado', 50, now());

-- Versões: a área e o dono enviados são descartados, vêm do original.
insert into public.stored_files (id, original_id, versao, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  ('f8000000-0000-4000-8000-000000000101', 'f8000000-0000-4000-8000-000000000001', 'miniatura', 'contratos', 'a8000000-0000-4000-8000-000000000001', 'm.webp', '', 'enviado', 10, now()),
  ('f8000000-0000-4000-8000-000000000102', 'f8000000-0000-4000-8000-000000000001', 'exibicao', 'contratos', 'a8000000-0000-4000-8000-000000000001', 'e.webp', '', 'enviado', 20, now()),
  ('f8000000-0000-4000-8000-000000000103', 'f8000000-0000-4000-8000-000000000002', 'miniatura', 'projetos', '18000000-0000-4000-8000-000000000001', 'm.webp', '', 'enviado', 10, now()),
  ('f8000000-0000-4000-8000-000000000104', 'f8000000-0000-4000-8000-000000000002', 'exibicao', 'projetos', '18000000-0000-4000-8000-000000000001', 'e.webp', '', 'enviado', 20, now()),
  ('f8000000-0000-4000-8000-000000000105', 'f8000000-0000-4000-8000-000000000004', 'miniatura', 'ativos', '28000000-0000-4000-8000-000000000001', 'm.webp', '', 'enviado', 10, now()),
  ('f8000000-0000-4000-8000-000000000106', 'f8000000-0000-4000-8000-000000000004', 'exibicao', 'ativos', '28000000-0000-4000-8000-000000000001', 'e.webp', '', 'enviado', 20, now()),
  ('f8000000-0000-4000-8000-000000000107', 'f8000000-0000-4000-8000-000000000005', 'miniatura', 'ativos', '28000000-0000-4000-8000-000000000002', 'm.webp', '', 'enviado', 10, now());

do $$
declare
  _falhou boolean;
  _f public.stored_files%rowtype;
  _n integer;
begin
  -- (a) versões
  select * into _f from public.stored_files where id = 'f8000000-0000-4000-8000-000000000101';
  if _f.area <> 'projetos' or _f.resource_id <> '18000000-0000-4000-8000-000000000001'
     or _f.organization_id <> 'a8000000-0000-4000-8000-000000000001'
     or _f.object_key <> 'a8000000-0000-4000-8000-000000000001/projetos/18000000-0000-4000-8000-000000000001/f8000000-0000-4000-8000-000000000101' then
    raise exception 'FALHA (a): versão não herdou área, dono e organização do original (%, %, %)', _f.area, _f.resource_id, _f.object_key;
  end if;

  _falhou := false;
  begin
    insert into public.stored_files (original_id, versao, area, resource_id, file_name, object_key)
    values ('f8000000-0000-4000-8000-000000000001', 'miniatura', 'projetos', '18000000-0000-4000-8000-000000000001', 'x.webp', '');
  exception when unique_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (a): segunda miniatura do mesmo original foi aceita'; end if;

  _falhou := false;
  begin
    insert into public.stored_files (original_id, versao, area, resource_id, file_name, object_key)
    values ('f8000000-0000-4000-8000-000000000006', 'miniatura', 'patrocinadores', '58000000-0000-4000-8000-000000000001', 'x.webp', '');
  exception when check_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (a): versão de logo (área sem versões) foi aceita'; end if;

  _falhou := false;
  begin
    insert into public.stored_files (original_id, versao, area, resource_id, file_name, object_key)
    values ('f8000000-0000-4000-8000-000000000101', 'exibicao', 'projetos', '18000000-0000-4000-8000-000000000001', 'x.webp', '');
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (a): versão de uma versão foi aceita'; end if;

  _falhou := false;
  begin
    insert into public.stored_files (versao, area, resource_id, file_name, object_key)
    values ('miniatura', 'projetos', '18000000-0000-4000-8000-000000000001', 'x.webp', '');
  exception when check_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (a): versão sem original foi aceita'; end if;

  _falhou := false;
  begin
    update public.stored_files set versao = 'exibicao' where id = 'f8000000-0000-4000-8000-000000000101';
  exception when check_violation or unique_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (a): versão mudou de nome'; end if;

  -- (b) colunas que apontam para o R2
  insert into public.property_media (id, property_id, owner_id, media_type, storage_path, contains_minors, position) values
    ('78000000-0000-4000-8000-000000000001', '18000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'photo', 'r2:f8000000-0000-4000-8000-000000000001', false, 0),
    ('78000000-0000-4000-8000-000000000002', '18000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'photo', 'r2:f8000000-0000-4000-8000-000000000002', true, 1),
    ('78000000-0000-4000-8000-000000000003', '18000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'video', 'r2:f8000000-0000-4000-8000-000000000003', false, 2),
    ('78000000-0000-4000-8000-000000000004', '18000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'photo', 'antigo/p1/foto.jpg', false, 3);
  insert into public.asset_photos (id, asset_id, organization_id, storage_path, is_cover, position) values
    ('88000000-0000-4000-8000-000000000001', '28000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', 'r2:f8000000-0000-4000-8000-000000000004', true, 0),
    ('88000000-0000-4000-8000-000000000002', '28000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000001', 'r2:f8000000-0000-4000-8000-000000000005', true, 0);
  update public.sponsors set logo_path = 'r2:f8000000-0000-4000-8000-000000000006' where id = '58000000-0000-4000-8000-000000000001';
  update public.sponsors set logo_path = 'r2:f8000000-0000-4000-8000-000000000007' where id = '58000000-0000-4000-8000-000000000002';
  update public.sponsors set logo_path = 'r2:f8000000-0000-4000-8000-000000000008' where id = '58000000-0000-4000-8000-000000000003';
  update public.organizations set logo_path = 'r2:f8000000-0000-4000-8000-000000000009' where id = 'a8000000-0000-4000-8000-000000000001';
  insert into public.organization_brand_assets (organization_id, kind, storage_path) values
    ('a8000000-0000-4000-8000-000000000001', 'horizontal', 'r2:f8000000-0000-4000-8000-000000000010');
  update public.brandtrack_brands set logo_path = 'r2:f8000000-0000-4000-8000-000000000011' where id = '48000000-0000-4000-8000-000000000001';

  -- recusas: arquivo de outro dono, outra área ou outra organização
  _falhou := false;
  begin
    update public.asset_photos set storage_path = 'r2:f8000000-0000-4000-8000-000000000005' where id = '88000000-0000-4000-8000-000000000001';
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): foto do ativo apontou para arquivo de outro ativo'; end if;

  _falhou := false;
  begin
    update public.sponsors set logo_path = 'r2:f8000000-0000-4000-8000-000000000009' where id = '58000000-0000-4000-8000-000000000001';
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): logo do patrocinador apontou para arquivo da marca'; end if;

  _falhou := false;
  begin
    update public.organizations set logo_path = 'r2:f8000000-0000-4000-8000-000000000012' where id = 'a8000000-0000-4000-8000-000000000001';
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): logo da organização apontou para arquivo de outra organização'; end if;

  _falhou := false;
  begin
    update public.brandtrack_brands set logo_path = 'r2:f8000000-0000-4000-8000-000000000007' where id = '48000000-0000-4000-8000-000000000001';
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): marca do BrandTrack apontou para logo de patrocinador'; end if;

  _falhou := false;
  begin
    update public.property_media set property_id = '18000000-0000-4000-8000-000000000002' where id = '78000000-0000-4000-8000-000000000001';
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): foto mudou de projeto levando o arquivo do outro'; end if;

  -- trocar a peça do kit apaga a anterior (gatilho da 0059)
  insert into public.stored_files (id, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
    ('f8000000-0000-4000-8000-000000000013', 'marca', 'a8000000-0000-4000-8000-000000000001', 'horizontal-2.png', '', 'enviado', 50, now());
  update public.organization_brand_assets set storage_path = 'r2:f8000000-0000-4000-8000-000000000013'
   where organization_id = 'a8000000-0000-4000-8000-000000000001' and kind = 'horizontal';
  if exists (select 1 from public.stored_files where id = 'f8000000-0000-4000-8000-000000000010') then
    raise exception 'FALHA (b): peça trocada deixou o arquivo anterior';
  end if;

  -- (d) media kit
  create temporary table _kit on commit drop as
    select * from public.media_kit_arquivos('copa-a-teste');

  if exists (select 1 from _kit where object_key like '%f8000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): o original da foto entrou no media kit';
  end if;
  if (select count(*) from _kit where grupo = 'galeria' and item_id = '78000000-0000-4000-8000-000000000001'
        and versao in ('miniatura', 'exibicao')) <> 2 then
    raise exception 'FALHA (d): a foto não saiu pelas duas versões';
  end if;
  if exists (select 1 from _kit where item_id = '78000000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (d): foto marcada com menores entrou no media kit';
  end if;
  if not exists (select 1 from _kit where grupo = 'galeria' and item_id = '78000000-0000-4000-8000-000000000003' and versao = 'original') then
    raise exception 'FALHA (d): o vídeo não saiu pelo original';
  end if;
  if not exists (select 1 from _kit where grupo = 'galeria' and item_id = '78000000-0000-4000-8000-000000000004'
                   and caminho_antigo = 'antigo/p1/foto.jpg' and object_key is null) then
    raise exception 'FALHA (d): caminho antigo não saiu como está';
  end if;
  if (select count(*) from _kit where grupo = 'ativo' and item_id = '28000000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'FALHA (d): a capa do ativo alocado não saiu pelas versões';
  end if;
  if exists (select 1 from _kit where item_id = '28000000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (d): ativo de outro projeto entrou no media kit';
  end if;
  if not exists (select 1 from _kit where grupo = 'patrocinador' and item_id = '58000000-0000-4000-8000-000000000001' and versao = 'original')
     or not exists (select 1 from _kit where grupo = 'patrocinador' and item_id = '58000000-0000-4000-8000-000000000002' and versao = 'original') then
    raise exception 'FALHA (d): logo de patrocinador com contrato ou cota faltou';
  end if;
  if exists (select 1 from _kit where item_id = '58000000-0000-4000-8000-000000000003') then
    raise exception 'FALHA (d): patrocinador sem contrato nem cota entrou no media kit';
  end if;
  if exists (select 1 from _kit where object_key like '%/marca/%' or object_key like '%brandtrack_marcas%') then
    raise exception 'FALHA (d): logo da organização ou do BrandTrack entrou no media kit';
  end if;

  select count(*) into _n from public.media_kit_arquivos('copa-rascunho-teste');
  if _n <> 0 then raise exception 'FALHA (d): projeto não publicado devolveu % arquivos', _n; end if;
  select count(*) into _n from public.media_kit_arquivos('nao-existe');
  if _n <> 0 then raise exception 'FALHA (d): slug inexistente devolveu arquivos'; end if;

  -- arquivo ainda enviando não entra
  update public.stored_files set status = 'erro', size_bytes = null, completed_at = null
   where id = 'f8000000-0000-4000-8000-000000000106';
  if exists (select 1 from public.media_kit_arquivos('copa-a-teste') where object_key like '%f8000000-0000-4000-8000-000000000106') then
    raise exception 'FALHA (d): versão com erro entrou no media kit';
  end if;

  -- (c) dono apagado leva os arquivos
  delete from public.assets where id = '28000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where resource_id = '28000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (c): ativo apagado deixou arquivos';
  end if;
  delete from public.brandtrack_brands where id = '48000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f8000000-0000-4000-8000-000000000011') then
    raise exception 'FALHA (c): marca do BrandTrack apagada deixou o logo';
  end if;

  -- (a) apagar a foto apaga original e versões, e as chaves vão para a fila
  delete from public.property_media where id = '78000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id in ('f8000000-0000-4000-8000-000000000001',
               'f8000000-0000-4000-8000-000000000101', 'f8000000-0000-4000-8000-000000000102')) then
    raise exception 'FALHA (a): apagar a foto deixou original ou versões';
  end if;
  select count(*) into _n from public.r2_orphan_objects
   where object_key like '%f8000000-0000-4000-8000-000000000101' or object_key like '%f8000000-0000-4000-8000-000000000102';
  if _n <> 2 then raise exception 'FALHA (a): as versões apagadas não foram para a fila de órfãos (%)', _n; end if;

  delete from public.sports_properties where id = '18000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where resource_id = '18000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (c): projeto apagado deixou arquivos';
  end if;

  raise notice 'OK: arquivos públicos no R2 (a–d)';
end;
$$;

-- (e) a função do media kit é só do servidor
do $$
begin
  if has_function_privilege('anon', 'public.media_kit_arquivos(text)', 'execute')
     or has_function_privilege('authenticated', 'public.media_kit_arquivos(text)', 'execute') then
    raise exception 'FALHA (e): media_kit_arquivos executável por anon ou authenticated';
  end if;
  if not has_function_privilege('service_role', 'public.media_kit_arquivos(text)', 'execute') then
    raise exception 'FALHA (e): service_role sem execute em media_kit_arquivos';
  end if;
  raise notice 'OK: media_kit_arquivos só para service_role (e)';
end;
$$;

-- (f) anônimo não lê foto com menores
insert into public.sports_properties (id, organization_id, owner_id, name, category, is_published, public_slug) values
  ('18000000-0000-4000-8000-000000000009', 'a8000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-00000000000c', 'Copa F', 'clube', true, 'copa-f-teste');
insert into public.property_media (id, property_id, owner_id, media_type, storage_path, contains_minors) values
  ('78000000-0000-4000-8000-000000000091', '18000000-0000-4000-8000-000000000009', '6c000000-0000-4000-8000-00000000000c', 'photo', 'antigo/f/livre.jpg', false),
  ('78000000-0000-4000-8000-000000000092', '18000000-0000-4000-8000-000000000009', '6c000000-0000-4000-8000-00000000000c', 'photo', 'antigo/f/menor.jpg', true);

set local role anon;
do $$
begin
  if not exists (select 1 from public.property_media where id = '78000000-0000-4000-8000-000000000091') then
    raise exception 'FALHA (f): anônimo deixou de ler a foto livre do projeto publicado';
  end if;
  if exists (select 1 from public.property_media where id = '78000000-0000-4000-8000-000000000092') then
    raise exception 'FALHA (f): anônimo leu foto marcada com menores';
  end if;
  raise notice 'OK: media kit sem foto com menores para o anônimo (f)';
end;
$$;
reset role;

rollback;
