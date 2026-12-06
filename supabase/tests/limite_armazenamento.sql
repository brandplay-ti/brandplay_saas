-- Limite de armazenamento por plano (0065, BP-54.19). Transação revertida no fim.
--
-- (a) todo plano tem 100 GB
-- (b) abaixo do teto, o envio começa
-- (c) arquivo que não cabe é recusado, com hint limite_plano:armazenamento
-- (d) no teto, arquivo novo e mídia nova são recusados, inclusive ao recomeçar um envio
-- (e) versão de foto e variante da mídia não bloqueiam, mas contam no uso
-- (f) a migração do Storage (storage_r2_migracao_criar_arquivo) passa fora do limite
-- (g) billing_status devolve o teto e o uso
-- (h) plano sem teto não bloqueia

\echo '=== Testes do limite de armazenamento ==='

begin;

do $$
begin
  if exists (select 1 from public.billing_plans where max_storage_bytes is distinct from 100000000000) then
    raise exception 'FALHA (a): há plano sem o teto de 100 GB';
  end if;
  raise notice 'OK (a): todo plano tem 100 GB';
end $$;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '65000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'lim.owner@teste.local', '{"full_name":"Owner Limite"}');

insert into public.organizations (id, owner_id, name) values
  ('a6500000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-00000000000a', 'Org limite de armazenamento');

insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('96500000-0000-4000-8000-000000000001', 'a6500000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-00000000000a', 'Copa Limite', 'campeonato');

-- Teto pequeno para o teste: 10.000 bytes no plano do teste grátis.
update public.billing_plans set max_storage_bytes = 10000
 where id = (select trial_plan_id from public.billing_settings);

do $$
declare
  _hint text;
  _msg  text;
begin
  -- (b) 4.000 de 10.000.
  insert into public.stored_files (id, area, resource_id, file_name, object_key, declared_size_bytes)
  values ('f6500000-0000-4000-8000-000000000001', 'projetos', '96500000-0000-4000-8000-000000000001', 'foto.jpg', 'x', 4000);
  update public.stored_files set status = 'enviado', size_bytes = 4000, completed_at = now()
   where id = 'f6500000-0000-4000-8000-000000000001';
  raise notice 'OK (b): envio abaixo do teto começa';

  -- (c) 4.000 + 7.000 > 10.000.
  begin
    insert into public.stored_files (area, resource_id, file_name, object_key, declared_size_bytes)
    values ('projetos', '96500000-0000-4000-8000-000000000001', 'grande.pdf', 'x', 7000);
    raise exception 'FALHA (c): arquivo que não cabe foi aceito';
  exception when check_violation then
    get stacked diagnostics _hint = pg_exception_hint, _msg = message_text;
    if _hint <> 'limite_plano:armazenamento' or _msg not like 'O arquivo%não cabe%' then
      raise exception 'FALHA (c): erro sem o hint do limite: % / %', _hint, _msg;
    end if;
  end;
  raise notice 'OK (c): arquivo que não cabe é recusado com o hint';

  -- Mídia da edição: 4.000 + 5.000 cabe.
  insert into public.edition_media (id, property_id, kind, file_name, declared_size_bytes)
  values ('e6500000-0000-4000-8000-000000000001', '96500000-0000-4000-8000-000000000001', 'video', 'jogo.mp4', 5000);
  insert into public.edition_media_objects (media_id, variant, status)
  values ('e6500000-0000-4000-8000-000000000001', 'original', 'enviando');
  update public.edition_media_objects set status = 'enviado', size_bytes = 5000, completed_at = now()
   where media_id = 'e6500000-0000-4000-8000-000000000001' and variant = 'original';

  -- (e) variante e versão passam, mesmo levando o uso acima do teto.
  insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at)
  values ('e6500000-0000-4000-8000-000000000001', 'analise', 'enviado', 2000, now());
  insert into public.stored_files (id, original_id, versao, file_name, object_key, declared_size_bytes)
  values ('f6500000-0000-4000-8000-000000000002', 'f6500000-0000-4000-8000-000000000001', 'miniatura', 'foto-mini.webp', 'x', 500);
  update public.stored_files set status = 'enviado', size_bytes = 500, completed_at = now()
   where id = 'f6500000-0000-4000-8000-000000000002';
  if public.billing_armazenamento_usado('a6500000-0000-4000-8000-000000000001') <> 11500 then
    raise exception 'FALHA (e): uso deveria ser 11500, é %',
      public.billing_armazenamento_usado('a6500000-0000-4000-8000-000000000001');
  end if;
  raise notice 'OK (e): variante e versão não bloqueiam e contam no uso';

  -- (d) no teto: arquivo novo, mídia nova e recomeço de envio.
  begin
    insert into public.stored_files (area, resource_id, file_name, object_key, declared_size_bytes)
    values ('projetos', '96500000-0000-4000-8000-000000000001', 'pequeno.png', 'x', 1);
    raise exception 'FALHA (d): arquivo novo aceito no teto';
  exception when check_violation then
    get stacked diagnostics _hint = pg_exception_hint, _msg = message_text;
    if _hint <> 'limite_plano:armazenamento' or _msg not like 'Limite de armazenamento do plano%atingido%' then
      raise exception 'FALHA (d): erro sem o hint do limite: % / %', _hint, _msg;
    end if;
  end;

  insert into public.edition_media (id, property_id, kind, file_name)
  values ('e6500000-0000-4000-8000-000000000002', '96500000-0000-4000-8000-000000000001', 'foto', 'capa.jpg');
  begin
    insert into public.edition_media_objects (media_id, variant, status)
    values ('e6500000-0000-4000-8000-000000000002', 'original', 'enviando');
    raise exception 'FALHA (d): mídia nova aceita no teto';
  exception when check_violation then null;
  end;

  -- Envio que deu erro antes do teto não recomeça depois dele.
  insert into public.edition_media_objects (media_id, variant, status)
  values ('e6500000-0000-4000-8000-000000000002', 'original', 'erro');
  begin
    update public.edition_media_objects set status = 'enviando'
     where media_id = 'e6500000-0000-4000-8000-000000000002' and variant = 'original';
    raise exception 'FALHA (d): envio recomeçou no teto';
  exception when check_violation then null;
  end;
  raise notice 'OK (d): no teto, arquivo novo, mídia nova e recomeço são recusados';
