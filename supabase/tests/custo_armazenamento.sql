-- Evolução, crescimento e custo do armazenamento (0058, BP-54.08).
--
--   npm run supabase:test
--
-- Transação revertida no fim. A = owner da Org A, M = membro comercial da
-- Org A, S = superadmin, P = suporte. As datas são relativas ao mês corrente
-- de Brasília, para o teste não depender do dia em que roda.

\echo ''
\echo '=== Testes de evolução e custo do armazenamento (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '58000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'custo.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '58000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'custo.m@teste.local', '{"full_name":"Membro M"}'),
  ('00000000-0000-0000-0000-000000000000', '58000000-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'custo.s@teste.local', '{"full_name":"Superadmin S"}'),
  ('00000000-0000-0000-0000-000000000000', '58000000-0000-4000-8000-00000000000f', 'authenticated', 'authenticated', 'custo.p@teste.local', '{"full_name":"Suporte P"}');

insert into public.organizations (id, owner_id, name) values
  ('c8000000-0000-4000-8000-000000000001', '58000000-0000-4000-8000-00000000000a', 'Org A (custo)'),
  ('c8000000-0000-4000-8000-000000000002', '58000000-0000-4000-8000-00000000000a', 'Org Nova (custo)');
insert into public.organization_members (organization_id, user_id, role, status) values
  ('c8000000-0000-4000-8000-000000000001', '58000000-0000-4000-8000-00000000000c', 'comercial', 'ativo');

-- Org A: fim de dois meses atrás 1 GB; meio do mês passado 1,5 GB; fim do mês
-- passado 2 GB de vídeo + 0,5 GB de documento; hoje 4 GB de vídeo.
-- Org Nova: histórico só deste mês (base = primeiro registro do mês).
do $$
declare
  _hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  _ini  date := date_trunc('month', _hoje)::date;
begin
  insert into public.storage_usage_daily (organization_id, dia, tipo, bytes, objetos) values
    ('c8000000-0000-4000-8000-000000000001', (_ini - interval '1 month')::date - 1, 'video', 1000000000, 1),
    ('c8000000-0000-4000-8000-000000000001', (_ini - interval '1 month')::date + 14, 'video', 1500000000, 1),
    ('c8000000-0000-4000-8000-000000000001', _ini - 1, 'video', 2000000000, 2),
    ('c8000000-0000-4000-8000-000000000001', _ini - 1, 'documento', 500000000, 1),
    ('c8000000-0000-4000-8000-000000000001', _hoje, 'video', 4000000000, 3),
    ('c8000000-0000-4000-8000-000000000002', _ini, 'foto', 100000000, 1);
  if _hoje > _ini then
    insert into public.storage_usage_daily (organization_id, dia, tipo, bytes, objetos)
    values ('c8000000-0000-4000-8000-000000000002', _hoje, 'foto', 300000000, 2);
  end if;
end $$;

select public.platform_admin_grant('custo.s@teste.local', 'Teste de custo do armazenamento');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"58000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
select public.admin_equipe_conceder_suporte('custo.p@teste.local', 'Teste de custo do armazenamento');
reset role;

-- (a) anônimo, membro e owner não acessam; suporte não define preço ---------
set local role anon;
do $$
begin
  begin
    perform public.admin_armazenamento_evolucao();
    raise exception 'FALHA (a): anônimo chamou a evolução';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.storage_settings;
    raise exception 'FALHA (a): anônimo leu o preço';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (a): anônimo sem acesso';
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"58000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.admin_armazenamento_evolucao('c8000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): membro chamou a evolução';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (a): membro recebe erro';
end $$;

select set_config('request.jwt.claims', '{"sub":"58000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.admin_armazenamento_evolucao('c8000000-0000-4000-8000-000000000001');
    raise exception 'FALHA (a): owner chamou a evolução';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_armazenamento_definir_preco(1);
    raise exception 'FALHA (a): owner definiu o preço';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.storage_settings;
    raise exception 'FALHA (a): owner leu o preço';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (a): owner recebe erro e não lê o preço';
end $$;

select set_config('request.jwt.claims', '{"sub":"58000000-0000-4000-8000-00000000000f","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.admin_armazenamento_definir_preco(10, 'suporte tentando');
    raise exception 'FALHA (a): suporte definiu o preço';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK (a): suporte não define o preço';
end $$;

-- (b) suporte vê série e crescimento, sem custo -----------------------------
do $$
declare
  _r jsonb;
  _mes_passado text := to_char((date_trunc('month', now() at time zone 'America/Sao_Paulo') - interval '1 month'), 'YYYY-MM');
  _item jsonb;
  -- No dia 1 só existe o registro da base: crescimento zero.
  _cresce_nova bigint := case
    when (now() at time zone 'America/Sao_Paulo')::date > date_trunc('month', now() at time zone 'America/Sao_Paulo')::date
    then 200000000 else 0 end;
begin
  _r := public.admin_armazenamento_evolucao('c8000000-0000-4000-8000-000000000001');
  if jsonb_array_length(_r -> 'serie') <> 12 then
    raise exception 'FALHA (b): série devia ter 12 meses, veio %', jsonb_array_length(_r -> 'serie');
  end if;
  if (_r -> 'serie' -> 11 ->> 'mes') <> to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM') then
    raise exception 'FALHA (b): último mês da série devia ser o corrente: %', _r -> 'serie' -> 11;
  end if;
  select x into _item from jsonb_array_elements(_r -> 'serie') x where x ->> 'mes' = _mes_passado;
  if (_item ->> 'bytes')::bigint <> 2500000000 or (_item ->> 'video_bytes')::bigint <> 2000000000
     or (_item ->> 'documento_bytes')::bigint <> 500000000 then
    raise exception 'FALHA (b): mês passado devia ser o último dia (2,5 GB), veio %', _item;
  end if;
  if (_r -> 'serie' -> 0 ->> 'bytes') is not null then
    raise exception 'FALHA (b): mês sem registro devia vir nulo: %', _r -> 'serie' -> 0;
  end if;
  if (_r -> 'atual' ->> 'bytes')::bigint <> 4000000000 or (_r ->> 'crescimento_mes_bytes')::bigint <> 1500000000 then
    raise exception 'FALHA (b): atual 4 GB e crescimento 1,5 GB esperados, veio %', _r;
  end if;
  if (_r ->> 'custo_visivel')::boolean or _r ->> 'custo_centavos' is not null or _r ->> 'preco_gb_mes_centavos' is not null then
    raise exception 'FALHA (b): suporte não pode ver custo nem preço: %', _r;
  end if;

  -- Histórico só deste mês: a base é o primeiro registro do mês.
  _r := public.admin_armazenamento_evolucao('c8000000-0000-4000-8000-000000000002', 3);
  if jsonb_array_length(_r -> 'serie') <> 3 or (_r ->> 'crescimento_mes_bytes')::bigint <> _cresce_nova then
    raise exception 'FALHA (b): org nova devia crescer 0,2 GB numa série de 3 meses, veio %', _r;
  end if;

  raise notice 'OK (b): suporte vê série mensal e crescimento, sem custo';
end $$;

-- (c) entradas inválidas ----------------------------------------------------
do $$
begin
  begin
    perform public.admin_armazenamento_evolucao(null, 0);
    raise exception 'FALHA (c): aceitou 0 meses';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.admin_armazenamento_evolucao('c8000000-0000-4000-8000-0000000000ff');
    raise exception 'FALHA (c): aceitou organização inexistente';
  exception when no_data_found then null;
  end;
  raise notice 'OK (c): meses fora da faixa e organização inexistente recusados';
end $$;

-- (d) superadmin: sem preço, sem custo; com preço, custo e auditoria --------
select set_config('request.jwt.claims', '{"sub":"58000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
do $$
declare _r jsonb;
begin
  perform public.admin_armazenamento_definir_preco(null, 'limpa para o teste');
  _r := public.admin_armazenamento_evolucao('c8000000-0000-4000-8000-000000000001');
  if not (_r ->> 'custo_visivel')::boolean or _r ->> 'custo_centavos' is not null then
    raise exception 'FALHA (d): sem preço o custo devia ser nulo e visível ao superadmin: %', _r;
  end if;

  begin
    perform public.admin_armazenamento_definir_preco(-1);
    raise exception 'FALHA (d): aceitou preço negativo';
  exception when check_violation then null;
  end;

  perform public.admin_armazenamento_definir_preco(10, 'Preço do R2 convertido');
  _r := public.admin_armazenamento_evolucao('c8000000-0000-4000-8000-000000000001');
  if (_r ->> 'preco_gb_mes_centavos')::integer <> 10 or (_r ->> 'custo_centavos')::bigint <> 40 then
    raise exception 'FALHA (d): 4 GB a 10 centavos devia custar 40 centavos, veio %', _r;
  end if;

  if not exists (
    select 1 from public.platform_admin_audit_log
     where action = 'armazenamento_preco_alterado'
       and admin_user_id = '58000000-0000-4000-8000-00000000000e'
       and (after ->> 'price_per_gb_month_cents')::integer = 10
       and comment = 'Preço do R2 convertido'
  ) then
    raise exception 'FALHA (d): troca de preço sem auditoria';
  end if;
  -- Plataforma: soma de todos os clientes no último dia registrado (o
  -- superadmin lê o histórico direto, então dá para conferir aqui).
  _r := public.admin_armazenamento_evolucao();
  if (_r -> 'atual' ->> 'bytes')::bigint <> (
       select sum(bytes) from public.storage_usage_daily where dia = (select max(dia) from public.storage_usage_daily)) then
    raise exception 'FALHA (d): total da plataforma diferente da soma do último dia: %', _r -> 'atual';
  end if;
  raise notice 'OK (d): superadmin define o preço com auditoria e vê o custo estimado e o total da plataforma';
end $$;

-- O suporte continua sem custo depois do preço definido.
select set_config('request.jwt.claims', '{"sub":"58000000-0000-4000-8000-00000000000f","role":"authenticated"}', true);
do $$
declare _r jsonb;
begin
  _r := public.admin_armazenamento_evolucao();
  if _r ->> 'custo_centavos' is not null or _r ->> 'preco_gb_mes_centavos' is not null then
    raise exception 'FALHA (d): suporte viu o custo depois do preço definido: %', _r;
  end if;
  raise notice 'OK (d): suporte segue sem custo nem preço';
end $$;
reset role;

rollback;
