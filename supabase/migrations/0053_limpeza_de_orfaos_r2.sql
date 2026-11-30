-- 0053_limpeza_de_orfaos_r2.sql
--
-- Limpeza dos objetos órfãos no Cloudflare R2 (BP-7.20, ADR-0015, D3).
--
-- Excluir um projeto, uma edição ou uma organização apaga em cascata
-- `edition_media` e `edition_media_objects` (0049), mas o arquivo continua no
-- R2 sem nenhuma linha que aponte para ele: ninguém mais o apaga e ele segue
-- custando armazenamento. Esta migration guarda a chave do objeto quando a
-- linha some e agenda a remoção no R2.
--
-- Decisões (BP-7.20, 2026-11-30):
--
--   1. Só órfãos. Sai do R2 apenas o objeto cuja linha em
--      `edition_media_objects` foi apagada. Mídia arquivada continua
--      guardada: a D3 ("sem política de limpeza") vale para o material do
--      cliente, não para arquivo sem dono.
--   2. Carência de 30 dias entre a exclusão no banco e a remoção no R2
--      (`purge_after`). Cobre a restauração de um backup recente e o erro de
--      quem excluiu. Se, ao vencer, alguma linha voltou a apontar para a
--      mesma chave (restore), a remoção é cancelada.
--   3. O banco não fala com o R2 (assinatura SigV4 e chave só no serviço
--      `functions`). O `pg_cron` chama, pelo `pg_net`, a Edge Function
--      `limpar-r2-orfaos` na rede interna do Compose; ela apaga o que venceu.
--   4. A chamada leva um token gerado aqui, guardado em `r2_limpeza_config`
--      (sem acesso pela API, só `service_role` lê). Nada a configurar por
--      ambiente: a migration gera um token diferente em cada banco.
--   5. A fila é dado da plataforma: RLS ligada, nenhuma policy, nada para
--      `anon` e `authenticated`. Por isso não leva a
--      `billing_access_restrictive` (exceção registrada no teste (m) de
--      `supabase/tests/cobranca.sql`).
--
-- `pg_cron` e `pg_net` precisam estar em `shared_preload_libraries` (padrão
-- da imagem `supabase/postgres`). Se faltar, a migration para aqui, sem
-- aplicar nada.

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_net')
     or position('pg_net' in current_setting('shared_preload_libraries')) = 0
     or position('pg_cron' in current_setting('shared_preload_libraries')) = 0 then
    raise exception 'pg_net ou pg_cron indisponível neste Postgres'
      using hint = 'A 0053 exige pg_cron e pg_net em shared_preload_libraries (padrão da imagem supabase/postgres). Confira a configuração do serviço do banco no Dockploy.';
  end if;
end $$;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ─── 1. Fila de objetos órfãos ──────────────────────────────────────────────
create table public.r2_orphan_objects (
  id uuid primary key default gen_random_uuid(),
  -- Sem FK: a organização pode já ter sido excluída. Fica só para o operador
  -- saber de onde veio o objeto.
  organization_id uuid,
  object_key text not null,
  upload_id text,
  size_bytes bigint,
  purge_after timestamptz not null default now() + interval '30 days',
  attempts integer not null default 0,
  last_error text,
  purged_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint r2_orphan_objects_attempts_check check (attempts >= 0),
  constraint r2_orphan_objects_last_error_check check (last_error is null or length(last_error) <= 500),
  constraint r2_orphan_objects_fim_check check (purged_at is null or cancelled_at is null)
);

comment on table public.r2_orphan_objects is
  'Objetos do R2 cuja linha em edition_media_objects foi apagada (0053, BP-7.20). A Edge Function limpar-r2-orfaos remove do R2 o que passou de purge_after (30 dias) e cancela se a chave voltou a existir no banco.';

-- A função busca só o que está pendente e venceu.
create index r2_orphan_objects_pendentes_idx
  on public.r2_orphan_objects (purge_after)
  where purged_at is null and cancelled_at is null;

