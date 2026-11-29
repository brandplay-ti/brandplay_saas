-- Guias de tela dispensados (0050, BP-49). Transação revertida no fim.
--
-- (a) o membro grava e lê o próprio guia; o dono vem da sessão
-- (b) ninguém lê nem altera o guia de outro membro, nem o owner
-- (c) não grava em nome de outro usuário nem em organização de que não é membro
-- (d) membro revogado perde o acesso às próprias linhas
-- (e) identificador de tela fora do formato é recusado
-- (f) anon sem acesso

\echo '=== Testes dos guias de tela ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '5a000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'guia.owner.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '5b000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'guia.owner.b@teste.local', '{"full_name":"Owner B"}'),
  ('00000000-0000-0000-0000-000000000000', '5c000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'guia.comercial.a@teste.local', '{"full_name":"Comercial A"}');

insert into public.organizations (id, owner_id, name) values
  ('a5000000-0000-4000-8000-000000000001', '5a000000-0000-4000-8000-00000000000a', 'Org A guias'),
  ('b5000000-0000-4000-8000-000000000002', '5b000000-0000-4000-8000-00000000000b', 'Org B guias');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('a5000000-0000-4000-8000-000000000001', '5c000000-0000-4000-8000-00000000000c', 'comercial', 'ativo');

-- (a) e (c) como Comercial A ------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);

do $$
begin
  -- (a) Sem user_id: o dono vem de auth.uid().
  insert into public.user_page_guides (organization_id, page)
  values ('a5000000-0000-4000-8000-000000000001', 'projetos');
  if not exists (
    select 1 from public.user_page_guides
     where user_id = '5c000000-0000-4000-8000-00000000000c'
       and organization_id = 'a5000000-0000-4000-8000-000000000001'
       and page = 'projetos'
  ) then
    raise exception 'FALHA (a): o membro não lê o próprio guia dispensado';
  end if;

  -- Dispensar de novo atualiza a mesma linha (upsert do portal).
  insert into public.user_page_guides (organization_id, page)
  values ('a5000000-0000-4000-8000-000000000001', 'projetos')
  on conflict (user_id, organization_id, page) do update set dismissed_at = now();
  raise notice 'OK (a): o membro grava e lê o próprio guia, com o dono vindo da sessão';

  -- (c) Em nome de outro usuário.
  begin
    insert into public.user_page_guides (user_id, organization_id, page)
    values ('5a000000-0000-4000-8000-00000000000a', 'a5000000-0000-4000-8000-000000000001', 'contratos');
    raise exception 'FALHA (c): gravou guia em nome de outro usuário';
  exception when insufficient_privilege then null;
  end;
  -- Em organização de que não é membro.
  begin
    insert into public.user_page_guides (organization_id, page)
    values ('b5000000-0000-4000-8000-000000000002', 'contratos');
    raise exception 'FALHA (c): gravou guia em organização de que não é membro';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (c): não grava por outro usuário nem fora das próprias organizações';

  -- (e) Formato do identificador.
  begin
    insert into public.user_page_guides (organization_id, page)
    values ('a5000000-0000-4000-8000-000000000001', 'Projetos/../x');
    raise exception 'FALHA (e): aceitou identificador de tela fora do formato';
  exception when check_violation then null;
  end;
  raise notice 'OK (e): identificador de tela fora do formato é recusado';
end $$;
reset role;

-- (b) Owner A não vê nem altera o guia do Comercial A -------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5a000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);

do $$
declare
  _n int;
begin
  if exists (select 1 from public.user_page_guides) then
    raise exception 'FALHA (b): owner lê o guia de outro membro';
  end if;
  update public.user_page_guides set page = 'contratos' where page = 'projetos';
  get diagnostics _n = row_count;
  if _n <> 0 then
    raise exception 'FALHA (b): owner alterou o guia de outro membro';
  end if;
  delete from public.user_page_guides where page = 'projetos';
  get diagnostics _n = row_count;
  if _n <> 0 then
    raise exception 'FALHA (b): owner apagou o guia de outro membro';
  end if;
  raise notice 'OK (b): guia de outro membro fica fora do alcance, mesmo do owner';
end $$;
reset role;

-- (d) Comercial A revogado não lê mais as próprias linhas ---------------------
update public.organization_members set status = 'revogado'
 where organization_id = 'a5000000-0000-4000-8000-000000000001'
   and user_id = '5c000000-0000-4000-8000-00000000000c';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5c000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);

do $$
begin
  if exists (select 1 from public.user_page_guides) then
    raise exception 'FALHA (d): membro revogado ainda lê o próprio guia';
  end if;
  raise notice 'OK (d): membro revogado perde o acesso';
end $$;
reset role;

-- (f) anon -------------------------------------------------------------------
set local role anon;
do $$
begin
  begin
    perform 1 from public.user_page_guides limit 1;
    raise exception 'FALHA (f): anon lê user_page_guides';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (f): anon sem acesso';
end $$;
reset role;

rollback;

\echo '=== Fim dos testes dos guias de tela ==='
