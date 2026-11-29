-- 0050_guias_de_tela.sql
--
-- Guia de cada tela no primeiro uso (BP-49, docs/business/primeiros-passos.md).
-- As telas do guia "Primeiros passos" mostram um painel que explica para que
-- servem e por onde começar. Esta tabela guarda quais painéis o usuário já
-- dispensou, para o painel não voltar sozinho.
--
-- Decisões:
--
--   1. Escopo por usuário e organização (padrão 3 de .claude/rules/supabase.md,
--      como `user_dashboard_preferences`): cada membro dispensa o próprio guia;
--      um admin não lê nem altera o de outro membro. A organização entra na
--      chave porque o mesmo usuário pode estar em várias, cada uma no seu
--      momento de uso.
--   2. `page` é um identificador curto da tela (`projetos`, `projeto-cotas`,
--      ...), definido no portal (`portal/src/lib/guiasDeTela.ts`). O banco só
--      confere o formato: tela nova no portal não pede migration.
--   3. "Ver de novo" não apaga a linha: o painel reabre na própria tela, e a
--      linha só registra que o guia não precisa abrir sozinho.
--   4. Sem limite por plano. Entra no bloqueio de cobrança (0026), como toda
--      tabela de organização.

create table public.user_page_guides (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  page text not null,
  dismissed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_page_guides_pkey primary key (user_id, organization_id, page),
  constraint user_page_guides_page_formato check (page ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(page) <= 40)
);

comment on table public.user_page_guides is
  'Guias de tela que o usuário já dispensou, por organização (BP-49). Escopo por usuário: cada um só lê e grava as próprias linhas.';

create index user_page_guides_organization_id_idx on public.user_page_guides (organization_id);

create trigger trg_user_page_guides_updated_at
  before update on public.user_page_guides
  for each row execute function public.update_updated_at_column();

-- ─── RLS ────────────────────────────────────────────────────────────────────
-- Só as próprias linhas, e só nas organizações de que é membro ativo.
alter table public.user_page_guides enable row level security;

create policy user_page_guides_own on public.user_page_guides
  for all to authenticated
  using (user_id = auth.uid() and public.is_org_member(organization_id))
  with check (user_id = auth.uid() and public.is_org_member(organization_id));

-- Bloqueio de cobrança (formato da 0026).
create policy billing_access_restrictive on public.user_page_guides
  as restrictive for all to authenticated
  using (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]))
  with check (organization_id is null or organization_id <> all ((select public.billing_blocked_orgs())::uuid[]));

revoke all on public.user_page_guides from anon, authenticated;
grant select, insert, update, delete on public.user_page_guides to authenticated;
grant all on public.user_page_guides to service_role;

insert into migrations.schema_migrations (version)
values ('0050_guias_de_tela');
