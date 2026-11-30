-- Testes da limpeza dos objetos órfãos no R2 (0053, BP-7.20). Transação
-- revertida no fim.
--
-- (a) apagar o projeto põe na fila a chave de cada objeto, com 30 dias de carência
-- (b) mídia arquivada não entra na fila (D3: o material do cliente fica)
-- (c) apagar a organização também põe os objetos na fila
-- (d) a API não lê nem escreve a fila e o token
-- (e) só service_role lê a fila e o token; ninguém da API chama o disparo
-- (f) o disparo não chama a função sem item vencido e chama com item vencido
-- (g) o job diário está agendado e o token tem tamanho de segredo

\echo ''
\echo '=== Testes da limpeza de objetos órfãos no R2 (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '7a000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'r2limpa.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '7b000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'r2limpa.owner.b@teste.local', '{"full_name":"Owner B"}');

insert into public.organizations (id, owner_id, name) values
  ('a7000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-00000000000a', 'Org A limpeza R2'),
  ('b7000000-0000-4000-8000-000000000002', '7b000000-0000-4000-8000-00000000000b', 'Org B limpeza R2');

insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('97000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-00000000000a', 'Copa A apagada', 'campeonato'),
  ('97000000-0000-4000-8000-000000000002', 'a7000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-00000000000a', 'Copa A mantida', 'campeonato'),
  ('97000000-0000-4000-8000-000000000003', 'b7000000-0000-4000-8000-000000000002', '7b000000-0000-4000-8000-00000000000b', 'Copa B', 'campeonato');

-- Mídia criada pelo owner (módulo), objetos gravados pelo servidor (0049).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
insert into public.edition_media (id, property_id, kind, file_name) values
  ('e7100000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-000000000001', 'video', 'jogo.mp4'),
  ('e7100000-0000-4000-8000-000000000002', '97000000-0000-4000-8000-000000000002', 'video', 'arquivado.mp4');
update public.edition_media set archived_at = now() where id = 'e7100000-0000-4000-8000-000000000002';
select set_config('request.jwt.claims', '{"sub":"7b000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
insert into public.edition_media (id, property_id, kind, file_name) values
  ('e7100000-0000-4000-8000-000000000003', '97000000-0000-4000-8000-000000000003', 'video', 'copa-b.mp4');
reset role;

insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at, upload_id) values
  ('e7100000-0000-4000-8000-000000000001', 'original', 'enviado', 1000, now(), null),
  ('e7100000-0000-4000-8000-000000000001', 'analise', 'enviando', null, null, 'upload-em-andamento'),
  ('e7100000-0000-4000-8000-000000000002', 'original', 'enviado', 2000, now(), null),
  ('e7100000-0000-4000-8000-000000000003', 'original', 'enviado', 3000, now(), null);

-- (a) Excluir o projeto: os dois objetos da mídia vão para a fila.
do $$
declare
  _chaves text[];
  _n int;
begin
  select array_agg(object_key order by variant) into _chaves
    from public.edition_media_objects where media_id = 'e7100000-0000-4000-8000-000000000001';

  delete from public.sports_properties where id = '97000000-0000-4000-8000-000000000001';

  select count(*) into _n
    from public.r2_orphan_objects q
   where q.object_key = any (_chaves)
     and q.organization_id = 'a7000000-0000-4000-8000-000000000001'
     and q.purged_at is null and q.cancelled_at is null
     and q.purge_after between now() + interval '30 days' - interval '1 minute' and now() + interval '30 days' + interval '1 minute';
  if _n <> 2 then
    raise exception 'FALHA (a): esperava 2 objetos na fila com 30 dias de carência, achou %', _n;
  end if;
  if not exists (
    select 1 from public.r2_orphan_objects
     where object_key = _chaves[1] and upload_id = 'upload-em-andamento'
  ) then
    raise exception 'FALHA (a): o upload_id do envio em andamento não foi guardado (o multipart não seria abortado)';
  end if;
  raise notice 'OK (a): excluir o projeto põe os objetos na fila com 30 dias de carência';
end $$;

-- (b) Arquivar não apaga nada nem põe na fila.
do $$
begin
  if exists (
    select 1 from public.r2_orphan_objects q
      join public.edition_media_objects o on o.object_key = q.object_key
     where o.media_id = 'e7100000-0000-4000-8000-000000000002'
  ) then
    raise exception 'FALHA (b): mídia arquivada entrou na fila de remoção';
  end if;
  raise notice 'OK (b): mídia arquivada continua guardada (D3)';
