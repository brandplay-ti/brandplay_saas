-- Referências a arquivos no R2 nas colunas de caminho (0059, BP-54.11).
-- Transação revertida no fim.
--
-- (a) referência a arquivo da mesma área e do mesmo dono é aceita
-- (b) referência a arquivo de outro dono, de outra área ou de outra organização é recusada
-- (c) caminho antigo do Storage continua aceito, sem checagem
-- (d) trocar ou limpar a referência apaga o arquivo antigo e põe a chave na fila de órfãos
-- (e) apagar a linha apaga o arquivo referenciado
-- (f) a linha não muda de dono levando o arquivo de outro
-- (g) PDF gerado (0060): proposals.pdf_path e contracts.pdf_path seguem a mesma
--     regra, e gerar de novo apaga o PDF anterior
-- (h) BrandTrack (0061): mídia só com arquivo do próprio projeto; quadro de
--     vídeo compartilhado por várias detecções só sai com a última; a
--     evidência da imagem (o arquivo da mídia) não sai com a detecção

\echo '=== Testes das referências a arquivos no R2 ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '6a000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'ref.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '6b000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'ref.owner.b@teste.local', '{"full_name":"Owner B"}');

insert into public.organizations (id, owner_id, name) values
  ('a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Org A referências'),
  ('b6000000-0000-4000-8000-000000000002', '6b000000-0000-4000-8000-00000000000b', 'Org B referências');

insert into public.sponsors (id, organization_id, owner_id, name) values
  ('56000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Marca A1'),
  ('56000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Marca A2'),
  ('56000000-0000-4000-8000-000000000003', 'b6000000-0000-4000-8000-000000000002', '6b000000-0000-4000-8000-00000000000b', 'Marca B1');

insert into public.contracts (id, organization_id, owner_id, sponsor_id, title, brand, status) values
  ('c6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
   '56000000-0000-4000-8000-000000000001', 'Contrato A1', 'Marca A1', 'ativo');

insert into public.deliveries (id, organization_id, owner_id, sponsor_id, title, brand) values
  ('d6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
   '56000000-0000-4000-8000-000000000001', 'Placa', 'Marca A1'),
  ('d6000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
   '56000000-0000-4000-8000-000000000001', 'Faixa', 'Marca A1');

