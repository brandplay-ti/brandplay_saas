-- Arquivos no R2 fora da mídia da edição (0056, BP-54.10). Transação revertida no fim.
--
-- (a) organização e caminho no R2 vêm da linha dona, nunca de quem grava
-- (b) dono inexistente é recusado; dono, área e caminho não mudam
-- (c) leitura: membro que vê a linha dona; outra organização, patrocinador e anon não
-- (d) escrita (arquivo_pode_escrever): segue a policy de UPDATE da linha dona
-- (e) authenticated não grava stored_files direto
-- (f) apagar a linha dona apaga os arquivos e põe as chaves na fila de órfãos

\echo '=== Testes dos arquivos no R2 ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '5a000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'arq.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '5b000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'arq.owner.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '5c000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'arq.comercial.a@teste.local', '{"full_name":"Comercial A"}'),
  ('00000000-0000-0000-0000-000000000000', '5d000000-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'arq.operacional.a@teste.local', '{"full_name":"Operacional A"}'),
  ('00000000-0000-0000-0000-000000000000', '5e000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'arq.patrocinador@teste.local', '{"full_name":"Patrocinador"}');

insert into public.organizations (id, owner_id, name) values
  ('a5000000-0000-4000-8000-000000000001', '5a000000-0000-4000-8000-00000000000a', 'Org A arquivos'),
  ('b5000000-0000-4000-8000-000000000002', '5b000000-0000-4000-8000-00000000000b', 'Org B arquivos');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('a5000000-0000-4000-8000-000000000001', '5c000000-0000-4000-8000-00000000000c', 'comercial', 'ativo'),
  ('a5000000-0000-4000-8000-000000000001', '5d000000-0000-4000-8000-00000000000d', 'operacional', 'ativo');

insert into public.sponsors (id, organization_id, owner_id, name) values
  ('55000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', '5a000000-0000-4000-8000-00000000000a', 'Marca A1'),
  ('55000000-0000-4000-8000-000000000002', 'b5000000-0000-4000-8000-000000000002', '5b000000-0000-4000-8000-00000000000b', 'Marca B1');
insert into public.sponsor_portal_access (organization_id, sponsor_id, user_id, granted_by, status) values
  ('a5000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000001', '5e000000-0000-4000-8000-00000000000e', '5a000000-0000-4000-8000-00000000000a', 'ativo');

insert into public.contracts (id, organization_id, owner_id, sponsor_id, title, brand, status) values
  ('c5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', '5a000000-0000-4000-8000-00000000000a',
   '55000000-0000-4000-8000-000000000001', 'Contrato A1', 'Marca A1', 'ativo');

-- (a) e (b) como service role (a Edge Function grava assim) ----------------
do $$
declare
  _org uuid;
  _key text;
begin
  -- A organização e o caminho enviados são descartados.
  insert into public.stored_files (id, organization_id, area, resource_id, file_name, object_key, created_by)
  values ('f5000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000002', 'contratos',
          'c5000000-0000-4000-8000-000000000001', 'contrato assinado.pdf', 'outra/coisa', '5c000000-0000-4000-8000-00000000000c');
  select organization_id, object_key into _org, _key from public.stored_files where id = 'f5000000-0000-4000-8000-000000000001';
  if _org <> 'a5000000-0000-4000-8000-000000000001' then
    raise exception 'FALHA (a): arquivo ficou na organização enviada';
  end if;
  if _key <> 'a5000000-0000-4000-8000-000000000001/contratos/c5000000-0000-4000-8000-000000000001/f5000000-0000-4000-8000-000000000001' then
    raise exception 'FALHA (a): caminho não segue organização/área/dono/arquivo: %', _key;
  end if;

  insert into public.stored_files (id, area, resource_id, file_name, object_key)
  values ('f5000000-0000-4000-8000-000000000002', 'patrocinadores', '55000000-0000-4000-8000-000000000001', 'logo.png', 'x');
  insert into public.stored_files (id, area, resource_id, file_name, object_key)
  values ('f5000000-0000-4000-8000-000000000003', 'marca', 'a5000000-0000-4000-8000-000000000001', 'logo-escuro.png', 'x');
  if (select object_key from public.stored_files where id = 'f5000000-0000-4000-8000-000000000003')
     <> 'a5000000-0000-4000-8000-000000000001/marca/f5000000-0000-4000-8000-000000000003' then
    raise exception 'FALHA (a): caminho da marca';
  end if;
  insert into public.stored_files (id, area, resource_id, file_name, object_key)
  values ('f5000000-0000-4000-8000-000000000004', 'patrocinadores', '55000000-0000-4000-8000-000000000002', 'logo-b.png', 'x');
  raise notice 'OK (a): organização e caminho vêm da linha dona';

  begin
    insert into public.stored_files (area, resource_id, file_name, object_key)
    values ('contratos', '55000000-0000-4000-8000-000000000001', 'x.pdf', 'x');
    raise exception 'FALHA (b): arquivo com dono inexistente (id de patrocinador como contrato)';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.stored_files (area, resource_id, file_name, object_key)
    values ('fotos', 'a5000000-0000-4000-8000-000000000001', 'x.jpg', 'x');
    raise exception 'FALHA (b): área desconhecida aceita';
  exception when check_violation or foreign_key_violation then null;
  end;
  begin
    update public.stored_files set resource_id = '55000000-0000-4000-8000-000000000001', area = 'patrocinadores'
     where id = 'f5000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (b): arquivo trocou de dono';
  exception when check_violation then null;
  end;
  begin
    update public.stored_files set object_key = 'outra/coisa' where id = 'f5000000-0000-4000-8000-000000000001';
    raise exception 'FALHA (b): caminho alterado';
  exception when check_violation then null;
  end;
  -- O servidor muda status e tamanho.
  update public.stored_files set status = 'enviado', size_bytes = 1234, completed_at = now()
   where id = 'f5000000-0000-4000-8000-000000000001';
  raise notice 'OK (b): dono inexistente recusado; dono e caminho fixos';
end $$;

-- (c) e (d) como Comercial A (crm escreve) ----------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
do $$
begin
  if (select count(*) from public.stored_files) <> 3 then
    raise exception 'FALHA (c): Comercial A deveria ver os 3 arquivos de A, viu %', (select count(*) from public.stored_files);
  end if;
  if not public.arquivo_pode_escrever('patrocinadores', '55000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): Comercial A não pode enviar arquivo de patrocinador';
  end if;
  if not public.arquivo_pode_escrever('contratos', 'c5000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): Comercial A não pode enviar arquivo de contrato';
  end if;
  if public.arquivo_pode_escrever('marca', 'a5000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): Comercial A altera a marca da organização (só owner/admin)';
  end if;
  if public.arquivo_pode_escrever('patrocinadores', '55000000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (d): Comercial A envia arquivo para patrocinador de B';
  end if;
  if public.arquivo_pode_escrever('fotos', 'a5000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): área desconhecida';
  end if;

  -- (e) nada de escrita direta.
  begin
    insert into public.stored_files (area, resource_id, file_name, object_key)
    values ('patrocinadores', '55000000-0000-4000-8000-000000000001', 'x.png', 'x');
    raise exception 'FALHA (e): authenticated inseriu em stored_files';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.stored_files set status = 'enviado', size_bytes = 1, completed_at = now()
     where id = 'f5000000-0000-4000-8000-000000000002';
    raise exception 'FALHA (e): authenticated alterou stored_files';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.stored_files where id = 'f5000000-0000-4000-8000-000000000002';
    raise exception 'FALHA (e): authenticated apagou stored_files';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Operacional A: lê patrocinador (crm leitura), não escreve nele.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5d000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
do $$
begin
  if not exists (select 1 from public.stored_files where id = 'f5000000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (c): Operacional A não vê o arquivo do patrocinador que ele lê';
  end if;
  if public.arquivo_pode_escrever('patrocinadores', '55000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): Operacional A (crm só leitura) envia arquivo de patrocinador';
  end if;
end $$;
reset role;

-- Owner A: escreve na marca.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  if not public.arquivo_pode_escrever('marca', 'a5000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): Owner A não pode alterar a marca';
  end if;
  raise notice 'OK (d): escrita segue a policy de UPDATE da linha dona';
end $$;
reset role;

-- Owner B: só o arquivo de B.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5b000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
do $$
begin
  if (select count(*) from public.stored_files) <> 1
     or not exists (select 1 from public.stored_files where id = 'f5000000-0000-4000-8000-000000000004') then
    raise exception 'FALHA (c): Owner B vê arquivo de A';
  end if;
  if public.arquivo_pode_escrever('contratos', 'c5000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): Owner B envia arquivo para contrato de A';
  end if;
end $$;
reset role;

-- Patrocinador do portal: vê o contrato, mas não os arquivos.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5e000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
do $$
begin
  if not exists (select 1 from public.contracts where id = 'c5000000-0000-4000-8000-000000000001') then
    raise exception 'PRÉ-CONDIÇÃO (c): patrocinador deveria ver o próprio contrato pelo portal';
  end if;
  if exists (select 1 from public.stored_files) then
    raise exception 'FALHA (c): patrocinador lê arquivo da organização';
  end if;
  if public.arquivo_pode_escrever('contratos', 'c5000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (d): patrocinador envia arquivo para o contrato';
  end if;
end $$;
reset role;

set local role anon;
do $$
begin
  begin
    perform 1 from public.stored_files limit 1;
    raise exception 'FALHA (c): anon lê stored_files';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.arquivo_pode_escrever('marca', 'a5000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (d): anon executa arquivo_pode_escrever';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (c): leitura pela linha dona; outra organização, patrocinador e anon sem acesso';
  raise notice 'OK (e): só o servidor grava stored_files';
end $$;
reset role;

-- (f) apagar o contrato apaga o arquivo e agenda a remoção no R2 -----------
do $$
begin
  delete from public.contracts where id = 'c5000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.stored_files where id = 'f5000000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (f): arquivo do contrato apagado continua';
  end if;
  if not exists (
    select 1 from public.r2_orphan_objects
     where object_key = 'a5000000-0000-4000-8000-000000000001/contratos/c5000000-0000-4000-8000-000000000001/f5000000-0000-4000-8000-000000000001'
       and size_bytes = 1234 and purged_at is null
  ) then
    raise exception 'FALHA (f): chave do arquivo apagado não entrou na fila de órfãos';
  end if;

  delete from public.organizations where id = 'b5000000-0000-4000-8000-000000000002';
  if not exists (
    select 1 from public.r2_orphan_objects
     where object_key = 'b5000000-0000-4000-8000-000000000002/patrocinadores/55000000-0000-4000-8000-000000000002/f5000000-0000-4000-8000-000000000004'
  ) then
    raise exception 'FALHA (f): arquivo da organização apagada não entrou na fila';
  end if;
  raise notice 'OK (f): apagar a linha dona leva o arquivo para a fila de órfãos';
end $$;

rollback;

\echo '=== Fim dos testes dos arquivos no R2 ==='