-- Os privilégios padrão do Supabase dão tudo ao service_role em tabela nova:
-- revoga e concede só o que a limpar-r2-orfaos usa. A inclusão é do gatilho.
alter table public.r2_orphan_objects enable row level security;
revoke all on table public.r2_orphan_objects from public, anon, authenticated, service_role;
grant select, update on table public.r2_orphan_objects to service_role;

create trigger trg_r2_orphan_objects_updated_at
  before update on public.r2_orphan_objects
  for each row execute function public.update_updated_at_column();

-- ─── 2. Gatilho: a linha sumiu, a chave entra na fila ───────────────────────
create or replace function public.tg_r2_objeto_orfao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.r2_orphan_objects (organization_id, object_key, upload_id, size_bytes)
  values (old.organization_id, old.object_key, old.upload_id, old.size_bytes);
  return old;
end;
$$;

revoke all on function public.tg_r2_objeto_orfao() from public, anon, authenticated;
grant execute on function public.tg_r2_objeto_orfao() to service_role;

comment on function public.tg_r2_objeto_orfao() is
  'Limpeza do R2 (0053): ao apagar uma linha de edition_media_objects (inclusive em cascata), guarda a chave em r2_orphan_objects para remoção depois da carência.';

create trigger trg_edition_media_objects_orfao
  after delete on public.edition_media_objects
  for each row execute function public.tg_r2_objeto_orfao();

-- ─── 3. Token e endereço da chamada ─────────────────────────────────────────
-- Uma linha só. O endereço é o do serviço `functions` na rede interna do
-- Compose, igual em local, homologação e produção. O token são dois UUID v4
-- aleatórios (nativos do Postgres): o `gen_random_bytes` do pgcrypto fica no
-- schema `extensions` na imagem do Supabase e no `public` em outros bancos.
create table public.r2_limpeza_config (
  id boolean primary key default true,
  token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  url text not null default 'http://functions:9000/limpar-r2-orfaos',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint r2_limpeza_config_uma_linha check (id),
  constraint r2_limpeza_config_token_check check (length(token) >= 32),
  constraint r2_limpeza_config_url_check check (url ~ '^https?://')
);

comment on table public.r2_limpeza_config is
  'Limpeza do R2 (0053): token e endereço da chamada do pg_cron à Edge Function limpar-r2-orfaos. Só service_role lê; ninguém da API escreve.';

alter table public.r2_limpeza_config enable row level security;
revoke all on table public.r2_limpeza_config from public, anon, authenticated, service_role;
grant select on table public.r2_limpeza_config to service_role;

create trigger trg_r2_limpeza_config_updated_at
  before update on public.r2_limpeza_config
  for each row execute function public.update_updated_at_column();

insert into public.r2_limpeza_config default values;

-- ─── 4. Disparo diário ──────────────────────────────────────────────────────
-- Só chama a função quando há algo vencido. Devolve o id do pedido do pg_net
-- (resposta em net._http_response) ou null quando não havia nada a fazer.
-- Como a 0047: não é SECURITY DEFINER e ninguém da API executa; quem roda é
-- o dono do job, e quem opera o banco pode chamar à mão.
create or replace function public.disparar_limpeza_r2()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  _config public.r2_limpeza_config;
begin
  if not exists (
    select 1 from public.r2_orphan_objects
     where purged_at is null and cancelled_at is null and purge_after <= now()
  ) then
    return null;
  end if;

  select * into _config from public.r2_limpeza_config where id;
  return net.http_post(
    url := _config.url,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || _config.token,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
end;
$$;

comment on function public.disparar_limpeza_r2() is
  'Limpeza do R2 (0053): chama a Edge Function limpar-r2-orfaos pelo pg_net quando há objeto órfão vencido. Rodada diária pelo job limpar-r2-orfaos do pg_cron.';

revoke all on function public.disparar_limpeza_r2() from public, anon, authenticated, service_role;

-- 04:30 UTC (01:30 em Brasília), depois da retenção dos logs (03:00 UTC). Com o
-- mesmo nome, `cron.schedule` atualiza o job em vez de duplicar.
select cron.schedule(
  'limpar-r2-orfaos',
  '30 4 * * *',
  'select public.disparar_limpeza_r2()'
);

insert into migrations.schema_migrations (version)
values ('0053_limpeza_de_orfaos_r2');