end $$;

-- (c) Excluir a organização: os objetos dela entram na fila.
do $$
declare
  _chave text;
begin
  select object_key into _chave from public.edition_media_objects where media_id = 'e7100000-0000-4000-8000-000000000003';
  delete from public.organizations where id = 'b7000000-0000-4000-8000-000000000002';
  if not exists (select 1 from public.r2_orphan_objects where object_key = _chave) then
    raise exception 'FALHA (c): excluir a organização não pôs o objeto na fila';
  end if;
  raise notice 'OK (c): excluir a organização põe os objetos na fila';
end $$;

-- (d) Usuário autenticado (owner, inclusive) não lê a fila nem o token.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  begin
    perform 1 from public.r2_orphan_objects;
    raise exception 'FALHA (d): authenticated leu a fila';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.r2_limpeza_config;
    raise exception 'FALHA (d): authenticated leu o token';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.r2_orphan_objects (object_key) values ('qualquer/coisa');
    raise exception 'FALHA (d): authenticated gravou na fila';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (d): a API não lê nem grava a fila e o token';
end $$;
reset role;

-- (e) Privilégios: só service_role lê; ninguém da API chama o disparo nem o gatilho.
do $$
declare
  _papel text;
begin
  foreach _papel in array array['anon', 'authenticated'] loop
    if has_table_privilege(_papel, 'public.r2_orphan_objects', 'select')
       or has_table_privilege(_papel, 'public.r2_limpeza_config', 'select') then
      raise exception 'FALHA (e): % lê a fila ou o token', _papel;
    end if;
    if has_function_privilege(_papel, 'public.tg_r2_objeto_orfao()', 'execute') then
      raise exception 'FALHA (e): % executa o gatilho da fila', _papel;
    end if;
  end loop;
  foreach _papel in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(_papel, 'public.disparar_limpeza_r2()', 'execute') then
      raise exception 'FALHA (e): % pode chamar disparar_limpeza_r2()', _papel;
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.r2_orphan_objects', 'select')
     or not has_table_privilege('service_role', 'public.r2_orphan_objects', 'update')
     or not has_table_privilege('service_role', 'public.r2_limpeza_config', 'select') then
    raise exception 'FALHA (e): service_role sem acesso de que a limpar-r2-orfaos precisa';
  end if;
  if has_table_privilege('service_role', 'public.r2_limpeza_config', 'update') then
    raise exception 'FALHA (e): service_role pode trocar o token';
  end if;
  if has_table_privilege('service_role', 'public.r2_orphan_objects', 'insert')
     or has_table_privilege('service_role', 'public.r2_orphan_objects', 'delete') then
    raise exception 'FALHA (e): service_role inclui ou apaga itens da fila (só o gatilho inclui)';
  end if;
  raise notice 'OK (e): fila e token só para service_role; disparo fora da API';
end $$;

-- (f) Disparo: sem item vencido não chama; com item vencido, chama o pg_net.
do $$
declare
  _id bigint;
begin
  if (select public.disparar_limpeza_r2()) is not null then
    raise exception 'FALHA (f): chamou a função sem nenhum item vencido';
  end if;

  update public.r2_orphan_objects set purge_after = now() - interval '1 minute'
   where organization_id = 'a7000000-0000-4000-8000-000000000001';
  _id := public.disparar_limpeza_r2();
  if _id is null then
    raise exception 'FALHA (f): não chamou a função com item vencido';
  end if;
  if not exists (
    select 1 from net.http_request_queue
     where id = _id and method = 'POST'
       and url = (select url from public.r2_limpeza_config)
       and headers ->> 'Authorization' = 'Bearer ' || (select token from public.r2_limpeza_config)
  ) then
    raise exception 'FALHA (f): pedido do pg_net sem a URL ou o token esperados';
  end if;
  raise notice 'OK (f): disparo só com item vencido, com o token do banco';
end $$;

-- (g) Job diário e token.
do $$
begin
  if not exists (
    select 1 from cron.job
     where jobname = 'limpar-r2-orfaos'
       and schedule = '30 4 * * *'
       and command = 'select public.disparar_limpeza_r2()'
       and active
  ) then
    raise exception 'FALHA (g): job limpar-r2-orfaos ausente, inativo ou com outro horário';
  end if;
  if (select length(token) from public.r2_limpeza_config) < 64 then
    raise exception 'FALHA (g): token curto demais';
  end if;
  raise notice 'OK (g): job diário agendado e token de 64 caracteres';
end $$;

rollback;
