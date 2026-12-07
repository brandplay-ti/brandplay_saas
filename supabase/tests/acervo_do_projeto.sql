-- Acervo do projeto (0067, BP-7.21).
--
--   npm run supabase:test
--
-- Transação revertida no fim. A = owner da Org A, S = superadmin.

\echo ''
\echo '=== Testes do acervo do projeto (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '67000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'acervo.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '67000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'acervo.s@teste.local', '{"full_name":"Superadmin S"}');

insert into public.organizations (id, owner_id, name) values
  ('c6700000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-00000000000a', 'Org A (acervo)');

-- Projeto raiz com uma edição: o acervo é a mídia do raiz.
insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('96700000-0000-4000-8000-000000000001', 'c6700000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-00000000000a', 'Projeto A', 'campeonato');
insert into public.sports_properties (id, organization_id, owner_id, name, category, parent_property_id) values
  ('96700000-0000-4000-8000-000000000002', 'c6700000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-00000000000a', 'Projeto A 2026', 'campeonato', '96700000-0000-4000-8000-000000000001');

select public.platform_admin_grant('acervo.s@teste.local', 'Teste do acervo do projeto');

-- (a) o owner registra um arquivo no acervo; tipo fora da lista é recusado --
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"67000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  insert into public.edition_media (id, organization_id, property_id, kind, file_name, mime_type)
  values ('e6700000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
          '96700000-0000-4000-8000-000000000001', 'arquivo', 'manual-da-marca.pdf', 'application/pdf');
  if (select organization_id from public.edition_media where id = 'e6700000-0000-4000-8000-000000000001')
     <> 'c6700000-0000-4000-8000-000000000001' then
    raise exception 'FALHA (a): a organização do arquivo não veio do projeto';
  end if;

  begin
    insert into public.edition_media (organization_id, property_id, kind, file_name)
    values ('00000000-0000-0000-0000-000000000000', '96700000-0000-4000-8000-000000000001', 'programa', 'setup.exe');
    raise exception 'FALHA (a): kind fora da lista foi aceito';
  exception when check_violation then null;
  end;
  raise notice 'OK (a): kind arquivo aceito no projeto raiz, kind desconhecido recusado';
end $$;

-- (b) a edição lê o acervo pela mesma RLS, sem cópia -------------------------
do $$
begin
  if (select count(*) from public.edition_media
       where property_id = '96700000-0000-4000-8000-000000000001' and kind = 'arquivo') <> 1 then
    raise exception 'FALHA (b): membro não leu o acervo do projeto raiz';
  end if;
  if exists (select 1 from public.edition_media where property_id = '96700000-0000-4000-8000-000000000002') then
    raise exception 'FALHA (b): o acervo foi copiado para a edição';
  end if;
  raise notice 'OK (b): o acervo fica só no raiz e o membro o lê';
end $$;
reset role;

-- (c) no histórico, arquivo conta como documento -----------------------------
insert into public.edition_media_objects (media_id, variant, status, size_bytes, completed_at) values
  ('e6700000-0000-4000-8000-000000000001', 'original', 'enviado', 1200000, now());
do $$
declare _r record;
begin
  perform public.registrar_uso_de_armazenamento('2026-12-07');
  for _r in
    select tipo, bytes, objetos from public.storage_usage_daily
     where organization_id = 'c6700000-0000-4000-8000-000000000001' and dia = '2026-12-07'
  loop
    if (_r.tipo, _r.bytes, _r.objetos) not in (('video', 0::bigint, 0), ('foto', 0::bigint, 0), ('documento', 1200000::bigint, 1)) then
      raise exception 'FALHA (c): % = % bytes / % objetos', _r.tipo, _r.bytes, _r.objetos;
    end if;
  end loop;
  raise notice 'OK (c): arquivo do acervo entra no histórico como documento';
end $$;

-- (d) o filtro tipo do admin aceita arquivo ----------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"67000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
do $$
declare _j jsonb;
begin
  _j := public.admin_armazenamento_arquivos('c6700000-0000-4000-8000-000000000001', '{"tipo":"arquivo"}');
  if (_j ->> 'total')::integer <> 1 or _j -> 'itens' -> 0 ->> 'tipo' <> 'arquivo' then
    raise exception 'FALHA (d): filtro tipo=arquivo devolveu %', _j;
  end if;
  _j := public.admin_armazenamento_arquivos('c6700000-0000-4000-8000-000000000001', '{"tipo":"video"}');
  if (_j ->> 'total')::integer <> 0 then
    raise exception 'FALHA (d): filtro tipo=video devolveu o arquivo';
  end if;
  begin
    perform public.admin_armazenamento_arquivos('c6700000-0000-4000-8000-000000000001', '{"tipo":"outro"}');
    raise exception 'FALHA (d): tipo desconhecido aceito no filtro';
  exception when sqlstate '22023' then null;
  end;
  raise notice 'OK (d): admin filtra por tipo arquivo e recusa tipo desconhecido';
end $$;
reset role;

rollback;