end $$;

-- (f) migração do Storage fora do limite.
do $$
declare
  _item uuid;
  _arq  uuid;
begin
  insert into public.storage_r2_migracao (bucket, caminho, grupo, area, resource_id, tamanho_bytes, mime_type)
  values ((public.storage_r2_migracao_buckets())[1], 'teste/limite.jpg', 'teste:limite', 'projetos',
          '96500000-0000-4000-8000-000000000001', 50000, 'image/jpeg')
  returning id into _item;
  _arq := public.storage_r2_migracao_criar_arquivo(_item, 'limite.jpg', 'image/jpeg');
  if not exists (select 1 from public.stored_files where id = _arq and status = 'enviando') then
    raise exception 'FALHA (f): arquivo da migração não foi criado';
  end if;
  if current_setting('brandplay.ignorar_limites', true) = 'on' then
    raise exception 'FALHA (f): limites continuaram desligados depois da migração';
  end if;
  -- E o limite segue valendo para o resto.
  begin
    insert into public.stored_files (area, resource_id, file_name, object_key, declared_size_bytes)
    values ('projetos', '96500000-0000-4000-8000-000000000001', 'depois.png', 'x', 1);
    raise exception 'FALHA (f): limite desligado depois da migração';
  exception when check_violation then null;
  end;
  raise notice 'OK (f): migração do Storage passa fora do limite, só nela';
end $$;

-- (g) billing_status para o owner.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"65000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
declare
  _s jsonb := public.billing_status('a6500000-0000-4000-8000-000000000001');
begin
  if (_s -> 'plan' ->> 'max_storage_bytes')::bigint <> 10000 then
    raise exception 'FALHA (g): teto ausente em billing_status: %', _s -> 'plan';
  end if;
  if (_s -> 'usage' ->> 'storage_bytes')::bigint <> 11500 then
    raise exception 'FALHA (g): uso ausente em billing_status: %', _s -> 'usage';
  end if;
  begin
    perform public.billing_armazenamento_usado('a6500000-0000-4000-8000-000000000001');
    raise exception 'FALHA (g): authenticated chamou billing_armazenamento_usado';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (g): billing_status devolve teto e uso';
end $$;
reset role;

-- (h) sem teto, nada bloqueia.
update public.billing_plans set max_storage_bytes = null
 where id = (select trial_plan_id from public.billing_settings);
do $$
begin
  insert into public.stored_files (area, resource_id, file_name, object_key, declared_size_bytes)
  values ('projetos', '96500000-0000-4000-8000-000000000001', 'livre.pdf', 'x', 999999999999);
  raise notice 'OK (h): plano sem teto não bloqueia';
end $$;

rollback;

\echo '=== Limite de armazenamento: todos os testes passaram ==='