-- Arquivos (como a Edge Function grava, service role).
insert into public.stored_files (id, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  ('f6000000-0000-4000-8000-000000000001', 'contratos', 'c6000000-0000-4000-8000-000000000001', 'v1.pdf', '', 'enviado', 10, now()),
  ('f6000000-0000-4000-8000-000000000002', 'contratos', 'c6000000-0000-4000-8000-000000000001', 'v2.pdf', '', 'enviado', 20, now()),
  ('f6000000-0000-4000-8000-000000000003', 'patrocinadores', '56000000-0000-4000-8000-000000000001', 'doc.pdf', '', 'enviado', 30, now()),
  ('f6000000-0000-4000-8000-000000000004', 'patrocinadores', '56000000-0000-4000-8000-000000000003', 'doc-b.pdf', '', 'enviado', 40, now()),
  ('f6000000-0000-4000-8000-000000000005', 'entregas', 'd6000000-0000-4000-8000-000000000001', 'foto.jpg', '', 'enviado', 50, now()),
  ('f6000000-0000-4000-8000-000000000006', 'entregas', 'd6000000-0000-4000-8000-000000000002', 'outra.jpg', '', 'enviado', 60, now());

insert into public.proposals (id, organization_id, owner_id, sponsor_id, title) values
  ('a7000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
   '56000000-0000-4000-8000-000000000001', 'Proposta A1');

insert into public.stored_files (id, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  ('f6000000-0000-4000-8000-000000000007', 'propostas', 'a7000000-0000-4000-8000-000000000001', 'proposta-1.pdf', '', 'enviado', 70, now()),
  ('f6000000-0000-4000-8000-000000000008', 'propostas', 'a7000000-0000-4000-8000-000000000001', 'proposta-2.pdf', '', 'enviado', 80, now()),
  ('f6000000-0000-4000-8000-000000000009', 'contratos', 'c6000000-0000-4000-8000-000000000001', 'contrato.pdf', '', 'enviado', 90, now());

insert into public.brandtrack_events (id, organization_id, owner_id, name) values
  ('e7000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Jogo 1'),
  ('e7000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a', 'Jogo 2');

insert into public.stored_files (id, area, resource_id, file_name, object_key, status, size_bytes, completed_at) values
  ('f6000000-0000-4000-8000-000000000010', 'brandtrack', 'e7000000-0000-4000-8000-000000000001', 'foto.jpg', '', 'enviado', 100, now()),
  ('f6000000-0000-4000-8000-000000000011', 'brandtrack', 'e7000000-0000-4000-8000-000000000001', 'video.mp4', '', 'enviado', 110, now()),
  ('f6000000-0000-4000-8000-000000000012', 'brandtrack', 'e7000000-0000-4000-8000-000000000001', 'quadro.jpg', '', 'enviado', 120, now()),
  ('f6000000-0000-4000-8000-000000000013', 'brandtrack', 'e7000000-0000-4000-8000-000000000002', 'outro.jpg', '', 'enviado', 130, now());

do $$
declare
  _falhou boolean;
begin
  -- (a) aceitas
  update public.contracts set file_path = 'r2:f6000000-0000-4000-8000-000000000001'
   where id = 'c6000000-0000-4000-8000-000000000001';
  insert into public.sponsor_documents (id, organization_id, sponsor_id, title, file_name, file_path) values
    ('e6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '56000000-0000-4000-8000-000000000001',
     'Briefing', 'doc.pdf', 'r2:f6000000-0000-4000-8000-000000000003');
  insert into public.delivery_attachments (id, delivery_id, organization_id, owner_id, uploaded_by, storage_path) values
    ('e6000000-0000-4000-8000-000000000002', 'd6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001',
     '6a000000-0000-4000-8000-00000000000a', '6a000000-0000-4000-8000-00000000000a', 'r2:f6000000-0000-4000-8000-000000000005');

  -- (b) outro dono (entrega vizinha), outra área, outra organização, id inválido
  begin
    insert into public.delivery_attachments (delivery_id, organization_id, owner_id, uploaded_by, storage_path) values
      ('d6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
       '6a000000-0000-4000-8000-00000000000a', 'r2:f6000000-0000-4000-8000-000000000006');
    _falhou := false;
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): anexo apontou para arquivo de outra entrega'; end if;

  begin
    update public.contracts set file_path = 'r2:f6000000-0000-4000-8000-000000000003'
     where id = 'c6000000-0000-4000-8000-000000000001';
    _falhou := false;
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): contrato apontou para arquivo de outra área'; end if;

  begin
    insert into public.sponsor_documents (organization_id, sponsor_id, title, file_name, file_path) values
      ('a6000000-0000-4000-8000-000000000001', '56000000-0000-4000-8000-000000000001', 'X', 'x.pdf',
       'r2:f6000000-0000-4000-8000-000000000004');
    _falhou := false;
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): documento apontou para arquivo de outra organização'; end if;

  begin
    update public.contracts set file_path = 'r2:nao-e-uuid' where id = 'c6000000-0000-4000-8000-000000000001';
    _falhou := false;
  exception when invalid_text_representation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (b): referência malformada aceita'; end if;

  -- (c) caminho antigo do Storage
  insert into public.delivery_attachments (delivery_id, organization_id, owner_id, uploaded_by, storage_path) values
    ('d6000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
     '6a000000-0000-4000-8000-00000000000a', 'a6000000-0000-4000-8000-000000000001/d6/antigo.jpg');

  -- (d) trocar a referência apaga o arquivo antigo e põe a chave na fila
  update public.contracts set file_path = 'r2:f6000000-0000-4000-8000-000000000002'
   where id = 'c6000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): arquivo trocado continuou em stored_files';
  end if;
  if not exists (
    select 1 from public.r2_orphan_objects
     where object_key = 'a6000000-0000-4000-8000-000000000001/contratos/c6000000-0000-4000-8000-000000000001/f6000000-0000-4000-8000-000000000001'
  ) then
    raise exception 'FALHA (d): chave do arquivo trocado fora da fila de órfãos';
  end if;
  if not exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (d): arquivo novo apagado';
  end if;

  -- limpar a referência também apaga
  update public.contracts set file_path = null where id = 'c6000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (d): arquivo com referência limpa continuou em stored_files';
  end if;

  -- (e) apagar a linha apaga o arquivo
  delete from public.delivery_attachments where id = 'e6000000-0000-4000-8000-000000000002';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000005') then
    raise exception 'FALHA (e): anexo apagado deixou o arquivo';
  end if;
  if not exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000006') then
    raise exception 'FALHA (e): apagou arquivo de outra entrega';
  end if;

  -- (f) o documento não muda de patrocinador levando o arquivo do outro
  begin
    update public.sponsor_documents set sponsor_id = '56000000-0000-4000-8000-000000000002'
     where id = 'e6000000-0000-4000-8000-000000000001';
    _falhou := false;
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (f): documento mudou de patrocinador com o arquivo'; end if;

  -- (g) PDF gerado da proposta e do contrato
  update public.proposals set pdf_path = 'r2:f6000000-0000-4000-8000-000000000007'
   where id = 'a7000000-0000-4000-8000-000000000001';
  begin
    update public.proposals set pdf_path = 'r2:f6000000-0000-4000-8000-000000000009'
     where id = 'a7000000-0000-4000-8000-000000000001';
    _falhou := false;
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (g): proposta apontou para PDF de contrato'; end if;
  update public.proposals set pdf_path = 'r2:f6000000-0000-4000-8000-000000000008'
   where id = 'a7000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000007') then
    raise exception 'FALHA (g): PDF anterior da proposta continuou em stored_files';
  end if;
  update public.contracts set pdf_path = 'r2:f6000000-0000-4000-8000-000000000009'
   where id = 'c6000000-0000-4000-8000-000000000001';
  update public.contracts set pdf_path = null where id = 'c6000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000009') then
    raise exception 'FALHA (g): PDF do contrato continuou depois de limpo';
  end if;

  -- (h) BrandTrack
  insert into public.brandtrack_media (id, organization_id, owner_id, event_id, title, media_type, storage_path) values
    ('b7000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
     'e7000000-0000-4000-8000-000000000001', 'foto', 'image', 'r2:f6000000-0000-4000-8000-000000000010'),
    ('b7000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
     'e7000000-0000-4000-8000-000000000001', 'video', 'video', 'r2:f6000000-0000-4000-8000-000000000011');
  begin
    insert into public.brandtrack_media (organization_id, owner_id, event_id, title, media_type, storage_path) values
      ('a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
       'e7000000-0000-4000-8000-000000000001', 'x', 'image', 'r2:f6000000-0000-4000-8000-000000000013');
    _falhou := false;
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (h): mídia apontou para arquivo de outro projeto'; end if;

  begin
    insert into public.brandtrack_detections (organization_id, owner_id, media_id, brand_name, evidence_path) values
      ('a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
       'b7000000-0000-4000-8000-000000000002', 'X', 'r2:f6000000-0000-4000-8000-000000000013');
    _falhou := false;
  exception when foreign_key_violation then _falhou := true;
  end;
  if not _falhou then raise exception 'FALHA (h): detecção apontou para quadro de outro projeto'; end if;

  -- imagem: evidência = arquivo da mídia; vídeo: duas detecções no mesmo quadro
  insert into public.brandtrack_detections (organization_id, owner_id, media_id, brand_name, evidence_path) values
    ('a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
     'b7000000-0000-4000-8000-000000000001', 'A', 'r2:f6000000-0000-4000-8000-000000000010'),
    ('a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
     'b7000000-0000-4000-8000-000000000002', 'B', 'r2:f6000000-0000-4000-8000-000000000012'),
    ('a6000000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-00000000000a',
     'b7000000-0000-4000-8000-000000000002', 'C', 'r2:f6000000-0000-4000-8000-000000000012');

  delete from public.brandtrack_detections where media_id = 'b7000000-0000-4000-8000-000000000001';
  if not exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000010') then
    raise exception 'FALHA (h): apagar a detecção da imagem apagou o arquivo da mídia';
  end if;
  delete from public.brandtrack_detections where brand_name = 'B';
  if not exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000012') then
    raise exception 'FALHA (h): quadro ainda referenciado foi apagado';
  end if;
  delete from public.brandtrack_detections where brand_name = 'C';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000012') then
    raise exception 'FALHA (h): quadro sem referência continuou';
  end if;

  delete from public.brandtrack_media where id = 'b7000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000010') then
    raise exception 'FALHA (h): mídia apagada deixou o arquivo';
  end if;

  -- apagar o projeto não é recusado pela mídia com arquivo (FK set null)
  delete from public.brandtrack_events where id = 'e7000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f6000000-0000-4000-8000-000000000011') then
    raise exception 'FALHA (h): projeto apagado deixou o arquivo da mídia';
  end if;

  raise notice 'OK: referências a arquivos no R2 (a–h)';
end;
$$;

rollback;
