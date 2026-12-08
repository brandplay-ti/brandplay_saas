# SCHEMA_NOTES — reconstrução do schema BrandPlay a partir de types.ts

> Desde a ADR-0006 o frontend vive no workspace `portal/`: os caminhos
> `src/...` citados abaixo estão hoje em `portal/src/...`.

Este schema (`0001_extensions.sql` … `0005_rls_policies.sql`) foi **inferido**
a partir de `src/integrations/supabase/types.ts` (~4446 linhas, lido por
completo), porque não há `supabase/migrations/` no repositório nem acesso ao
projeto remoto (Lovable Cloud) para rodar `supabase db pull`. O risco de
divergência em relação ao banco remoto real foi aceito conscientemente pelo
usuário. Este documento lista **todas** as suposições, riscos e pontos de
incerteza conhecidos, para que sejam revisados/corrigidos antes de considerar
este schema "fonte da verdade".

## Números

- **71 tabelas** reconstruídas em `0003_tables.sql` (o pedido original
  estimava "~65"; a contagem real no types.ts é 71).
- **16 enums** reconstruídos em `0002_enums.sql`, com valores **confirmados**
  (não é suposição — types.ts é gerado por introspecção do banco real, então
  os literais dos enums são texto fonte confiável).
- **1 view** (`crm_unlinked_records`) existe no banco remoto (bloco `Views`
  do types.ts) e **NÃO foi recriada** — não há como inferir a query SQL por
  trás de uma view apenas a partir do formato de suas colunas de saída
  (`created_at`, `entity_id`, `entity_type`, `label`, `organization_id`).
  Seria necessário reescrever essa lógica de negócio do zero; deixado como
  gap explícito.
- **~30 funções de negócio** (RPCs) aparecem no bloco `Functions` do
  types.ts (ex.: `generate_contract_installments`,
  `generate_contract_deliveries`, `merge_sponsors`, `sync_opportunity_stage`,
  `create_organization_with_owner`, `score_leads`, etc.). **Nenhuma delas foi
  reconstruída** — o Passo 4 da tarefa pedia apenas as funções de suporte a
  RLS (`is_org_member`, `has_org_role` e outras que as policies precisassem).
  Essas ~30 funções são lógica de negócio (a maioria provavelmente chamada
  pelas Edge Functions em `supabase/functions/`) e precisam ser reescritas
  separadamente antes do self-host funcionar por completo. Suas assinaturas
  já estão documentadas no types.ts original, o que ajuda a reimplementá-las.

## Divergência deliberada: funções de RLS com assinatura diferente do remoto

O types.ts original lista:
```
is_org_member: { Args: { _org_id: string; _user_id: string }; Returns: boolean }
has_org_role: { Args: { _org_id; _roles: org_role[]; _user_id }; Returns: boolean }
```
ou seja, no banco remoto essas funções recebem `_user_id` explicitamente
(uso típico: chamadas a partir de Edge Functions com service role, ou RPCs
client-side passando `auth.uid()` manualmente).

Neste schema reconstruído, criamos (em `0004_functions.sql`) versões com
assinatura **simplificada e mais segura para uso direto em policies de RLS**
— exatamente como pedido no Passo 3 da tarefa:
```
is_org_member(target_org_id uuid) -- usa auth.uid() internamente
has_org_role(target_org_id uuid, allowed_roles text[]) -- usa auth.uid() internamente
```
Isso é uma escolha deliberada (instruída explicitamente na tarefa), mas
diverge da assinatura do banco remoto. Se algum código client-side chamar
`supabase.rpc('is_org_member', { _org_id, _user_id })` esperando a assinatura
antiga, ele vai quebrar contra este schema. Não encontrei esse padrão de uso
no frontend (grep não indicou chamadas diretas a essas RPCs a partir de
`src/`), mas vale confirmar antes de ir para produção.

## organization_id: nullable e sem FK formal no remoto (mudança deliberada)

A quase totalidade das ~71 tabelas tem uma coluna `organization_id` que:

1. É **nullable** no types.ts (`string | null`) mesmo em tabelas onde,
   logicamente, toda linha deveria pertencer a uma organização. Mantivemos
   essa nullability no schema reconstruído (não forcei `not null`) porque
   não há garantia de que a aplicação sempre preenche o campo, e forçar
   `not null` sem certeza quebraria inserts existentes. **Risco**: sob as
   policies de RLS deste schema, qualquer linha com `organization_id = null`
   fica **inacessível** (nem membro, nem admin, ninguém vê) — isso é
   proposital (nenhuma linha "órfã" deve vazar), mas significa que um bug de
   aplicação que esqueça de popular `organization_id` vai silenciosamente
   esconder a linha em vez de dar erro. Recomendação: considerar `not null`
   depois de confirmar com dados reais que o campo é sempre populado.
2. **Não tinha uma foreign key formal** no banco remoto na maioria dos casos
   — no bloco `Relationships` do types.ts, apenas 5 tabelas mostravam FK
   explícita de `organization_id` para `organizations` (`organization_invites`,
   `organization_members`, `pipeline_funnels`, `pipeline_stage_slas`,
   `team_audit_log`). Em todas as outras ~50+ tabelas, `organization_id`
   aparentava ser uma coluna "solta" (sem integridade referencial formal).
   **Decisão tomada aqui**: adicionamos a FK `organization_id -> organizations(id)
   on delete cascade` em **todas** as tabelas que têm a coluna, como melhoria
   de integridade referencial. Isso é uma divergência intencional em relação
   ao remoto — se o objetivo for reproduzir o remoto 100% fielmente (bugs
   inclusos), essas FKs precisariam ser removidas.

## Enums usados como default: suposições de valor

Várias colunas têm `?` no tipo `Insert` (indicando que o banco tem um
`default`), mas o types.ts não revela qual é o valor literal do default. Os
seguintes defaults são **suposições** (marcadas também com comentário inline
no SQL de `0003_tables.sql`):

- `ai_conversations.title` → `'Nova conversa'`
- `ai_suggestions.priority` → `'media'`, `ai_suggestions.status` → `'pendente'`
- `assets.status` → `'disponivel'`
- `brandtrack_detections.exposure_type` → `'logo'`, `review_status` → `'pendente'`
- `brandtrack_event_brands.sponsor_status` → `'esperado'`
- `brandtrack_media.status` → `'pendente'`
- `contracts` (nenhum campo texto solto com default suposto — usa enums)
- `crm_tasks.task_type` → `'geral'`, `priority` → `'media'`, `status` → `'pendente'`
- `delivery_attachments.kind` → `'foto'`
- `error_reports.severity` → `'error'`, `source` → `'frontend'`
- `lead_scores.classification` → `'morno'`
- `notifications.priority` → `'media'`
- `opportunity_activities.activity_type` → `'tarefa'`, `status` → `'pendente'`
- `opportunity_comments.kind` → `'comentario'`
- `opportunity_contacts.contact_type` → `'decisor'`
- `organization_invites.status` → `'pendente'`, `role` → `'comercial'`
- `property_checklist_items.status` → `'pendente'`
- `property_events.event_type` → `'evento'`, `status` → `'agendado'`
- `property_leads.status` → `'novo'`
- `property_media.media_type` → `'foto'`
- `sponsor_documents.category` → `'outro'`
- `sponsor_invites.status` → `'pendente'`
- `sponsorship_tiers.level` → `'ouro'`
- `sports_properties.status` → `'ativo'`
- `sponsors.priority` (enum `sponsor_priority`) → `'C'` (poderia ser `'B'`; não há
  como confirmar sem o dado real)
- `tier_sales.status` → `'reservado'`

**Confirmados por evidência real** (não são suposições — encontrados no
código das Edge Functions em `supabase/functions/`):
- `organization_members.status` → `'ativo'` (e `'revogado'` ao remover),
  visto em `supabase/functions/manage-team-access/index.ts`.
- `organization_invites.expires_at` → `now() + interval '14 days'`, confirmado
  em `manage-team-access/index.ts` (`newExpiresAt = Date.now() + 14*24*60*60*1000`
  usado no *reenvio*; assumimos que a criação inicial usa o mesmo intervalo).
- `sponsor_invites.expires_at` → mesmo padrão de 14 dias, confirmado em
  `supabase/functions/manage-portal-access/index.ts`.
- `sponsor_portal_access.status` → `'ativo'`, confirmado no mesmo arquivo.
- `organizations.currency/locale/timezone` → defaults `'BRL'`/`'pt-BR'`/
  `'America/Sao_Paulo'` são suposição (não encontrados explicitamente no
  código), mas fortemente sugeridos pelo contexto 100% em português/Brasil de
  todo o app (enums em português, moeda BRL implícita em toda a UI).

## Tipos de dados: escolhas ambíguas

- **Campos de tempo de vídeo** em `brandtrack_detections`
  (`start_time`, `end_time`, `duration`) foram modelados como
  `numeric(10,3)` (segundos com precisão de milissegundo) em vez de
  `integer`, por serem timestamps de vídeo que plausivelmente precisam de
  precisão fracionária. `width`, `height`, `position_x`, `position_y` foram
  modelados como `integer` (pixels).
- `opportunity_comments.mentions` foi modelado como `uuid[]` (assumindo que
  são ids de membros mencionados via `@`). Poderia alternativamente ser
  `text[]` se o app armazenar nomes/e-mails livres em vez de ids.
- `contracts.custom_due_dates` mantido como `text[]` (formato original
  "string[]" no types.ts) em vez de `date[]`, por incerteza sobre o formato
  exato armazenado (poderia ser "DD/MM" em vez de data ISO completa).
- `proposals.valid_until` modelado como `timestamptz` (não segue o padrão de
  nome `*_date` das outras colunas de data, e o types.ts não deixa claro se é
  hora completa ou só data).
- Campos de tamanho de arquivo (`file_size`, `size_bytes`) foram modelados
  como `bigint` (não `integer`) para suportar arquivos grandes sem risco de
  overflow.
- `assets.exclusivity_terms`, `sponsors.locations`, `sports_properties.locations`,
  `sponsors.tags`, `sponsor_crm_profiles.tags`, `backend_error_logs.attempted_row_keys`,
  `sponsor_brandtrack_profiles.brand_colors`/`detection_aliases`,
  `brandtrack_event_brands.aliases` — todos mantidos como `text[]` (arrays de
  texto livre), consistente com o `string[]` do types.ts.

## organization_id: herdado vs. direto — tabelas onde a decisão não é óbvia

- `ai_messages` é a **única** tabela sem `organization_id` próprio que
  referencia uma tabela com `organization_id` (`ai_conversations`) — tratada
  com o padrão de herança (Padrão 2).
- `notifications` **tem** `organization_id` direto, mas foi tratada como
  **escopo por usuário** (Padrão 3: `user_id = auth.uid()`) em vez de
  tenant-by-row, porque uma notificação é pessoal — um admin da organização
  não deveria enxergar notificações de outro usuário só por serem da mesma
  org. Essa é uma decisão de design tomada aqui, não uma regra explícita da
  tarefa original; revisar se o comportamento esperado é outro.
- `user_dashboard_preferences` e `user_stage_probabilities` têm
  `organization_id` **e** `user_id` — tratadas com uma policy combinada
  (usuário E membro da organização), já que são preferências pessoais
  escopadas por organização.
- `user_roles` (papel de plataforma `app_role`: admin/comercial/patrocinador)
  não tem `organization_id` — é global ao usuário, não por organização.
  Modelado como Padrão 3 somente leitura (usuário só lê o próprio papel;
  nenhuma policy de escrita para `authenticated`, presumindo que a atribuição
  de `app_role` é feita por rotina administrativa/service role).

## RLS: papéis administrativos (owner/admin) restritos além do pedido literal

O Passo 3 pediu explicitamente restringir a escrita a owner/admin em:
`organizations` (update), `organization_invites` (insert/delete),
`contract_clause_templates` (write). Implementado exatamente assim, e
**estendido** pela mesma lógica ("ações administrativas") também para:
`organization_members` (insert/update/delete), `pipeline_funnels` e
`pipeline_stage_slas` (insert/update/delete), e `team_audit_log` (leitura e
inserção restritas a owner/admin, sem update/delete para ninguém via client).
Essas extensões não foram pedidas literalmente — revisar se o nível de
permissão está correto para o produto (por exemplo, se um usuário
`comercial` deveria poder criar um funil de pipeline).

## Bônus não pedido explicitamente: acesso público (Media Kit) e portal do patrocinador

Ao ler o código-fonte do frontend (não apenas o types.ts) encontrei duas
superfícies de acesso que não usam o modelo de `organization_members`:

1. **`src/pages/PublicMediaKit.tsx`** — página pública (sem login) que lê
   `sports_properties` (por `public_slug` + `is_published`), `property_media`,
   `sponsorship_tiers`, `tier_sales`, `tier_assets`, `asset_allocations`,
   `assets`, `asset_photos`, `contracts` (`sponsor_id, status`) e `sponsors`
   (`id, name, logo_path`), e faz **insert público** em `property_leads`
   (formulário "Quero ser patrocinador"). Isso só funciona se o RLS liberar
   leitura para o role `anon` nessas tabelas, com escopo limitado a
   projetos publicados. Adicionei essas policies em `0005_rls_policies.sql`
   (Seção 8) e as funções de apoio `is_property_published`,
   `is_asset_publicly_visible`, `is_tier_publicly_visible`,
   `is_sponsor_publicly_visible` em `0004_functions.sql`. **Atenção**: a
   policy `contracts_public_read` expõe `sponsor_id` e `status` de contratos
   ativos/vencendo de projetos publicados para qualquer visitante anônimo
   — isso reproduz o comportamento observado no código-fonte atual, mas é uma
   decisão de produto que vale confirmar com o time (pode ser um vazamento de
   informação comercial não intencional no app original).
2. **Portal do patrocinador** (`app_role = 'patrocinador'`, tabela
   `sponsor_portal_access`, páginas em `src/pages/portal/`) — usuários
   convidados para o portal de um patrocinador específico devem enxergar
   contratos/entregas/parcelas/propostas/documentos daquele patrocinador
   mesmo sem serem `organization_members`. Adicionei a função
   `has_sponsor_portal_access` e policies adicionais de `SELECT` (Seção 9)
   para `contracts`, `deliveries`, `delivery_attachments`, `installments`,
   `proposals`, `proposal_items`, `property_checklist_items`,
   `sponsor_documents`. Este é um mapeamento aproximado — não há como
   confirmar 100% quais telas exatas o portal usa sem revisar todo
   `src/pages/portal/` e `src/pages/field/` em detalhe (não foi feito por
   completo dentro do escopo desta tarefa). Revisar e ampliar/restringir
   conforme necessário.

## Buckets de Storage (confirmados por grep no código-fonte, não pura suposição)

Nenhuma migration de Storage foi criada (não fazia parte do Passo 4), mas os
nomes de bucket abaixo foram **confirmados via `grep` em `src/`**
(`supabase.storage.from("...")`), não inventados:

| Bucket | Uso observado | Público? (inferido pelo uso de getPublicUrl vs. createSignedUrl) |
|---|---|---|
| `asset-photos` | `asset_photos.storage_path`, `sports_properties.public_cover_path` | Público (getPublicUrl) |
| `property-media` | `property_media.storage_path` | Público (getPublicUrl) |
| `sponsor-logos` | `sponsors.logo_path`, `sponsor_brands.logo_path` | Público (getPublicUrl) |
| `org-logos` | `organizations.logo_path` | Público (getPublicUrl) |
| `delivery-evidence` | `delivery_attachments.storage_path`, `property_checklist_items.evidence_path` | Privado (createSignedUrl) |
| `contracts` | `contracts.file_path` | Privado (createSignedUrl) |
| `brandtrack-media` | `brandtrack_media.storage_path`, `brandtrack_detections.evidence_path` | Privado (createSignedUrl) |
| `opportunity-comments` | `opportunity_comment_attachments.storage_path` | Privado (createSignedUrl) |
| `sponsor-documents` | `sponsor_documents.file_path` | Privado (createSignedUrl) |
| `proposals` | `proposals.pdf_path` | Privado (createSignedUrl, visto em `src/pages/dashboard/Proposals.tsx`) |
| `sponsor-interactions` | `sponsor_interactions.attachment_url` | Não confirmado público/privado (visto em `src/components/sponsors/SponsorTimeline.tsx`) |

**Atualização**: os 11 buckets e suas policies de RLS foram criados em
`0007_storage_buckets.sql` (gap fechado depois deste documento ter sido
escrito). Validado com upload/leitura reais contra o stack self-hosted —
ver o cabeçalho daquela migration para o raciocínio de path por bucket e um
bug real encontrado só em teste ao vivo (referência desqualificada a `name`
dentro de subquery correlacionada, resolvida silenciosamente para a coluna
`name` da tabela errada em 4 dos 11 buckets).

## View e funções de negócio não recriadas (gap conhecido)

- View `crm_unlinked_records` — não recriada (ver acima).
- Trigger/função de criação automática de `profiles` ao registrar um novo
  usuário (`auth.users` → `public.profiles`) — padrão comum em projetos
  Supabase, mas não há evidência direta no types.ts de como isso é feito
  (poderia ser um trigger `on auth.users insert` ou feito manualmente pela
  Edge Function de signup). **Não foi criado nenhum trigger aqui** — sem ele,
  `profiles` não será populada automaticamente no signup. Isso é um gap que
  precisa ser resolvido antes de ir para produção self-hosted.
- Todas as ~30 funções de negócio do bloco `Functions` do types.ts (RPCs como
  `generate_contract_installments`, `merge_sponsors`, `score_leads` [edge
  function], etc.) — não reconstruídas, fora do escopo do Passo 4.

## Tabelas/campos onde a confiança é mais baixa

- `sponsors.priority` default `'C'` — chute com 33% de confiança entre A/B/C.
- `sports_properties.status` e `assets.status` são campos de texto livre (não
  enum) — os valores possíveis usados pela UI não foram integralmente
  mapeados (não há um enum Postgres correspondente no types.ts original para
  esses dois campos, ao contrário de `contract_status`/`delivery_status`/etc.
  que são enums). Ficam como `text` sem `check constraint`, então qualquer
  string é aceita — considerar adicionar um `check` ou converter para enum
  depois de levantar os valores reais usados na UI (`src/pages/dashboard/Properties.tsx`,
  `src/pages/dashboard/Assets.tsx`).
- `ai_suggestions.priority`, `crm_tasks.priority`, `notifications.priority` —
  mesma situação (texto livre, valores prováveis "baixa"/"media"/"alta" não
  confirmados).

## Funções de negócio reconstruídas (0008-0010)

As ~30 funções de negócio listadas como gap no final deste documento (seção
anterior) foram reconstruídas em três migrations novas:
`0008_business_functions.sql`, `0009_sponsor_lifecycle_functions.sql` e
`0010_journey_automation_functions.sql`. Nenhuma tinha o corpo SQL disponível
em lugar nenhum do repositório — `types.ts` só revela nome, parâmetros e tipo
de retorno. `create_organization_with_owner` (já existia em
`0006_bootstrap_functions.sql`), `is_asset_publicly_visible` e
`is_property_published` (já existiam em `0004_functions.sql`) **não** foram
recriadas.

Legenda de confiança: **alta** (comportamento confirmado por call site real
em `src/`/`supabase/functions/` ou especificado literalmente em
`.lovable/plan/`), **média** (inferência razoável a partir do schema/UI, sem
call site direto confirmando o efeito completo), **baixa** (inferência quase
pura de nome/assinatura, sem nenhuma pista adicional).

| Função | Confiança | Evidência principal |
|---|---|---|
| `is_org_member(uuid, uuid)` (sobrecarga) | alta | Assinatura documentada em `types.ts`; lógica idêntica à versão `auth.uid()` de 0004 |
| `has_org_role(uuid, org_role[], uuid)` (sobrecarga) | alta | Idem |
| `get_user_org` | média | Ambíguo por natureza no modelo multi-org (CLAUDE.md §6); heurística "membership mais antiga" documentada |
| `has_role` | alta | Sem call site desde a BP-29: a `manage-portal-access` passou a exigir escrita no CRM (`can_access_module`), ver `docs/business/permissoes.md` |
| `has_sponsor_access` | alta (schema) | Nenhum call site; espelha `has_sponsor_portal_access` de 0004 |
| `user_sponsor_ids` | alta (schema) | Nenhum call site; schema puro |
| `log_sponsor_interaction` | alta | Insert tipado em `sponsor_interactions`, colunas confirmadas em 0003 |
| `debug_table_policies` | alta | Introspecção de `pg_policies`, baixo risco por natureza |
| `get_sponsor_invite_by_token` | alta | Call site: `src/pages/portal/PortalLogin.tsx` |
| `accept_sponsor_invite_by_token` | alta/média | Fluxo geral confirmado em PortalLogin.tsx; status `'aceito'` confirmado em `SponsorPortalAccess.tsx`/`PortalAccess.tsx`; atribuição do app_role `patrocinador` é suposição (documentada, inofensiva via ON CONFLICT DO NOTHING) |
| `get_organization_invite_by_token` | média | **Gap parcial**: nenhum call site - `src/pages/Auth.tsx` ignora o parâmetro `invite` da URL gerado por `manage-team-access/index.ts`. Implementada por analogia a `get_sponsor_invite_by_token` |
| `can_access_contract_file` | alta | Reaproveita a regra de `contracts_bucket_org` de 0007, estendida ao portal |
| `mark_overdue_installments` | média | Call site: `src/pages/dashboard/Finance.tsx`; decisão de não filtrar por `_owner` documentada no corpo da função |
| `get_delivery_report_data` | alta (shape) / média (regras de filtro) | Shape do JSON confirmado literalmente pelo consumidor `supabase/functions/generate-delivery-report/index.ts`. Corpo atual: `0030` (regra de evidências decidida com o usuário, ver o fim deste documento) |
| `can_access_module` | alta | Matriz copiada literalmente de `src/hooks/useOrganization.tsx` (`can`); parâmetro `_write` aceito mas ignorado (documentado) |
| `archive_sponsor` | alta | Especificada literalmente no plano CRM Fase 1 item 6 |
| `unarchive_sponsor` | média-alta | Lifecycle default (`'prospect'`) quando `_lifecycle` omitido é suposição |
| `merge_sponsors` | média | Lista de tabelas com `sponsor_id` obtida via grep real (26 tabelas + `assets.exclusive_sponsor_id`); tratamento de conflito de UNIQUE em tabelas 1:1 (delete do lado perdedor) é a única exceção documentada a "nunca exclusão física" |
| `get_portal_sponsor_overview` | média | Shape do JSON inferido (sem consumidor que revele formato exato); campos alinhados às policies `_sponsor_portal_read` de 0005 |
| `crm_unlinked_records` (view) | média-alta | Colunas de saída confirmadas em `types.ts`; conteúdo (deliveries/installments sem sponsor_id) especificado no plano |
| `copy_opportunity_tier_to_proposal` | alta | Call site + especificação literal do plano |
| `copy_proposal_items_to_contract` | alta | Call site + especificação literal do plano |
| `generate_contract_deliveries` | alta | Especificação literal do plano (due_date proporcional) |
| `generate_contract_installments` | média | **Nenhum call site gera installments hoje** - algoritmo reconstruído a partir da semântica de UI confirmada em `PaymentScheduleFields.tsx`/`Contracts.tsx` |
| `trigger_contract_activated` (trigger, não pedido por nome) | média-alta (deliveries) / média (installments) | Confirmado por `src/pages/dashboard/Contracts.tsx` `markAsSigned()`, que conta `deliveries` logo após `status='ativo'` sem nenhuma chamada de RPC entre as duas operações - só um trigger de banco explica esse comportamento |
| `sync_opportunity_stage` | média | **Gap de produto confirmado**: nenhum call site; frontend muda `stage` via update direto e nunca escreve `opportunity_audit_logs`, apesar de já lê-la esperando `event_type='stage_changed'` |
| `sync_opportunity_contact_to_sponsor` | média-baixa | Nenhum call site; inferência de nome/schema (opportunity_contacts → sponsor_contacts) |
| `create_renewal_opportunity` | alta | Call site: `src/pages/dashboard/SponsorDetail.tsx` |

### Gaps que permanecem (não inventados silenciosamente)

- **Aceite de convite de equipe** (`organization_invites`): não existe
  `accept_organization_invite_by_token` na lista das 29 funções, e
  `src/pages/Auth.tsx` não lê o parâmetro `invite` da URL que
  `manage-team-access/index.ts` já gera. `get_organization_invite_by_token`
  foi reconstruída (leitura pura), mas o mecanismo de aceite em si não existe
  em lugar nenhum — precisa ser decidido/implementado como tarefa própria.
  **Resolvido na 0041** (seção "Aceite de convite de organização").
- **Bug pré-existente no frontend** (não corrigido, fora do escopo — não se
  toca em `src/`): em `OpportunityDrawer.tsx`, `convertToContract()` reusa a
  RPC `copy_opportunity_tier_to_proposal` passando o id do **contrato**
  recém-criado como `_proposal_id` quando a oportunidade tem `tier_id` mas
  não tem proposta prévia. Com a função reconstruída aqui, essa chamada
  sempre falha (o contrato não existe em `public.proposals`), erro
  silenciosamente apenas logado via `console.error`, nunca bloqueia a UI.
- `generate_contract_installments` e o disparo automático de parcelas via
  `trigger_contract_activated` são as peças de menor confiança deste pacote
  — nenhuma evidência direta de código confirma o algoritmo exato de
  distribuição de datas/valores nem que a geração deva ocorrer no mesmo
  evento das entregas. Revisar com o time de produto antes de depender disso
  em produção.

---

## Reconciliação com o schema real do Lovable (0012–0019, 2026-10-02)

O export do Lovable trouxe as 95 migrations reais do banco de origem
(`docs/archive/lovable/lovable-migrations/`). A comparação completa está em
`docs/architecture/reconciliacao-schema-2026-10-02.md` e a decisão de manter a
reconstrução, corrigindo-a com migrations novas, na **ADR-0005**. Depois de
`0012`–`0019`, tabelas, colunas (tipo e default), enums, triggers, view e
índices batem com o Lovable. As únicas diferenças restantes são deliberadas e
estão registradas no cabeçalho de cada migration.

Efeito sobre as seções anteriores deste documento:

- **Tipos de dados e defaults de enum/status**: substituídos pelos reais em
  `0013` (68 colunas). As suposições de "Tipos de dados: escolhas ambíguas" e
  "Enums usados como default" deixam de valer.
- **Funções de RLS com assinatura diferente do remoto**: as versões de 1
  argumento (`auth.uid()` interno) continuam. As sobrecargas com usuário
  explícito agora seguem a ordem real, com `_user_id` primeiro (`0012`).
- **View e funções de negócio não recriadas**: `crm_unlinked_records` usa a
  definição real (`0015`). As funções de negócio usam corpo, assinatura e
  modo de segurança reais, exceto `copy_opportunity_tier_to_proposal` e
  `copy_proposal_items_to_contract`, mantidas da reconstrução (`invoker` +
  RLS; no Lovable eram `SECURITY DEFINER` sem checagem de organização e
  restritas a `service_role`, então a chamada do frontend falhava).
- **Trigger de criação de `profiles`**: `handle_new_user` real (profile, papel
  global `comercial`, aceite de convite de organização pendente ou criação da
  organização pessoal), com a correção de `0018`.
- **"Aceite de convite de equipe" (gap acima)**: o aceite existe no Lovable,
  dentro de `handle_new_user`, para o e-mail convidado que se cadastra. Não há
  aceite para quem já tem conta (até a 0041).
- **`generate_contract_installments` / `trigger_contract_activated`**: o
  trigger da reconstrução foi removido. Valem os triggers reais
  `trg_contracts_generate_installments`/`_deliveries` com as funções reais.
- **`organization_id` nulo**: 45 triggers reais preenchem `organization_id` a
  partir do pai ou do usuário. Atenção: quando vem do usuário, usam
  `get_user_org()` (a organização ativa mais antiga), não a selecionada na UI.
  Desde a `0033`, a linha que referencia um registro pai herda a organização
  dele; `get_user_org()` ficou só para a linha sem pai (ver a seção da 0033).

Diferenças deliberadas que permanecem:

- `sports_properties.owner_id` sem `ON DELETE CASCADE` (no Lovable, excluir o
  usuário apagaria os projetos dele).
- 140 FKs e 129 índices que só existem aqui.
- Policies com o papel global `has_role(..., 'admin')` e de "dono da linha"
  sem organização não portadas (isolamento por organização).
- `sync_opportunity_stage` e `sync_opportunity_contact_to_sponsor` só para
  `service_role` (no Lovable, executáveis por `anon` sem checagem).
- `contract_clause_templates` com escrita só owner/admin (padrão 4).
- `trg_lead_to_opportunity` renomeado para `trg_zz_lead_to_opportunity`
  (`0019`), para rodar depois da validação do lead.

Bugs do Lovable reproduzidos no replay das migrations reais e corrigidos aqui:

- `0018`: cadastro sem convite abortava com membro duplicado em
  `organization_members`.
- `0019`: lead do media kit público falhava para visitante anônimo, a
  oportunidade herdava o `owner_id` enviado pelo formulário, e o vínculo
  lead → oportunidade se perdia pela ordem dos triggers.
- `0030`: `get_delivery_report_data` (portada em `0015`) lia colunas que não
  existem em `brandtrack_media` e falhava em toda chamada; aceitava também um
  `_contract_id` de qualquer organização. Detalhes abaixo.

Nomes: as 4 FKs que a `0014` recriou com o sufixo `_lovable`
(`deliveries.sponsor_id`, `installments.sponsor_id`,
`sellout_reports.property_id`, `sponsors.merged_into_sponsor_id`) voltam ao
nome padrão `<tabela>_<coluna>_fkey` na `0023` — o mesmo que tinham na origem,
onde eram declaradas inline. A definição não muda.

## Cobrança e planos (0024, ADR-0007)

Tabelas novas, não vindas do Lovable. Regras de negócio em
`docs/business/cobranca.md`.

| Tabela                  | O que é                                          | Leitura            | Escrita        |
| ----------------------- | ------------------------------------------------ | ------------------ | -------------- |
| `billing_plans`         | catálogo: preço e limites                         | pública (`anon`)   | só service role |
| `billing_settings`      | linha única: dias e plano do teste               | ninguém pela API   | só service role |
| `billing_accounts`      | 1 por organização: fim do teste, customer Stripe | owner/admin        | só servidor    |
| `billing_subscriptions` | projeção das assinaturas do Stripe               | owner/admin        | só servidor    |
| `billing_invoices`      | projeção das faturas do Stripe                   | owner/admin        | só servidor    |
| `billing_stripe_events` | idempotência do webhook                          | ninguém pela API   | só servidor    |

Padrão de RLS novo (8, "cobrança"): leitura `has_org_role(organization_id,
['owner','admin'])`, nenhuma policy de escrita e `insert/update/delete`
revogados de `authenticated` — estado de cobrança só é escrito pelas Edge
Functions (service role) e pelos gatilhos. Os demais membros enxergam o
resumo por `billing_status(_org_id)`, que exige `is_org_member`.

Valores em português em `status`/`payment_method`, como no restante do schema.
Preço em centavos; nulo em `price_cents` = "sob consulta". Nulo em
`max_properties`/`max_users` = sem teto (no central-check era `0`; aqui nulo,
para "zero" não significar "ilimitado").

Gatilhos de limite: `trg_zz_billing_limit` em `sports_properties` (só raízes),
`organization_invites` e `organization_members` (insert ou volta a `ativo`). O
prefixo `zz` garante que rodem depois de `set_org_id`. `trg_billing_account`
em `organizations` cria a conta com o teste; `billing_ensure_account` a cria
sob demanda para organização importada sem gatilho.

Suposições registradas:

- Edição/temporada (`parent_property_id`) não conta como projeto.
- Convite pendente (`status = 'pendente'` e não expirado — o critério de
  `handle_new_user`) ocupa vaga de usuário; o aceite de um convite pendente
  nunca é bloqueado.
- `inadimplente` (past_due) mantém o acesso enquanto o Stripe tenta cobrar.

## Superadmin da plataforma (0027–0029, ADR-0008)

Tabelas novas, não vindas do Lovable. Operação em `docs/runbooks/superadmin.md`.

| Tabela                     | O que é                                           | Leitura                       | Escrita                    |
| -------------------------- | ------------------------------------------------- | ----------------------------- | -------------------------- |
| `platform_admins`          | quem é superadmin (revogar = `revoked_at`)        | o próprio vínculo             | só `platform_admin_grant/revoke` (operadas à mão) e service role |
| `platform_admin_audit_log` | ações administrativas: quem, quando, org, antes/depois, comentário | só superadmin | só funções `admin_*`, concessão e `admin-plans`; imutável pela API |

Padrão de RLS novo (9, "plataforma"): policies `*_platform_admin_read` com
`is_platform_admin()` em `billing_accounts`, `billing_subscriptions`,
`billing_invoices` e `billing_access_grants` (0028). Nenhuma tabela de domínio
ganhou leitura do superadmin; `organizations` também não — cadastro, contato
do owner e contagens de uso vêm só pelas funções `admin_clientes()` e
`admin_cliente_detalhe()`, que chamam `platform_admin_require()` primeiro.

`billing_access_grants.kind` ganhou `superadmin` (0029): exige comentário e
`granted_by`. Continua sem policy de escrita; o superadmin grava por
`admin_liberar_acesso()`.

Suposições registradas:

- `platform_admin_audit_log.organization_id` referencia a organização afetada
  com `on delete set null` (o registro sobrevive à organização). Não é dado da
  organização: fica fora da policy restritiva `billing_access_restrictive` e
  na lista de exceções do teste `(m)`.
- O log não tem `updated_at`: é imutável, como `billing_stripe_events`.
- "Virou cliente" (faturamento, `billing_subscription_was_customer`): status
  diferente de `incompleta` e, se `cancelada`, com ao menos uma fatura `paga`
  ligada à assinatura. Fatura espelhada antes da assinatura fica com
  `subscription_id` nulo até o próximo espelhamento; nesse intervalo uma
  assinatura cancelada pode não contar como cliente.
- MRR usa o preço **atual** do catálogo, não o preço real de cada assinatura
  no Stripe (que fica no preço antigo depois de um reajuste).

### Logs de falha só para o superadmin (0045, BP-3)

`backend_error_logs` e `error_reports` passaram do padrão 3 com leitura de
owner/admin (0017: `*_own_read` e `*_admin_read`) para o padrão 9:
`*_platform_admin_read` com `is_platform_admin()`, sem escrita para `anon` e
`authenticated` (insert/update/delete revogados). São telemetria da plataforma
e continuam fora da policy restritiva de cobrança e do teste `(m)`.

Suposição: os registros podem trazer, em `error_details`, valores da linha que
falhou (ex.: chave duplicada). O superadmin passa a vê-los; é o custo de
diagnosticar a falha, e não é leitura das tabelas de domínio. As funções que
gravam (`log-db-error`, `report-error`) cortam o texto livre e só guardam a
`organization_id` enviada quando o usuário é membro ativo dela
(`_shared/logs_de_falha.ts`); senão gravam nula e marcam
`metadata.organizacao_descartada`.

## Relatório de entrega: quais evidências entram (0030, 2026-10-17)

`get_delivery_report_data` alimenta o PDF de `generate-delivery-report`. A
regra de evidências foi **decidida com o usuário** em 2026-10-17; o resto
segue o Lovable.

- **Fonte**: `brandtrack_detections` (marca, confiança e revisão ficam ali),
  com `brandtrack_media`/`brandtrack_events` só para tipo de mídia, URL e nome
  do evento. A versão do Lovable lia `brandtrack_media.brand`,
  `detection_confidence` etc., que nunca existiram.
- **Quais detecções**: mesma organização da oportunidade; marca (corrigida,
  senão a detectada) igual à da oportunidade, sem diferenciar maiúsculas e
  ignorando espaços nas pontas, **ou** marca BrandTrack (`brand_id`) vinculada
  ao mesmo patrocinador da oportunidade; confiança `>= 0.6`; **fora as
  rejeitadas** na revisão (`review_status = 'rejeitada'`), como fazem as telas
  do BrandTrack. Pendentes, aprovadas e corrigidas entram.
- **Alternativas descartadas pelo usuário**: só detecções revisadas
  (aprovada/corrigida) e restringir ao período do contrato.
- **Escala da confiança**: 0–1, como grava `brandtrack-detect-image` (a
  reconstrução em `0008` dividia por 100, o que estava errado).
- **`detected_at`** = `brandtrack_detections.created_at` (não há coluna
  própria). **`media_url`** = `external_url`, senão `storage_path` da mídia.
- **Sem limite de linhas**: um vídeo longo pode gerar muitas detecções e
  páginas no PDF. Não houve pedido de limite.
- **Contrato**: `_contract_id` precisa ser da própria oportunidade; se não
  for, a função devolve `null` e a Edge Function responde 404. Sem contrato
  informado, vale o mais recente da oportunidade, como no Lovable.

## IA por organização (0031, plano `docs/architecture/plano-ia-por-cliente.md`)

Tabelas novas, não vindas do Lovable. Backlog IA-01.

| Tabela             | O que é                                                        | Leitura                        | Escrita          |
| ------------------ | -------------------------------------------------------------- | ------------------------------ | ---------------- |
| `ai_credentials`   | chave de API cifrada; `organization_id` nulo = chave padrão     | ninguém pela API               | só service role  |
| `ai_org_settings`  | por organização: IA habilitada, orçamento, % de alerta, corte  | owner/admin                    | só service role  |
| `ai_usage_events`  | uma linha por chamada: tokens, custo estimado, resultado       | owner/admin                    | só service role; imutável pela API |
| `ai_model_prices`  | preço por 1M de tokens, por modelo e vigência                   | ninguém pela API               | só service role  |

`billing_plans` ganhou `ai_enabled` (padrão `true`) e
`ai_monthly_budget_cents` (padrão nulo = sem teto): o padrão de IA do plano
para organizações sem `ai_org_settings`. Monetização fica para depois.

Segue o padrão 8 (cobrança): leitura `has_org_role(organization_id,
['owner','admin'])`, nenhuma policy de escrita, `insert/update/delete`
revogados de `authenticated`. O superadmin lê pelas funções `admin_ia_*`
(IA-02), nunca por policy.

Suposições registradas:

- **A chave nunca chega ao banco em claro.** A Edge Function cifra com
  AES-GCM e a chave mestra do ambiente (`AI_KEYS_MASTER_KEY`); o banco guarda
  cifra, IV, versão da chave mestra e os últimos caracteres (`key_hint`).
- `ai_credentials` fica **fora** da policy restritiva de cobrança e na lista
  de exceções do teste `(m)`: é dado da plataforma e `authenticated` não tem
  nenhum privilégio nela. `ai_org_settings` e `ai_usage_events` têm a policy.
- **Custo em reais.** O orçamento é em R$ (decisão Q5), então os preços em
  `ai_model_prices` são cadastrados em reais, convertidos por quem opera. Os
  fornecedores cobram em dólar: o custo é estimativa e o câmbio da conversão
  fica a cargo de quem cadastra o preço.
- **Sem preço inicial.** Os preços disponíveis no planejamento vinham de
  agregadores, não das páginas oficiais. Modelo sem preço grava
  `estimated_cost_brl` nulo; os tokens ficam e o custo pode ser recalculado.
- `ai_usage_events` sem `updated_at`, como `platform_admin_audit_log`:
  imutável. `user_id` sem FK (como `platform_admin_audit_log.admin_user_id`),
  nulo para rotina sem usuário.
- Organização apagada leva credenciais, configuração e uso junto
  (`on delete cascade`): não há fluxo de exclusão de organização no produto,
  e o histórico de uso só tem sentido com ela.
- `last_error` guarda só a categoria neutra (`chave_invalida`, `sem_saldo`...),
  nunca a mensagem crua do fornecedor, que pode ecoar a chave.

### Leitura e guardas (0032, backlog IA-02)

| Função                        | Quem executa              | O que devolve |
| ----------------------------- | ------------------------- | ------------- |
| `ia_parametros(org)`          | service role (interna)    | parâmetros efetivos e gasto do mês |
| `ia_consumo_detalhado(org)`   | service role (interna)    | mês por funcionalidade, 30 dias por dia |
| `ia_situacao(org, user)`      | service role              | bloqueio, orçamento, contagens do limite de taxa |
| `ia_consumo_organizacao(org)` | owner/admin da organização | resumo do mês, sem fornecedor nem chave |
| `admin_ia_padrao()`, `admin_ia_clientes()`, `admin_ia_cliente_detalhe(org)`, `admin_ia_consumo(meses)`, `admin_ia_precos()` | superadmin (`platform_admin_require()`) | metadados, consumo e preços — nunca `key_ciphertext`/`key_iv` |

Suposições registradas:

- **Parâmetro efetivo**: a linha de `ai_org_settings`, quando existe,
  prevalece campo a campo; sem ela, vale o plano com acesso
  (`billing_access_plan`). Organização sem plano (cobrança bloqueada) aparece
  com IA habilitada e é barrada por `cobranca_bloqueada`, não por
  `ia_desabilitada` — o motivo certo para a mensagem ao usuário.
- **Ordem do bloqueio** em `ia_situacao`: `ia_desabilitada` →
  `cobranca_bloqueada` → `orcamento_esgotado`.
- **Mês** = `date_trunc('month', now())` do servidor, como o faturamento da
  0028. Gasto do mês inclui eventos `via_padrao` (decisão Q4: custo do
  cliente); evento sem preço conta zero.
- **Requisições** e limite de taxa contam só eventos que chegaram ao
  fornecedor (`status <> 'bloqueado'`).
- `ia_situacao` recusa usuário que não é membro ativo da organização, mesmo a
  Edge Function já tendo validado (defesa em profundidade). `_user_id` nulo =
  rotina sem usuário.
- `ia_consumo_organizacao` segue a policy restritiva da 0026: organização sem
  acesso não lê o próprio uso.
- Auditoria da IA em `platform_admin_audit_log` com `target_type`
  `ai_credential` e `ai_org_settings` (gravada a partir da IA-23).

## Organização herdada do registro pai (0033, 2026-10-23)

Bug de isolamento (ADR-0002), reproduzido num stack local: dono das
organizações A e B cria um contrato ativo na B; `generate_contract_installments`
inseria as parcelas sem `organization_id`, e o gatilho `set_org_id`
(`tg_set_organization_id`) preenchia com `get_user_org(owner_id)` = A. Membros
só da A liam, pela RLS, valor, vencimento e `contract_id` das parcelas da B. O
mesmo valia para toda linha inserida sem `organization_id` numa tabela com
`tg_set_organization_id` ou `tg_set_org_from_membership_default`.

O que a 0033 muda:

- `generate_contract_installments` grava o `organization_id` do contrato
  (`generate_contract_deliveries` já gravava).
- `tg_set_organization_id` e `tg_set_org_from_membership_default`, quando
  `organization_id` vem nulo, herdam a organização do pai via
  `organizacao_do_registro_pai(tabela, linha)` (só service role executa):

  | Tabela | Pai (na ordem) |
  | --- | --- |
  | `installments`, `contract_churn_risk` | contrato |
  | `deliveries` | contrato → oportunidade → patrocinador → projeto |
  | `contracts` | oportunidade → patrocinador → projeto |
  | `proposals` | patrocinador → projeto |
  | `proposal_versions` | proposta |
  | `delivery_attachments` | entrega |
  | `sponsorship_tiers`, `brandtrack_events` | projeto |
  | `brandtrack_media`, `brandtrack_event_brands` | evento do BrandTrack |
  | `brandtrack_detections` | mídia do BrandTrack |
  | `brandtrack_brands`, `sponsor_executive_summaries` | patrocinador |
  | `lead_scores` | alvo (`target_type` sponsor/opportunity) → projeto |
  | `sellout_reports` | projeto → `property_events` |

Decisões e suposições:

- **`organization_id` enviado vale como veio.** A 0033 não passou a validar o
  valor explícito contra o do pai (só onde já havia `validate_parent_org`:
  `delivery_attachments`, `contract_assets`, `contract_clauses`,
  `proposal_items`, `tier_assets`). Validar em todas as filhas é um passo
  seguinte possível.
- **Pai sem organização → filha nula** (invisível, como o pai), não cai no
  `get_user_org`.
- **`get_user_org` continua** para a linha que não referencia pai nenhum:
  `sponsors`, `sports_properties`, `assets`, um contrato/proposta sem
  oportunidade, patrocinador nem projeto; e em `opportunities`
  (`set_default_pipeline_funnel` e `validate_opportunity_org_access` resolvem
  antes) e nas preferências por usuário (`set_org_from_user_membership`). Para
  essas, a correção é o portal enviar a organização ativa. Conhecidos sem
  envio: `ProposalWizardDialog` (proposta; agora herda do patrocinador ou da
  projeto), `BrandTrackUploads` (evento herda do projeto).
- `delivery_attachments` sem `organization_id` (`FieldDeliveryDetail`) era
  **recusado** para entrega fora da primeira organização do usuário ("Registro
  pai pertence a outra organização"): não vazava, mas o anexo não subia. Agora
  herda da entrega.

Correção dos dados (UPDATE, nada apagado; a migration imprime a contagem por
tabela): `installments`, `contract_churn_risk`, `proposal_versions`,
`sponsor_executive_summaries`, `lead_scores`, `brandtrack_events`,
`brandtrack_media`, `brandtrack_event_brands` e `brandtrack_detections` passam
para a organização do pai quando diferente (inclusive nula). `updated_at` muda
nas tabelas com gatilho de `updated_at`. O acesso aos arquivos do bucket
`brandtrack-media` segue a linha de `brandtrack_media`, então acompanha a
correção.

**Não corrigidos pela migration** (só contados, em NOTICE):

- `deliveries` e `delivery_attachments`. Os arquivos de evidência ficam em
  `delivery-evidence/{org_id}/...` e a policy do bucket decide pelo prefixo:
  mover a linha sem mover o arquivo tiraria o acesso de quem deve ver e o
  deixaria com quem não deve. A versão do Lovable de
  `generate_contract_deliveries` anterior a 2026-08-07 não gravava
  `organization_id` nem `contract_id`, então entregas importadas podem estar
  na organização errada. Para conferir num ambiente:

  ```sql
  select d.id, d.organization_id,
         coalesce(c.organization_id, o.organization_id) as organizacao_do_pai,
         (select count(*) from public.delivery_attachments a where a.delivery_id = d.id) as anexos
    from public.deliveries d
    left join public.contracts c on c.id = d.contract_id
    left join public.opportunities o on o.id = d.opportunity_id
   where coalesce(c.organization_id, o.organization_id) is not null
     and d.organization_id is distinct from coalesce(c.organization_id, o.organization_id);
  ```

  Havendo linhas, a correção é manual e por entrega: mover os objetos do
  Storage para o prefixo da organização certa (API do Storage, não SQL),
  atualizar `delivery_attachments.storage_path`/`organization_id`,
  `delivery_approval_log.organization_id` e por fim `deliveries.organization_id`.
- `brandtrack_brands` criadas pela `brandtrack-detect-image` com a
  organização de uma mídia errada ficam onde estão (marca sem patrocinador não
  tem pai); uma detecção corrigida pode apontar para marca de outra
  organização.
- Contratos e propostas em organização diferente da do patrocinador (raiz, não
  filha): não movidos.

## Marca da organização (0034)

Cada organização pode ter uma linha em `organization_brand_kits` (primária e
secundária, `#RRGGBB`) e até seis arquivos em `organization_brand_assets`
(`horizontal`, `vertical`, `icone`, `sem_fundo`, `clara`, `escura`). Sem o kit,
relatório, proposta, contrato, entrega e BrandTrack usam `#6206C8` e `#2962FF`.
Sem a peça pedida, o gerador usa a próxima da ordem e, por último,
`organizations.logo_path`. Owner e admin gravam; qualquer membro lê. As cores
valem só para esses documentos e para o relatório em landing page: a interface
do portal mantém a identidade da BrandPlay e não lê o kit para se colorir
(regra em `docs/business/relatorios.md`). Sobre a primária, o texto fica
branco ou grafite conforme o contraste com branco passe de 4,5. E-mails da
plataforma continuam na cor da BrandPlay. As duas tabelas entram no bloqueio
de cobrança (`billing_access_restrictive`, 0038), como as demais tabelas da
organização.

## Desconto e sessão de suporte (0035)

O superadmin concede desconto percentual (1 a 100, por 1 a 12 meses) e abre
uma sessão para ver uma organização como admin. 100% no prazo é a isenção.
Estender teste e liberar acesso provisório continuam sendo outra coisa: eles
destrancam o painel, não zeram a fatura do Stripe.

| Tabela | O que é | Leitura | Escrita |
| --- | --- | --- | --- |
| `billing_discounts` | percentual, prazo, cupom Stripe, revogação | owner/admin da organização e superadmin | só a Edge Function `admin-discounts` (service role) |
| `platform_support_sessions` | sessão do operador, prazo máximo de 8 horas | o próprio superadmin | só `admin_abrir_sessao_suporte` / `admin_encerrar_sessao_suporte` |

Suposições:

- Um desconto vigente por organização. Vigente = `revoked_at` nulo, status
  diferente de `falhou` e ainda dentro de `duration_months` meses de
  calendário a partir de `created_at`. Aplicar outro exige revogar o atual.
  A revogação tira o cupom da assinatura; fatura já emitida não muda.
- Com assinatura vigente o cupom entra nela (`stripe_status = aplicado`).
  Sem assinatura, fica `aguardando_checkout` e o próximo checkout de
  `manage-billing` manda `discounts: [{ coupon }]`. Sem `STRIPE_SECRET_KEY`
  a linha fica `pendente` e a resposta avisa que o Stripe não foi atualizado.
- Desde 0039, 100% vigente também é fonte de acesso (`billing_isencao_ate`,
  `source = exemption`), com os limites do plano de teste, mesmo depois que
  o teste acaba. O aviso de dias restantes some. Assinatura com acesso
  prevalece. Desconto abaixo de 100%, revogado, `falhou` ou fora do prazo
  não destranca. O fim é `created_at` mais N meses de calendário em UTC.
- A sessão altera as funções de um argumento `is_org_member(uuid)` e
  `has_org_role(uuid, text[])`. O papel emprestado é `admin`: policy que
  exige só `owner` continua recusando. `is_org_member(user_id, org_id)` não
  muda — a sessão não é membership. Desde 0037, `can_access_module` também
  aceita a sessão, e só quando `_user_id` é o `auth.uid()` dela: o acesso é
  o da linha `admin` em `organization_role_grants`. `none` nesse módulo
  esconde o dado da sessão também.
- O bloqueio de cobrança (`billing_blocked_orgs`) olha `organization_members`.
  O operador em sessão não é membro, então vê o dado mesmo com a organização
  sem acesso. A tela não manda essa sessão para a página de plano.
- `manage-billing` e `manage-team-access` continuam exigindo um membro real.
  A sessão não inicia cobrança nem convite em nome do cliente.
- As duas tabelas ficam fora da policy restritiva `billing_access_restrictive`
  (exceção do teste `(m)`): desconto é dado de cobrança, sessão é dado da
  plataforma.

## Permissões por organização (0036)

`organization_role_grants` guarda, por papel, o acesso (`none`, `read`,
`write`) em `crm`, `operacional`, `financeiro` e `team`. `can_access_module`
passa a ler essa tabela. Organização nova recebe as linhas no insert; as que
já existiam foram preenchidas na mesma migration.

O padrão é o comportamento do banco em 0012, com `team` em `none` para
comercial, operacional e financeiro. A matriz desenhada na tela dizia que
operacional não via o CRM; o banco deixava ler, e o teste `(d)` de
`seguranca.sql` depende disso. O padrão segue o banco.

Suposições:

- O proprietário permanece com `write` nos quatro módulos. A linha não é
  atualizável pela API e o gatilho recusa qualquer outro valor.
- Administrador edita comercial, operacional, financeiro e os outros módulos
  do administrador. O módulo `team` do administrador só o proprietário muda,
  para a conta não ficar sem quem gerencia a equipe.
- Leitura de patrocinadores, oportunidades, propostas, entregas e parcelas
  passa a usar `can_access_module(..., false)`. Com o padrão, todo papel
  continua lendo o que já lia. `none` esconde a lista. As tabelas filhas que
  ainda usam só `is_org_member` na leitura continuam visíveis a qualquer
  membro; a escrita delas já passava por `can_access_module`.
- A alteração grava `permission_changed` em `team_audit_log`, com o módulo e
  o acesso anterior e o novo em `metadata`.

## Relatório em landing page (0040, ADR-0011)

Tabelas novas: `property_posts` (posts, vídeos e matérias por link),
`property_indicators` (números de fora da plataforma, com fonte) e `reports`
(a página). `property_media` ganha `event_id`, `sponsor_id`, `tags` e
`contains_minors`. Regras de negócio em `docs/business/relatorios.md`.

- **Organização vem do projeto.** O gatilho `tg_relatorio_vinculos`
  sobrescreve `organization_id` das três tabelas novas com o do projeto e
  recusa (`23503`) patrocinador, momento ou contrato de outra organização ou
  projeto. Em `property_media` ele só valida, e só quando há momento ou
  patrocinador: linha antiga continua como era.
- **`external_id`** só aceita `[A-Za-z0-9_-]{1,64}`: o embed é montado a
  partir dele, e o formato impede injetar algo no endereço do iframe. URL só
  `https://`.
- **Métricas** em `bigint` nulo: nulo é "não informado", diferente de zero.
  `metrics_source` diz se o número veio da API (`api`, hoje só YouTube) ou foi
  digitado (`manual`). `metrics_checked_at` é a última **tentativa** de busca,
  e segura o cache de 1 hora mesmo quando a rede falha.
- **Indicadores** em `numeric(20,4)`, com formato de exibição (`inteiro`,
  `compacto`, `decimal`, `percentual`), prefixo e sufixo livres e curtos.
  Zero só aparece com `show_zero` (decisão D8 do plano).
- **`reports.slug`** é gerado pelo banco (`relatorio_slug`: título sem acento
  + 6 hexadecimais de `gen_random_uuid()`), único e imutável. Excluído nunca é
  reaproveitado porque a linha não é apagada. Não use `gen_random_bytes`
  qualificado: o `pgcrypto` fica em `public` ou em `extensions` conforme o
  ambiente (na imagem do Supabase, `extensions`), e `gen_random_uuid` é nativo.
- **Sem `DELETE` em `reports`** (nem grant): excluir é `status = 'excluido'`,
  definitivo. `published_*` e `deleted_*` são preenchidos pelo gatilho, não
  pelo cliente.
- **Papéis (D4)** no gatilho `tg_reports_regras`: criar e editar no modo
  "organização" é de quem escreve em `crm` ou `operacional`
  (`can_access_module`); modo público, editar relatório público e excluir são
  de owner/admin. Sem `auth.uid()` (service role, SQL Editor) só valem as
  regras de integridade.
- **Suposição**: relatório some com o projeto (`on delete cascade`). O
  endereço some junto; como o sufixo é aleatório, não há como outro relatório
  herdar o mesmo link.
- **`reports.sponsor_id` sem `on delete`**, como `deliveries` e
  `installments`: patrocinador com relatório não é apagado (é arquivado, no
  fluxo normal). Com `set null`, o relatório do patrocinador viraria em
  silêncio o do projeto inteiro. Em posts, indicadores e fotos o vínculo
  vira `null` (o conteúdo passa a ser geral). Contrato apagado deixa o
  relatório com todas as entregas do patrocinador no projeto.
- **`report_landing_data(_report_id, _publico)`** é a lista de campos da
  página. Não lê `about`, `description` nem `key_notes` do projeto (só os
  campos `public_*`), nem descrição de momento ou de entrega, notas,
  comentário de aprovação ou qualquer valor financeiro. Patrocinadores da
  página: cota vendida (`tier_sales.status` diferente de `cancelada`/
  `cancelado`) numa cota do projeto, ou contrato `ativo`, `vencendo` ou
  `encerrado` nela.

## Aceite de convite de organização (0041)

Fase 0 de `docs/architecture/plano-equipes.md`. Fecha o gap do aceite de
convite por quem já tem conta.

Antes, `manage-team-access` (ação `invite`) procurava o e-mail nos 200
primeiros usuários da plataforma. Achando, adicionava a pessoa direto como
membro ativo, sem aceite, e o `upsert` trocava o papel de quem já era membro
(inclusive o do proprietário). Não achando, criava um convite que só o
cadastro novo (`handle_new_user`) aceitava.

Agora a função só cria o convite, com a mesma resposta com ou sem conta, e
recusa (409) e-mail de membro ativo e e-mail com convite pendente na
organização. Quem já tem conta aceita ou recusa depois de entrar, na tela de
onboarding.

| Função | Quem executa | O que faz |
| --- | --- | --- |
| `convites_de_organizacao_pendentes()` | `authenticated` | Convites pendentes e válidos para o e-mail confirmado da conta logada, um por organização, sem as organizações em que ela já é membro ativo |
| `aceitar_convite_de_organizacao(_invite_id)` | `authenticated` | Vira membro ativo com o papel do convite; devolve a organização; grava `invite_accepted` |
| `recusar_convite_de_organizacao(_invite_id)` | `authenticated` | `status = 'recusado'`; grava `invite_declined` |
| `convite_da_conta(_invite_id)` | `service_role` (interna) | Valida convite pendente, não vencido e do e-mail confirmado de `auth.uid()` |
| `membro_da_organizacao_por_email(_org_id, _email)` | `service_role` | Usada por `manage-team-access` para saber se o e-mail já é membro, sem listar usuários |

Suposições:

- A autorização é o **e-mail confirmado** da conta (`email_confirmed_at`) ser
  o do convite, sem diferença de maiúsculas. O token do link continua só para
  mostrar o convite antes do login (`get_organization_invite_by_token`).
- Convite de outro e-mail, vencido, já usado ou inexistente dá o mesmo erro
  (`P0002`, "Convite inválido ou expirado"): a resposta não revela se o id
  existe.
- Membro ativo que aceita convite **mantém o papel**; o convite só é
  encerrado. Troca de papel continua em "Editar" (`update_role`).
- Membro revogado volta com o papel do convite **só se o convite for posterior
  à revogação** (`organization_members.updated_at`). Revogar depois de
  convidar vale mais que o convite.
- `recusado` é um status novo em `organization_invites.status` (a coluna não
  tem `check`).
- O limite de usuários do plano continua no gatilho `trg_zz_billing_limit`;
  como o convite já ocupa a vaga, o aceite não é bloqueado (`cobranca.md`).
- O cadastro novo pelo link continua aceitando sozinho em `handle_new_user`;
  esta migration não o altera.

Testes: `supabase/tests/convites.sql`.

## Equipes de trabalho (0042, ADR-0012)

Fase 1 de `docs/architecture/plano-equipes.md`: cadastro de equipes, membros
e projetos, **sem efeito na visibilidade**. Nenhuma policy de domínio olha as
equipes ainda; isso é a fase 2.

| Tabela | Chave | Quem escreve |
| --- | --- | --- |
| `work_teams` | `id`; `unique (organization_id, id)` para as FKs compostas; nome único (sem caixa e espaços) entre as **ativas** | owner/admin; sem `DELETE` (arquivar) |
| `work_team_members` | `(team_id, user_id)`; FK `(organization_id, user_id)` → `organization_members` | owner/admin; o líder, só membros comuns da própria equipe (D9); sem `DELETE` (revogar) |
| `work_team_properties` | `(team_id, property_id)`; FK `(organization_id, property_id)` → `sports_properties` | owner/admin |

Leitura: qualquer membro ativo da organização (padrão 4). As três têm
`billing_access_restrictive`.

Mudanças em tabelas existentes:

- `sports_properties`: `unique (organization_id, id)`, alvo da FK composta.
  Sem efeito nos dados (o `id` já é único).
- `organization_role_grants.scope` (`organizacao` | `equipe`, padrão
  `organizacao`). Owner, admin e o módulo `team` ficam sempre em
  `organizacao` (`check`). Mudança de escopo grava `scope_changed`. Nenhuma
  policy lê a coluna nesta fase, e a tela ainda não oferece o seletor.
- `organization_invites.team_ids uuid[]`: equipes que o convite leva. O
  gatilho recusa equipe de outra organização ou arquivada e tira repetição.
  Quando o convite vira `aceito` (pelo `handle_new_user` ou por
  `aceitar_convite_de_organizacao`), a pessoa entra nas equipes que continuam
  ativas.
- `team_audit_log.action` ganha `team_created`, `team_updated`,
  `team_archived`, `team_restored`, `team_member_added`,
  `team_member_updated`, `team_member_removed`, `team_property_added`,
  `team_property_updated`, `team_property_removed` e `scope_changed`. A
  metadata guarda nomes da equipe, do membro e do projeto no momento da ação.

| Função | Quem executa | O que faz |
| --- | --- | --- |
| `lidera_equipe(_team_id)` | `authenticated` (policies) | `auth.uid()` é líder vigente de equipe ativa e membro ativo da organização |
| `projetos_das_equipes(_org_id, _user_id)` | `service_role` (interna) | Projetos que a pessoa alcança pelas equipes, com subprojetos quando `include_children`; edição vence leitura. Base de `projetos_visiveis` na fase 2 |
| `acesso_do_membro(_org_id, _user_id)` | `authenticated`, só owner/admin | "Ver como" da tela de equipe |

Suposições:

- `organization_id` dos vínculos vem **da equipe**, por gatilho; o valor do
  cliente é descartado. A FK composta impede vincular projeto ou pessoa de
  outra organização.
- Só **membro ativo** da organização entra ou volta para uma equipe. Membro
  revogado da organização mantém a linha em `work_team_members`, mas
  `lidera_equipe` e `projetos_das_equipes` olham o status nas duas tabelas:
  o vínculo não vale até ele ser reativado.
- `expires_at` precisa ser futura ao gravar; vencido, o vínculo deixa de
  valer sem limpeza.
- Equipe arquivada não recebe membro nem projeto; os vínculos ficam guardados
  e voltam a valer se ela for restaurada.
- Auditoria só com `auth.uid()`: o cadastro pelo GoTrue (sem sessão) e a
  service role não geram linha. Projeto excluído leva o vínculo junto e grava
  `team_property_removed`, sem o nome; organização excluída não grava nada.
- Ciclo em `parent_property_id` não trava `projetos_das_equipes` (a CTE usa
  `union`).

Testes: `supabase/tests/equipes.sql`.

## Tipo de cliente: agência e marca (0043–0044, ADR-0013)

`organizations.client_type` (`agencia` | `marca`, padrão `agencia`). Regras
de negócio em `docs/business/tipo-de-cliente.md`; análise e decisões em
`docs/architecture/plano-visao-de-marca.md`.

- **Só duas funções mudam o tipo.** `tg_proteger_tipo_de_cliente` recusa
  qualquer `UPDATE` de `client_type` sem o sinal de transação
  `brandplay.tipo_de_cliente`, que só `corrigir_tipo_de_cliente` (owner, sem
  nenhuma assinatura registrada, audita `client_type_changed` em
  `team_audit_log`) e `admin_alterar_tipo_de_cliente` (superadmin, motivo
  obrigatório, audita `tipo_de_cliente_alterado` em
  `platform_admin_audit_log`) ligam. Correção manual por SQL precisa do mesmo
  `set_config`.
- **Módulo `vendas`** em `organization_role_grants`: o check aceita
  `crm`, `vendas`, `operacional`, `financeiro`, `team` (25 linhas por
  organização). O backfill copiou o `access` (e o `scope` da 0042, quando a
  coluna existe) do `crm` de cada papel. `semear_permissoes_da_organizacao`
  semeia `vendas` com os mesmos valores padrão do `crm`.
- **Tabelas do módulo `vendas`**: `opportunities`, `opportunity_activities`,
  `opportunity_audit_logs`, `opportunity_comments`,
  `opportunity_comment_attachments`, `opportunity_contacts`, `proposals`,
  `proposal_items`, `proposal_versions`, `sponsor_proposal_profiles`,
  `lead_scores`, `property_leads`, `pipeline_funnels`, `pipeline_stage_slas`,
  `user_stage_probabilities`. As policies que chamavam
  `can_access_module(..., 'crm', ...)` nelas passaram a `'vendas'`, e as
  demais expressões ficaram iguais. As leituras de filhas por
  `is_org_member` continuam assim para a agência. O gatilho
  `tg_validate_opportunity_org_access` e `create_renewal_opportunity`, que
  conferiam `crm` com escrita, passaram a conferir `vendas`.
- **Teto por tipo** (`modulo_disponivel(org, módulo)`, `SECURITY DEFINER`,
  só `authenticated`/`service_role`): `false` para `vendas` na marca. Ele
  entra em três lugares: em `can_access_module` (corpo da 0037), na policy
  restritiva `vendas_tipo_de_cliente` de cada tabela acima (`for all to
  authenticated`) e no gatilho `trg_zz_vendas_disponivel` (`before insert`
  em `opportunities`, `proposals`, `lead_scores`), que pega as funções
  definer (`create_renewal_opportunity`, `handle_lead_to_opportunity`). Só
  INSERT: a sincronia de estágio de uma oportunidade antiga, vinda de um
  contrato, continua sem erro.
- **Media kit**: `is_property_published` exige `modulo_disponivel(org,
  'vendas')`. `sports_properties_public_read` passou a usar a função (antes
  lia `is_published` direto). `is_published` e `public_slug` não são tocados
  na troca.
- **Cadastro**: `handle_new_user` grava `user_metadata.client_type` (outro
  valor vira `agencia`). `create_organization_with_owner` ganhou
  `_client_type` (a assinatura de 3 parâmetros foi removida para não haver
  sobrecarga ambígua).
- **Leitura administrativa**: `admin_tipos_de_cliente()` (tipo de todas as
  organizações) e `admin_tipo_de_cliente(org)` (tipo e contagens do que fica
  oculto: oportunidades abertas, propostas, projetos publicados, leads).
  Só contagens, como o resto da ADR-0008.
- **`team_audit_log_action_check`** foi recriado com as ações da 0042
  (equipes), que vem antes na ordem, mais `client_type_changed`. Uma migration
  futura que mexa nesse check precisa partir da lista da 0043.
- **Relatório de entregas por contrato** (0044):
  `get_contract_delivery_report_data(contrato)`, mesmo conteúdo da 0030
  recortado pelo contrato, com `subject` (marca e valor do contrato) no lugar
  de `opportunity`. Só `service_role`; `generate-delivery-report` confere
  antes, com o client do usuário, que ele lê o contrato.

## Perfil Suporte e equipe da plataforma (0046, BP-4)

`platform_admins` passou a ser a equipe da plataforma, com `role`
(`superadmin` | `suporte`, padrão `superadmin` para as linhas existentes).

| Tabela / função | O que é | Quem |
| --- | --- | --- |
| `platform_admins.role` | papel na equipe | escrita só por `platform_admin_grant` (superadmin, manual) e `admin_equipe_*` (suporte, pelo superadmin) |
| `platform_staff_signups` | pré-cadastro de conta da equipe (15 min) | sem policy; só service role e `admin_equipe_pre_cadastro` |
| `is_platform_admin()` | **só superadmin** (mudou de sentido) | todas as policies e funções que já a usavam |
| `is_platform_staff()`, `platform_staff_require()`, `platform_role()` | superadmin ou suporte | `admin_clientes`, `admin_cliente_detalhe`, `admin_tipo(s)_de_cliente`, sessão de suporte, `billing_discounts_platform_staff_read` |
| `admin_equipe()`, `admin_equipe_conceder_suporte(email, motivo)`, `admin_equipe_revogar_suporte(user, motivo)`, `admin_equipe_pre_cadastro(email)` | equipe pela tela | só superadmin |

Suposições:

- MRR por cliente é faturamento: `admin_clientes()` devolve `mrr_cents` nulo
  para o Suporte. As faturas da ficha são o que o Suporte precisa para dar
  baixa; a leitura direta de `billing_*` continua só do superadmin.
- Liberação provisória, extensão de teste e troca do tipo de cliente seguem
  só do superadmin: a demanda (BP-4) pediu ao Suporte listar clientes, dar
  baixa e lançar desconto.
- `admin_equipe_conceder_suporte` não rebaixa superadmin ativo (erro
  `check_violation`) e é idempotente para suporte ativo. `platform_admin_grant`
  promove suporte a superadmin (`role = 'superadmin'`).
- Revogar suporte encerra a sessão de suporte aberta dele.
- `handle_new_user` (corpo da 0043) não cria organização pessoal quando há
  pré-cadastro pendente e no prazo para o e-mail. Conceder suporte consome o
  pré-cadastro.
- Baixa manual: a projeção marca `payment_method` nulo para fatura com
  `paid_with = manual` (o meio real não passa pelo Stripe).

## Retenção dos logs de falha (0047, BP-5, ADR-0014)

`backend_error_logs` e `error_reports` guardam no máximo 3 meses. O job
`limpar-logs-de-falha` do `pg_cron` roda todo dia às 03:00 UTC e chama
`public.limpar_logs_de_falha()`, que apaga as linhas com
`created_at < now() - interval '3 months'` e devolve quantas saíram de cada
tabela. É o primeiro uso do `pg_cron` no projeto.

Suposições:

- "Logs de erros" da demanda são estas duas tabelas, as da tela
  `/admin/logs-falhas`. As trilhas de auditoria (`platform_admin_audit_log`,
  `team_audit_log`, `*_audit_logs`) não são logs de falha e ficam fora; a
  retenção delas é a do plano de auditoria (24 meses).
- "Até 3 meses" é `interval '3 months'` contado de `created_at`, com rodada
  diária: uma linha pode ficar até um dia a mais que o prazo.
- A função não é `SECURITY DEFINER` e não tem `EXECUTE` para `anon`,
  `authenticated` nem `service_role`: roda com o dono do job (quem aplicou a
  migration). Nenhuma tela ou Edge Function a chama.

## Textos: "propriedade" vira "projeto" (0048, BP-6)

O produto passou a chamar de **projeto** o cadastro de `sports_properties`.
A 0048 troca só o texto que chega ao usuário: as mensagens dos gatilhos
`handle_lead_to_opportunity`, `tg_billing_limit_properties`,
`tg_relatorio_vinculos` e `tg_reports_regras` (mesma lógica da 0019, 0024 e
0040) e a descrição e os benefícios dos planos padrão `starter` e `pro`.

Suposições:

- Nenhum nome técnico muda: tabelas, colunas, funções, o hint
  `limite_plano:propriedades` (lido pelo portal) e a chave `propriedade` do
  JSON de `report_landing_data` ficam como estão.
- O plano só é atualizado onde o texto ainda é o original da 0024. O que o
  superadmin já editou em `/admin/planos` fica como está.
- A categoria "Projeto" de `sports_properties.category` não foi renomeada
  (ver `docs/architecture/plano-equipes.md`, seção 3).
- Os `comment on` antigos que dizem "propriedade" ficam; só os da 0048 usam o
  nome novo.

## Mídia da edição (0049, BP-7.03)

Base de dados da feature BP-7 (upload de vídeos e corte inteligente). Quatro
objetos novos:

- `edition_folders` — pastas e subpastas da edição (D12), em árvore
  (`parent_folder_id`). Só no banco: mover ou renomear não toca no R2.
- `edition_media` — um arquivo (vídeo ou foto) da edição, na raiz ou numa
  pasta. Guarda o `storage_prefix` do R2
  (`<organizacao>/<projeto raiz>/<edicao>/<midia>`), montado pelo gatilho
  `tg_midia_edicao_regras` com identificadores e fixo depois de criado.
- `edition_media_objects` — cada objeto no R2 de uma mídia (variante
  `original`, `analise`, `miniatura`, `relatorio`...), com a chave montada
  pelo gatilho `tg_midia_edicao_objetos` e o tamanho real lido no R2.
- `edition_storage_usage` — view (`security_invoker`) com a soma dos objetos
  enviados por organização e projeto (D3, RF12).

RLS: pastas e mídia no padrão 7 (leitura por membro; criar e alterar com
`crm` ou `operacional` de escrita), sem DELETE. Objetos: leitura por membro,
sem policy nem grant de escrita para `authenticated` (só service role). As
três tabelas têm `billing_access_restrictive`. Sem leitura pelo portal do
patrocinador e sem `anon`.

Suposições:

- A mídia aceita tanto uma edição (`parent_property_id` preenchido) quanto
  um projeto raiz sem edições. A feature fala em edição (D1), mas nada no
  modelo exige isso, e o relatório já é por `sports_properties`. Quando é o
  próprio projeto raiz, raiz e edição se repetem no caminho.
- O "projeto" do caminho é o topo da cadeia de `parent_property_id` (há
  cadeias de mais de um nível desde a 0042). Se a edição mudar de mãe
  depois, o caminho não muda: identificadores não mudam e o objeto no R2 não
  se move.
- Pasta só arquiva vazia (sem subpasta nem mídia ativa); nada entra em pasta
  arquivada nem sai do arquivo com a pasta-mãe arquivada. A demanda não diz
  o que acontece com o conteúdo de uma pasta arquivada; assim nada fica
  escondido sem dono.
- Nome de pasta é único entre as pastas ativas do mesmo nível, sem
  diferenciar maiúsculas.
- Status do envio (`aguardando_envio` → `enviando` → `enviado` →
  `processando` → `pronto`/`erro`), `error_message` e `declared_size_bytes`
  são do servidor: com `auth.uid()` o gatilho recusa a mudança (42501) e, na
  criação, força o status inicial. O tamanho declarado é o que o navegador
  informou ao criar a mídia; só serve para a tela (RNF2).
- Quem avança o status é a `midia-r2` ao concluir cada variante, pelo que
  já está `enviado` em `edition_media_objects` e não pela ordem dos envios
  (`statusDaMidiaAposEnvio`, BP-7.09): original no R2 → `enviado`; **foto**
  com original e `relatorio` no R2 → `pronto` (foto não tem outro
  processamento). Foto em formato que o navegador não abre (HEIC no Chrome,
  RAW, TIFF) sobe só com o original e fica `enviado` até o plano B gerar a
  versão de relatório (BP-7.10). **Vídeo** com original, `analise` e
  `sinais` no R2 → `pronto` (BP-7.08: as duas são geradas no navegador; a
  `miniatura` é opcional). Vídeo processado pelo servidor, ou cujo preparo
  no navegador falhou, fica `enviado` até o plano B (BP-7.10). Status
  posterior (`processando`, `pronto`) não volta atrás.
- O `upload_id` do multipart do R2 fica legível para os membros: sozinho não
  serve para nada sem a chave do R2, que só a Edge Function tem.
- Segmentos (corte inteligente) ficam para a BP-7.12, porque dependem das
  categorias em aberto (D6). Metadados do vídeo: a duração vai no objeto
  `sinais` (JSON, versão 1, `portal/src/lib/sinaisDeVideo.ts`), com as trocas
  de cena e a energia do áudio por segundo. Colunas de metadados em
  `edition_media` ficam para quando a análise (BP-7.12) precisar filtrar por
  elas.

## Guias de tela dispensados (0050, BP-49)

`user_page_guides` guarda quais painéis "Como funciona esta tela" cada membro
já dispensou, por organização: chave `(user_id, organization_id, page)`, com
`dismissed_at`. O painel abre sozinho enquanto não há linha; "Entendi" ou o X
gravam a linha (upsert). Reabrir pelo botão da tela não apaga nada. Regras em
`docs/business/primeiros-passos.md`; ids das telas em
`portal/src/lib/guiasDeTela.ts`.

RLS no padrão 3 (escopo por usuário), como `user_dashboard_preferences`:
`user_page_guides_own` exige `user_id = auth.uid()` e `is_org_member`, para
ler e para gravar. Um owner/admin não vê nem altera o guia de outro membro, e
o membro revogado perde as próprias linhas. Entra no bloqueio de cobrança
(`billing_access_restrictive`, formato da 0026). Testes em
`supabase/tests/guias_de_tela.sql`.

Suposições:

- `user_id` tem default `auth.uid()`: o portal não manda o usuário, e a
  policy recusa qualquer outro.
- `page` só confere o formato (`^[a-z0-9]+(-[a-z0-9]+)*$`, até 40
  caracteres), não uma lista fechada: tela nova no portal não pede migration.
  Renomear um id no portal faz o guia daquela tela reaparecer.
- Sem limite por plano e sem retenção: no máximo uma linha por tela, membro
  e organização.

## Chave de IA própria pelo cliente (0051, BP-7.19, ADR-0016)

O owner/admin cadastra, testa, troca e remove a chave de IA da própria
organização pela Edge Function `ia-chave-propria`. `ai_credentials` continua
sem nenhuma policy para `authenticated`: a gravação é da função, com service
role, depois de conferir papel e cobrança com o token do usuário.

- `ai_credentials.revoked_origin`: por que a chave saiu de uso. Valores:
  - `cliente`: o owner/admin removeu;
  - `suporte`: o superadmin revogou pela `admin-ai`;
  - `troca`: outra chave entrou no lugar, por qualquer um dos dois.

  Só existe em chave revogada. As revogadas antes da 0051 ficam sem origem.
- `ai_credential_events`: auditoria das ações do cliente (`cadastrada`,
  `trocada`, `removida`), com ator, fornecedor, final da chave e, na troca, o
  final anterior.
  - Leitura: `has_org_role(owner, admin)` mais o bloqueio de cobrança (0026).
  - Escrita: nenhuma para `authenticated`.
  - As ações do superadmin seguem em `platform_admin_audit_log`.
- `ia_chave_propria(_org_id)`: a leitura do portal.
  - Owner/admin recebem fornecedor, final da chave, estado e datas.
  - Os demais membros recebem só `existe` e `fornecedor`.
  - Quem não é membro, ou está em organização bloqueada, recebe
    `insufficient_privilege`.

  O estado sai da linha mais recente (a ativa primeiro):

  | Situação da linha | Estado |
  | --- | --- |
  | ativa, `last_error = chave_invalida` | `invalida` |
  | ativa, `last_error = sem_saldo` | `sem_saldo` |
  | ativa, outro `last_error` ou nenhum | `ativa` |
  | revogada pelo suporte | `revogada_suporte` |
  | removida pelo cliente ou trocada | nenhuma chave |

Testes em `supabase/tests/chave_ia_propria.sql`.

Suposições:

- Erros passageiros do fornecedor (`limite_taxa`, `indisponivel`,
  `resposta_invalida`) não mudam o estado na tela: a chave segue "ativa".
- "Revogada pelo suporte" só aparece enquanto o cliente não cadastrar outra.
  Para os demais membros, ela some (não há chave em uso).

## Fotos da edição no relatório (0052, BP-7.16)

As fotos da mídia da edição no R2 entram no relatório em landing page ao lado
das da galeria do projeto. Os cortes de vídeo ficam para depois da revisão de
segmentos (BP-7.13).

- `edition_media` ganha a curadoria da galeria (`property_media`, 0040):
  `caption`, `event_id`, `sponsor_id`, `tags` (até 12) e `contains_minors`,
  mais `in_report`.
  - `in_report` só em foto (`edition_media_in_report_check`) e desligado por
    padrão: uma edição tem dezenas de GB, e a galeria, que põe toda foto no
    relatório, não é modelo para isso.
  - Escrita pelo padrão 7 da 0049 (crm ou operacional). Financeiro lê e não
    muda.
  - Patrocinador e momento validados pelo `tg_relatorio_vinculos`
    (`trg_edition_media_20_vinculos`, depois do `10_regras`).
- `report_landing_fotos_r2(_report_id, _publico)`: as fotos para a
  `report-view`, só `service_role`.
  - Entra a foto marcada, não arquivada, do mesmo projeto e organização do
    relatório, com a variante `relatorio` enviada.
  - Mesmas regras da galeria em `report_landing_data`: no modo público, sem
    `contains_minors` (D10); relatório de patrocinador sem foto de outro
    patrocinador.
  - Devolve a chave do objeto, nunca URL: a `report-view` assina por uma hora
    (`VALIDADE_LEITURA`) e aceita só chave de versão `relatorio` no formato do
    banco (`_shared/fotos_do_relatorio.ts`).
  - Até 200 fotos por relatório, as do patrocinador primeiro.

Testes em `supabase/tests/fotos_r2_relatorio.sql`.

Suposições:

- A foto é do relatório do **mesmo** `property_id`, como a galeria: o
  relatório do projeto raiz não traz as fotos das edições, e o de uma edição
  não traz as do projeto raiz.
- Foto do R2 nunca é a capa do projeto (`capa = false`): a capa continua da
  galeria ou de `public_cover_path`.

## Limpeza de objetos órfãos no R2 (0053, BP-7.20)

Excluir um projeto, uma edição ou uma organização apaga em cascata
`edition_media_objects`, mas o arquivo continua no R2. A 0053 guarda a chave
e agenda a remoção. Só órfãos: mídia arquivada fica guardada (D3).

- `r2_orphan_objects`: a fila. O gatilho `trg_edition_media_objects_orfao`
  (AFTER DELETE, inclusive em cascata) grava `object_key`, `upload_id`,
  `size_bytes` e a organização de origem (sem FK, que ela pode já ter saído).
  - `purge_after` = exclusão + **30 dias** (carência para restore de backup e
    erro de quem excluiu).
  - Estado: `purged_at` (apagado no R2) ou `cancelled_at` (a chave voltou a
    existir em `edition_media_objects`); `attempts` e `last_error` nas falhas,
    até 5 tentativas.
  - Dado da plataforma: RLS ligada, nenhuma policy, nada para `anon` e
    `authenticated`; `service_role` só `select` e `update` (a inclusão é do
    gatilho). Sem `billing_access_restrictive`: exceção no teste (m) de
    `cobranca.sql`.
- `r2_limpeza_config`: uma linha com o token da chamada (gerado pela
  migration, 64 caracteres hexadecimais, diferente em cada banco) e a URL
  interna `http://functions:9000/limpar-r2-orfaos`. Só `service_role` lê;
  ninguém da API escreve.
- `disparar_limpeza_r2()`: chama a Edge Function `limpar-r2-orfaos` pelo
  `pg_net`, só se houver item vencido. Fora da API (como a 0047). Job
  `limpar-r2-orfaos` do `pg_cron`, diário às 04:30 UTC.
- A Edge Function confere o token, lê até 200 itens vencidos, cancela os que
  voltaram a existir no banco, recusa chave fora do formato da 0049, aborta o
  multipart pendente e apaga o objeto. 204 e 404 contam como feito.

Testes em `supabase/tests/limpeza_r2.sql` e
`supabase/functions/_shared/limpeza_r2_test.ts`.

Suposições:

- Objeto apagado antes da 0053 (exclusões já feitas) não está na fila: a
  limpeza não varre o bucket. Órfão antigo se apaga pelo painel da Cloudflare.
- Restaurar um backup com mais de 30 dias traz de volta linhas cujo arquivo já
  saiu do R2: a mídia aparece e não abre. Aceito na decisão da carência.

## Segmentos do corte inteligente (0054, BP-7.12, D6)

Modelo dos trechos que a análise sugere em cada vídeo da edição e que a
organização revisa (BP-7.13). Feito antes do spike de corte (BP-7.11): a
classificação pela IA e a tela vêm depois.

- `edition_segments`: um trecho de um vídeo (`edition_media.kind = 'video'`).
  - `start_ms`/`end_ms` (fim depois do início), `categories` (uma ou mais da
    lista base fixa da D6, validada por `check`), `status` (`sugerido`,
    `aprovado`, `descartado`), `score` e `technical_quality` (0–100),
    `brands` (até 20 nomes), `reason` (até 500), `origin` (`ia`/`manual`),
    `contains_minors` (manual), `reviewed_by`/`reviewed_at`.
  - Organização e projeto vêm do vídeo, por gatilho; FK composta com
    `sports_properties (organization_id, id)`.
  - Criado só pelo servidor (sem `auth.uid()`); a tela não cria trecho. O
    cliente altera tempos, categorias, situação e menores; nota, marcas,
    motivo, qualidade e origem são da análise e o gatilho recusa a troca.
  - "Descartável" não se combina com outra categoria: o gatilho tira o
    `descartavel` da lista quando há outra (D6). Categorias repetidas viram
    uma; marcas são aparadas e unificadas sem diferença de maiúsculas.
  - Descartar não apaga (D3). Sem DELETE.
- `organization_tags`: etiquetas livres da organização. Nome aparado, de 1 a
  40 caracteres, único entre as ativas da organização (sem diferença de
  maiúsculas). Arquiva por `archived_at` (data do banco), sem DELETE.
- `edition_segment_tags`: etiquetas de cada trecho. A organização vem do
  trecho; a FK composta `(organization_id, tag_id)` exige etiqueta da mesma
  organização; etiqueta arquivada é recusada. Tirar a etiqueta apaga só a
  ligação.
- RLS no padrão 7 (`crm` ou `operacional`), leitura por membro, com
  `billing_access_restrictive` nas três. Sem acesso pelo portal do
  patrocinador (D11).

Testes em `supabase/tests/segmentos.sql`.

Suposições (a revisar depois do spike da BP-7.11):

- Tempos em milissegundos, relativos ao vídeo original.
- Marcas vistas como texto, do jeito que a IA as nomeia, e não como
  `sponsor_id`. Ligar ao cadastro de patrocinadores fica para o BrandTrack
  (BP-7.15).
- Qualidade técnica como um número de 0 a 100, não como foco e luz
  separados.
- Revisão não cria trecho manual. Se a BP-7.13 precisar, uma migration abre
  o INSERT com `origin = 'manual'` e os campos da IA vazios.

## Armazenamento no /admin (0055, BP-54.02, ADR-0017)

Funções que dão à equipe da plataforma (superadmin e suporte, decisão D7 de
`docs/architecture/plano-armazenamento-admin.md`) a visão do armazenamento de
cada cliente no R2. Base das telas BP-54.03–05. Regras em
`docs/business/armazenamento.md`.

- `admin_armazenamento_clientes(_filtros jsonb)`: uma linha por organização,
  com nome, tipo de cliente, plano, status da assinatura, `total_bytes`,
  `video_bytes`, `foto_bytes`, `arquivos`, `objetos`,
  `projetos_com_arquivos`, `ultimo_envio_em`, `arquivos_com_erro` e
  `envios_parados` (objeto `enviando` há mais de 24 horas). Filtros:
  `busca`, `plano`, `status_cobranca` (`sem_assinatura` para nenhuma),
  `tipo_cliente`, `min_bytes`, `max_bytes`, `com_erro`, `sem_envio_dias`.
- `admin_armazenamento_cliente(_org_id)` (`jsonb`, nulo se a organização não
  existe): totais, tamanho médio e mediano, maior arquivo, por tipo, formato e
  variante, árvore projeto → edição, pendências, arquivados, divergência entre
  o declarado e o original lido no R2, histograma (`ate_10mb`, `10mb_100mb`,
  `100mb_1gb`, `1gb_10gb`, `acima_10gb`) e envios dos últimos 12 meses.
- `admin_armazenamento_arquivos(_org_id, _filtros, _ordem, _pagina,
  _por_pagina)` (`jsonb` com `total` e `itens`): uma mídia por item, paginada
  no servidor (1 a 200 por página). Ordem `mais_pesados` (padrão),
  `mais_leves` ou `recentes`. Filtros: `projeto_id`, `edicao_id`, `pasta_id`,
  `tipo`, `formato`, `status`, `variante`, `enviado_de`, `enviado_ate`,
  `min_bytes`, `max_bytes`, `arquivados`, `no_relatorio`.
- Todas começam por `platform_staff_require()`; `revoke all` de `public`,
  `anon` e `authenticated` e `execute` só para `authenticated`. Filtro com
  chave desconhecida ou valor fora do domínio dá erro `22023`; valor nulo ou
  texto vazio vale como ausente.
- Auxiliares sem `execute` para nenhum papel do cliente:
  `armazenamento_checar_filtros`, `armazenamento_numeracao` e
  `armazenamento_arquivos_base`.
- Índices `edition_media_objects (organization_id, status)` e
  `edition_media (organization_id, created_at desc)`. Os índices só por
  `organization_id` da 0049 ficaram: tirá-los é operação destrutiva e fica
  para depois de conferir o plano de execução com o volume do teste de carga.

Testes em `supabase/tests/armazenamento_admin.sql`.

Suposições:

- Só métricas e ids (D7, ADR-0008): nenhum nome de projeto, edição, pasta ou
  arquivo, legenda, etiqueta, mensagem de erro, caminho, chave do objeto nem
  URL. O nome da organização sai, como em `admin_clientes`. Nomes só com
  sessão de suporte, pela `admin_armazenamento_nomes` (0063, BP-54.17).
- Tamanho é a soma de `size_bytes` dos objetos `enviado` (D5), original e
  versões. Arquivados contam no total, porque ocupam o R2, e aparecem também à
  parte. A lista traz também mídia sem objeto enviado (0 bytes), para o
  filtro de status achar envio parado ou com erro.
- Número do projeto = ordem de criação entre os projetos raiz da organização;
  número da edição = ordem de criação entre os descendentes do projeto. Vem da
  árvore atual de `parent_property_id`, calculado a cada chamada: excluir um
  projeto mais antigo renumera os seguintes. `projetos_com_arquivos` conta o
  projeto raiz gravado no caminho da mídia na criação (0049).
- Data de envio do arquivo = o primeiro objeto concluído; filtros por data e
  envios por mês no fuso de Brasília.
- "Com erro" = mídia com status `erro` ou com objeto em `erro`, ou envio
  parado.

## Arquivos no R2 fora da mídia da edição (0056, BP-54.10, ADR-0017)

Base para tirar do Supabase Storage os buckets de contrato, proposta,
patrocinador, oportunidade, entrega, checklist, BrandTrack e marca. A 0056 só
cria o registro e a Edge Function `arquivos-r2`; cada tela troca de bucket
nas BP-54.11 a 54.14, e as colunas de caminho das tabelas donas continuam
como estão até lá.

- `stored_files`: um arquivo no R2 (um objeto, sem variantes). `area` +
  `resource_id` apontam a linha dona; sem FK, porque a dona varia:

  | `area` | Tabela dona | Bucket de hoje |
  |---|---|---|
  | `contratos` | `contracts` | `contracts` |
  | `propostas` | `proposals` | `proposals` |
  | `patrocinadores` | `sponsors` | `sponsor-documents`, `sponsor-interactions`, logo do patrocinador |
  | `oportunidades` | `opportunities` | `opportunity-comments` |
  | `entregas` | `deliveries` | `delivery-evidence` (anexos da entrega) |
  | `checklist` | `property_checklist_items` | `delivery-evidence` (evidência do item) |
  | `brandtrack` | `brandtrack_events` | `brandtrack-media` |
  | `marca` | `organizations` | `org-logos` |

  - Caminho no R2 montado pelo gatilho `tg_arquivos_vinculos`:
    `<org>/<area>/<resource_id>/<id>`; na marca, `<org>/marca/<id>`. A
    organização também vem da dona; dono, área e caminho não mudam.
  - Status `enviando` → `enviado` (com `size_bytes` lido no R2 e
    `completed_at`) ou `erro`. `declared_size_bytes` é só para a tela.
  - Só o servidor grava (nenhuma policy nem grant de escrita para
    `authenticated`). Leitura: `stored_files_dono_read` = membro ativo E
    `arquivo_dono_visivel(area, resource_id)`. Mais `billing_access_restrictive`.
- `arquivo_dono_visivel(area, id)` (SECURITY INVOKER, estável): a linha dona
  existe para a RLS de quem chama.
- `arquivo_pode_escrever(area, id)` (SECURITY INVOKER, volátil, só
  `authenticated`): `SELECT ... FOR UPDATE` na linha dona. O Postgres aplica
  a USING das policies de UPDATE nesse SELECT, então a regra de escrita é a
  da tabela dona (módulo, papel, cobrança), sem cópia aqui.
- Gatilhos de exclusão (`trg_<dona>_zz_arquivos`, AFTER DELETE) apagam os
  arquivos da linha dona; a organização apagada leva tudo pela FK. Apagar a
  linha de `stored_files` põe a chave em `r2_orphan_objects` (mesmo gatilho da
  0053), e a `limpar-r2-orfaos` passou a aceitar o formato de chave da 0056 e a
  cancelar se a chave voltar a existir em `stored_files`.

Limites por área ficam na Edge Function (`REGRAS_DA_AREA` em
`supabase/functions/_shared/arquivos_r2.ts`), conferidos pelo tamanho real
depois do envio. Testes em `supabase/tests/arquivos_r2.sql`,
`supabase/functions/_shared/arquivos_r2_test.ts` e o roteiro
`supabase/tools/testar-arquivos-r2.mjs`.

Suposições:

- O portal do patrocinador não lê `stored_files`, mesmo vendo o contrato:
  hoje ele não lê os buckets privados. Abrir isso é decisão de produto.
- Enviar ou apagar arquivo pede alterar a linha dona, não excluí-la (excluir
  um anexo é editar o contrato).
- Logos de marca do BrandTrack (`brandtrack_brands`, bucket `sponsor-logos`)
  não têm área: ficam para a BP-54.13/54.14 decidir.

## Referências a arquivos no R2 (0059, BP-54.11)

As telas de contrato, documento e interação do patrocinador, anexo de
comentário da oportunidade, anexo da entrega e evidência do checklist enviam
para o R2 pela `arquivos-r2`. Arquivo novo não vai mais para o Storage; o
antigo continua lido de lá até a migração (BP-54.15).

- A coluna de caminho que já existia guarda `r2:<stored_files.id>` (sem
  coluna nova; parte delas é NOT NULL, e a tela lê os dois formatos por
  `portal/src/lib/arquivosR2.ts`):

  | Tabela | Coluna | Área | Dono (`resource_id`) |
  |---|---|---|---|
  | `contracts` | `file_path` | `contratos` | `id` |
  | `sponsor_documents` | `file_path` | `patrocinadores` | `sponsor_id` |
  | `sponsor_interactions` | `attachment_url` | `patrocinadores` | `sponsor_id` |
  | `opportunity_comment_attachments` | `storage_path` | `oportunidades` | `opportunity_id` |
  | `delivery_attachments` | `storage_path` | `entregas` | `delivery_id` |
  | `property_checklist_items` | `evidence_path` | `checklist` | `id` |

- `tg_referencia_de_arquivo_r2` (SECURITY DEFINER, só `service_role`),
  BEFORE (`trg_<t>_05_arquivo_r2`): `r2:` com uuid inválido → 22P02; arquivo
  de outra área ou de outro dono (inclusive de outra organização) → 23503.
  Confere também quando o dono da linha muda. Caminho antigo passa sem
  checagem.
- AFTER (`trg_<t>_zz_arquivo_r2_apagado`): referência trocada, limpa ou linha
  apagada apagam o arquivo antigo de `stored_files` (a chave vai para a fila
  de órfãos da 0053). A tela não apaga arquivo do R2 que já está numa linha;
  só descarta o que subiu e não chegou a ser gravado.
- A `report-view` assina evidência do R2 só se o arquivo é da área `entregas`,
  da organização do relatório e da própria contrapartida (entrega).
- `arquivos-r2` ganhou `ler_varios` (até 100 ids; devolve só os que a RLS
  mostra), usado nas listas de anexos.

Teste em `supabase/tests/referencias_arquivos_r2.sql`.

Suposição: proposta (`proposals.pdf_path`) é gerada pela Edge Function e fica
para a BP-54.12; a importação de evidência para o BrandTrack lê do R2 e grava
no `brandtrack-media` até a BP-54.14.

## PDFs gerados no R2 (0060, BP-54.12)

`generate-contract-pdf` e `generate-proposal-pdf` gravam o PDF no R2, como
arquivo de `stored_files` da área `contratos` ou `propostas` (dono = o próprio
contrato ou proposta), e não mais nos buckets `contracts`/`proposals`.

- `proposals.pdf_path` passa a ter `r2:<id>`. `contracts.pdf_path` é coluna
  nova (antes cada geração deixava um PDF solto no bucket, sem referência).
- As duas colunas usam o gatilho da 0059 (`trg_contracts_06_pdf_r2`,
  `trg_proposals_05_pdf_r2` e os `*_zz_pdf_r2_apagado`): gerar de novo apaga
  o PDF anterior. Fica só o último PDF de cada contrato ou proposta.
- Gerar continua sendo leitura, como no Storage (a policy do bucket aceitava
  qualquer membro): a função lê a linha com o token do usuário e grava
  arquivo e coluna com a service role (`_shared/pdf_no_r2.ts`, PUT único e
  tamanho pelo HEAD). O `total_value` da proposta continua gravado com o
  token do usuário.
- PDF antigo da proposta (caminho do Storage) sai do bucket quando a proposta
  ganha um PDF novo. Os PDFs antigos de contrato, sem referência, ficam para
  a migração (BP-54.15).

Teste (g) em `supabase/tests/referencias_arquivos_r2.sql`; gravação em
`supabase/functions/_shared/pdf_no_r2_test.ts`.

## BrandTrack no R2 (0061, BP-54.14)

A mídia de BrandTrack → Uploads (e a importada do app de campo) e o quadro de
vídeo que a `brandtrack-detect-image` guarda como evidência vão para o R2,
como arquivos de `stored_files` da área `brandtrack`, dono = o projeto do
BrandTrack (`brandtrack_events`). Sai o caminho `<user_id>/...` do bucket
`brandtrack-media`, que não tinha id de recurso.

- `brandtrack_media.storage_path` = `r2:<id>`, com o gatilho da 0059. O
  BEFORE confere só quando `storage_path` muda, não `event_id`: a FK
  `event_id` é `on delete set null`, e conferir ali faria a exclusão do
  projeto (e a da organização, em cascata) falhar.
- `brandtrack_detections.evidence_path`: gatilho próprio
  (`tg_evidencia_brandtrack_r2`). Na imagem a evidência é o arquivo da mídia,
  e no vídeo várias detecções do mesmo quadro apontam para o mesmo arquivo:
  só aceita arquivo `brandtrack` do projeto da mídia e só apaga quando
  nenhuma detecção nem a mídia o referenciam. Índice parcial
  `brandtrack_detections_evidencia_r2_idx`.
- A função só grava o quadro quando há detecção (antes gravava todo quadro
  analisado), com o mesmo PUT único da 0060 e depois de
  `arquivo_pode_escrever` no projeto com o token do usuário. Sem projeto,
  sem permissão ou sem armazenamento, a detecção fica sem evidência.

Suposições:

- Projeto do BrandTrack apagado leva os arquivos das mídias dele (0056); a
  mídia fica, sem projeto e sem arquivo. A tela não apaga projeto nem muda
  mídia de projeto.
- Logo de marca do BrandTrack (`brandtrack_brands.logo_path`, bucket
  `sponsor-logos`) fica para a BP-54.13.

Teste (h) em `supabase/tests/referencias_arquivos_r2.sql`.

## Arquivos públicos no R2 (0062, BP-54.13, ADR-0018)

Os buckets públicos do Storage (`property-media`, `asset-photos`,
`sponsor-logos`, `org-logos`) deixam de receber arquivo: foto e vídeo do
projeto, foto de ativo, logos e peças do kit de marca vão para o R2 como
arquivos de `stored_files`. O bucket continua privado; a página pública
recebe URL assinada.

- Áreas novas: `projetos` (dono = `sports_properties`, galeria e capa),
  `ativos` (dono = `assets`) e `brandtrack_marcas` (dono =
  `brandtrack_brands`). `arquivo_dono_visivel`, `arquivo_pode_escrever` e
  `tg_arquivos_vinculos` cobrem as três. Logo de patrocinador usa
  `patrocinadores`; logo da organização e peças do kit, `marca`.
- **Versões**: `stored_files.original_id` (FK para o original, `on delete
  cascade`) e `versao` (`original`, `miniatura`, `exibicao`). Check:
  `versao = 'original'` se e só se `original_id` é nulo; índice único
  `(original_id, versao)`. A versão herda área, dono e organização do
  original no gatilho (o valor enviado é descartado), só existe em
  `projetos` e `ativos`, não tem versão de versão, e nem `original_id` nem
  `versao` mudam depois. Cada versão tem chave própria
  (`<org>/<área>/<dono>/<id>`): o MinIO não aceita objeto e "pasta" com o
  mesmo nome. Apagar o original apaga as versões e manda as chaves para a
  fila de órfãos (0053).
- Gatilho da 0059 em `property_media.storage_path` (`projetos`,
  `property_id`), `sports_properties.public_cover_path` (`projetos`, `id`),
  `asset_photos.storage_path` (`ativos`, `asset_id`), `sponsors.logo_path`
  (`patrocinadores`, `id`), `organizations.logo_path` (`marca`, `id`),
  `organization_brand_assets.storage_path` (`marca`, `organization_id`) e
  `brandtrack_brands.logo_path` (`brandtrack_marcas`, `id`). Dono apagado
  (projeto, ativo, marca do BrandTrack) leva os arquivos.
- `media_kit_arquivos(_slug)`: `SECURITY DEFINER`, só `service_role`.
  Devolve o conjunto da página do projeto publicado e só ele: capa, galeria
  (foto, vídeo; sem `contains_minors`; até 100), capa de cada ativo alocado
  (`is_cover` primeiro, depois `position`; até 100) e logo de patrocinador
  com contrato `ativo`/`vencendo` no projeto ou cota vendida nele (até 100).
  Do R2, foto só pelas versões, logo e vídeo pelo original, e só arquivo
  `enviado` da área, do dono e da organização esperados. Caminho antigo do
  Storage sai como está, em `caminho_antigo`.
- Policy `property_media_public_read` passa a exigir `not contains_minors`:
  o `anon` não vê mais a linha da foto marcada com menores.

Suposições:

- Até a BP-54.15 os caminhos antigos convivem com `r2:<id>` nas mesmas
  colunas; a tela e as funções tratam os dois.
- `sports_properties.public_cover_path` não tem tela que grave; ganhou o
  gatilho para quando ganhar. O portal do patrocinador (`PortalReports`)
  ainda lê esse caminho pelo bucket antigo.
- O histórico do armazenamento (0057) soma todo `stored_files` como
  `documento`: foto de projeto, de ativo e as versões entram ali, não em
  `foto`, e cada versão conta como um objeto. Separar por tipo é uma mudança
  da 0057, fora desta demanda.

Teste em `supabase/tests/arquivos_publicos_r2.sql`.

## Histórico diário do armazenamento (0057, BP-54.07)

`storage_usage_daily (organization_id, dia, tipo, bytes, objetos)`, chave
`(organization_id, dia, tipo)`, `tipo` em `video`/`foto`/`documento`. É a
base da evolução, do crescimento no mês e do custo estimado da BP-54.08.

- **Quem grava:** só `registrar_uso_de_armazenamento(_dia)`, rodada pelo job
  `registrar-uso-de-armazenamento` do `pg_cron` às 02:55 UTC (23:55 em
  Brasília). Não é `SECURITY DEFINER` e não é executável por `anon`,
  `authenticated` nem `service_role` (molde da 0047). A migration já grava o
  primeiro dia.
- **O que conta:** a D5, igual à 0055. Vídeo e foto vêm de objetos `enviado`
  de `edition_media_objects`, pelo `kind` da mídia; mídia arquivada conta,
  porque continua no R2. `documento` vem de `stored_files` `enviado` (0056).
  `objetos` conta objetos (versões), não mídias.
- **Dia:** data de Brasília. Rodar de novo no mesmo dia sobrescreve a linha;
  passar `_dia` grava um dia específico (uso à mão por quem opera o banco).
- **Zeros:** toda organização ganha as três linhas do dia, mesmo sem arquivo,
  para a série não ter buraco quando o cliente apaga tudo.
- **Leitura:** dado da plataforma. A policy de SELECT é só do superadmin
  (`storage_usage_daily_platform_admin_read`, padrão 9); o suporte e as telas
  leem pelas funções `admin_*` da 0058. Sem escrita para `anon` e
  `authenticated`, sem `billing_access_restrictive`, e na lista de exceções do
  teste (m) de `supabase/tests/cobranca.sql`.
- **Exclusão:** a organização apagada leva o histórico (`on delete cascade`).

Testes em `supabase/tests/historico_armazenamento.sql`.

Suposição: o histórico começa no dia em que a 0057 é aplicada. Não há como
reconstruir os dias anteriores com fidelidade (objeto apagado não deixa
rastro), então a série não é preenchida para trás.

## Evolução e custo do armazenamento (0058, BP-54.08)

- `storage_settings`: linha única (`id boolean` = `true`) com
  `price_per_gb_month_cents` (centavos de real por GB-mês, 0 a 100.000; nulo =
  não configurado). RLS ligada, nenhuma policy, tudo revogado de `anon` e
  `authenticated`: só as funções abaixo leem e gravam. Não tem
  `organization_id`, então não entra no teste (m) da cobrança.
- `admin_armazenamento_definir_preco(_centavos, _comentario)`: só o
  superadmin (`platform_admin_require()`). Nulo limpa o preço. Grava em
  `platform_admin_audit_log` a ação `armazenamento_preco_alterado` com o antes
  e o depois.
- `admin_armazenamento_evolucao(_org default null, _meses default 12)`:
  equipe da plataforma (`platform_staff_require()`); `_org` nulo é a
  plataforma inteira; `_meses` de 1 a 36. Devolve jsonb
  `{ meses, serie: [{ mes 'AAAA-MM', dia, bytes, video_bytes, foto_bytes,
  documento_bytes }], atual: { dia, bytes } | null, base_do_mes: { dia, bytes }
  | null, crescimento_mes_bytes, custo_visivel, preco_gb_mes_centavos,
  custo_centavos }`.
  - O mês vale o último dia registrado nele (0057). Mês sem registro vem com
    `bytes` nulo, para o gráfico mostrar o buraco.
  - Crescimento no mês = último registro − último registro antes do mês de
    Brasília. Se o histórico começou neste mês, a base é o primeiro registro
    do mês.
  - Custo = GB atuais (10^9 bytes, D1) × preço, arredondado em centavos: o
    custo de um mês inteiro com o volume de hoje, não rateado por dia.
  - Custo e preço só para o superadmin. Para o suporte, `custo_visivel` é
    `false` e os dois vêm nulos, como no faturamento.

Testes em `supabase/tests/custo_armazenamento.sql`.

Suposição: centavos bastam para o preço. O R2 cobra em torno de US$ 0,015 por
GB-mês, ou poucos centavos de real; o arredondamento do preço pesa mais que o
do custo. Se precisar de mais casas, a troca é uma coluna nova em migration.

## Nomes do armazenamento com sessão de suporte (0063, BP-54.17, ADR-0020)

- `admin_armazenamento_nomes(_org_id, _media_ids default '{}')`: equipe da
  plataforma (`platform_staff_require()`) **com sessão de suporte vigente**
  naquela organização (`sessao_suporte_vigente`, 0035). Sem sessão, recusa
  com `42501` e hint `sessao_suporte_necessaria`, sem gravar auditoria. Até
  200 ids por chamada (a página da lista).
- Devolve jsonb `{ projetos: {id: nome}, pastas: [{ id, property_id, nome,
  arquivada }], arquivos: {id: file_name}, envios_por_usuario: [{ user_id,
  nome, arquivos, bytes, ultimo_envio_em }] }`. Projetos e pastas são todos os
  da organização (os seletores precisam deles); arquivos, só os ids pedidos e
  da organização. Envios por usuário agrupam `edition_media.created_by` com o
  tamanho da 0055, os 50 maiores, com `profiles.full_name` (nunca e-mail); o
  grupo sem autor vem com `user_id` nulo.
- Cada chamada aceita grava `armazenamento_nomes_lidos` em
  `platform_admin_audit_log`, com a organização, a sessão
  (`target_type = 'platform_support_session'`) e `after = { arquivos: n }`.
- Fora: caminho, chave do objeto, URL, legenda, etiqueta, mensagem de erro e
  e-mail.

Testes em `supabase/tests/nomes_armazenamento.sql`.

Suposição: projetos e pastas vêm inteiros, sem paginação. Uma organização com
milhares de pastas pesa na resposta; se aparecer, a troca é paginar por
projeto.

## Migração do Storage para o R2 (0064, BP-54.15, ADR-0017)

Copia para o R2 os arquivos que ainda estão nos 11 buckets do Storage e troca
a coluna de caminho para `r2:<id>`. Operação de dados, feita pela Edge
Function `migrar-storage-r2` (runbook `docs/runbooks/migracao-storage-r2.md`).

- `storage_r2_migracao_colunas()`: as 17 colunas que apontam para os buckets
  antigos, com bucket, área e coluna do dono (as tabelas das 0059–0062). É
  também a lista branca dos `update` dinâmicos.
- `storage_r2_migracao`: um item por referência. Os campos:
  - `bucket`, `caminho` e `grupo` (`<tabela>:<coluna>:<id>`; BrandTrack
    `brandtrack:<projeto>`; objeto sem referência `-`), únicos juntos;
  - `area` e `resource_id`, da linha que referencia;
  - `referencias` (`[{tabela, coluna, id, valor}]`), o valor de cada linha
    no momento do inventário;
  - `situacao`, um de `pendente`, `copiando`, `migrado`, `descartado`, `erro`,
    `sem_dono`, `sem_objeto`, `sem_referencia`;
  - `stored_file_id`, com `on delete set null`;
  - `partes` (`[{numero, etag, bytes}]`), as partes já copiadas do multipart;
  - `tentativas` e `ultimo_erro`.

  Dado da plataforma, sem `organization_id` (a organização sai do arquivo, pelo
  dono). RLS ligada, sem policy; só `service_role` lê e atualiza.
- `storage_r2_migracao_config`: token da chamada à Edge Function, como o
  `r2_limpeza_config` da 0053.
- `storage_r2_migracao_inventariar()`: reexecutável, uma execução por vez
  (advisory lock). Cria e atualiza os itens que não começaram:
  - Cada linha é um item com arquivo próprio. Se o logo da organização e a
    peça do kit usavam o mesmo objeto, cada um ganha a sua cópia, porque o
    gatilho da 0059 apaga o arquivo quando a referência muda.
  - Exceção: a mídia do BrandTrack e as detecções do mesmo projeto e caminho
    dividem o item, como a 0061 prevê.
  - PDF de contrato anterior à 0060, que não tinha coluna: o mais recente de
    cada contrato com `pdf_path` vazio, pelo segundo segmento do caminho, a
    regra da policy da 0007.
  - Item que perdeu a referência antes da cópia fica `descartado`.
  - Item migrado que ganhou referência nova ao caminho antigo (backup
    restaurado) troca na hora.
- `storage_r2_migracao_concluir(item)`: exige o arquivo `enviado`. Troca cada
  referência que ainda tem o valor do inventário; os gatilhos das 0059–0062
  conferem área e dono. Se nenhuma sobrou, a cópia é apagada (vai para a fila
  da 0053) e o item fica `descartado`.
- `storage_r2_migracao_reabrir()` devolve à fila os itens em `erro`.
  `storage_r2_migracao_desfazer()` volta as colunas migradas ao caminho antigo
  e apaga as cópias. As duas são só para quem opera o banco.

A Edge Function lê o Storage com a service role e só copia o que o inventário
listou; nunca recebe bucket, caminho ou dono do corpo.

- **Conferência:** o MD5 de cada pedaço tem de bater com o ETag do R2, e o
  tamanho final (HEAD) com o do Storage.
- **Multipart:** acima de 8 MiB, retomável entre chamadas.
- **Versões:** foto de projeto e de ativo ganha `miniatura` e `exibicao` pelo
  `/render/image` do Storage (imgproxy).
- **Falhas:** depois de 5 tentativas, o item fica `erro` e a cópia incompleta
  sai.

Testes em `supabase/tests/migracao_storage_r2.sql` e
`supabase/functions/_shared/migracao_storage_test.ts`.

Suposições:

- **Fica fora:** `billing-receipts`, que é dado da cobrança e não está entre
  os 11 buckets. Objetos `sem_referencia` e `sem_dono` não são copiados; a
  decisão é da BP-54.18, antes de apagar os buckets.
- **Valor da coluna:** é o caminho puro do objeto. URL completa do Storage
  (`/storage/v1/object/<tipo>/<bucket>/...`) é convertida; outro formato fica
  `sem_objeto`.
- **Dados copiados do Storage:** o nome do arquivo no R2 é o último segmento
  do caminho, e `created_by` é o `owner` do objeto.

## Limite de armazenamento por plano (0065, BP-54.19)

Decisão do produto (2026-12-06): todo plano tem 100 GB, e passar do limite
bloqueia o envio novo. Regras em `docs/business/armazenamento.md`, seção
"Limite do plano".

- `billing_plans.max_storage_bytes` (bigint, bytes em GB decimal; default e
  valor de todos os planos atuais `100000000000`; nulo = sem teto, como
  `max_properties`/`max_users`). Editado pelo superadmin na `admin-plans`
  (1 GB a 1.000.000 GB, ou nulo).
- `billing_armazenamento_usado(_org_id)`: soma de `size_bytes` dos objetos
  `enviado` em `edition_media_objects` e `stored_files` da organização, com
  versões, variantes e arquivados. Só `service_role`; o membro lê pelo
  `billing_status`.
- `tg_billing_limit_armazenamento()`, como `trg_zz_billing_limit` (padrão da
  0024, depois dos gatilhos `_10_vinculos`, que preenchem a organização):
  - `stored_files`: `before insert`, exceto versão de foto (`original_id`);
  - `edition_media_objects`: `before insert or update of status`, só para o
    `original` entrando em `enviando` (início ou recomeço do envio);
  - recusa com `check_violation`, `hint = 'limite_plano:armazenamento'` e o
    plano sugerido em `detail` (vazio enquanto todos têm o mesmo teto) quando o
    uso já chegou ao teto ou uso + tamanho declarado passa dele;
  - respeita `brandplay.ignorar_limites` e, sem plano, `billing_raise_without_plan()`.
- `storage_r2_migracao_criar_arquivo(_item, _nome, _mime)`: a `migrar-storage-r2`
  (0064) passa a criar o registro do arquivo copiado por esta função, que liga
  `brandplay.ignorar_limites` só para esse `insert`: migrar não é envio novo.
- `billing_status` (redefinido a partir da 0039) devolve
  `plan.max_storage_bytes` e `usage.storage_bytes`.
- Edge Functions: `arquivos-r2`, `midia-r2` e os geradores de PDF devolvem 409
  com `{ error, hint, details }` quando o gatilho recusa
  (`_shared/limite_plano.ts`); a tela reconhece pelo `parsePlanLimitError`. A
  `manage-billing` recusa trocar para um plano cujo teto não comporta o uso.

Teste: `supabase/tests/limite_armazenamento.sql`.

## Alertas de armazenamento (0066, BP-54.20)

- `admin_armazenamento_alertas(_percentual integer default 80)`: equipe da
  plataforma (`platform_staff_require()`), `execute` só para `authenticated`.
  Uma linha por organização que pede atenção: uso (`uso_bytes`, mesma conta
  da 0065) a partir de `_percentual` do teto do plano com acesso
  (`billing_access_plan`), ou mídia/arquivo em `erro`, ou objeto em
  `enviando` há mais de 24 horas (mesmo critério da 0055, agora também em
  `stored_files`). Devolve nome da organização e do plano, bytes, teto,
  percentual e contagens; nada de nome de arquivo, projeto ou mensagem de
  erro (D7). `_percentual` fora de 1..100 dá 22023.
- A Visão geral do `/admin` (só superadmin) mostra os dois cartões.

Teste: `supabase/tests/alertas_armazenamento.sql`.

## Acervo do projeto (0067, BP-7.21)

- `edition_media.kind` aceita `arquivo` (documento, arte-final, fonte,
  pacote), além de `video` e `foto`. O gatilho da 0049 continua barrando a
  troca de `kind` depois do insert. A `midia-r2` põe a mídia `arquivo` em
  `pronto` assim que o original sobe: não há versão gerada.
- O acervo é a mídia do projeto raiz (decisão 1 da 0049). A edição lê o
  acervo pela mesma RLS (padrão 7): nada é copiado, nenhuma tabela nem
  policy nova.
- `registrar_uso_de_armazenamento` (0057) soma `arquivo` em `documento`, junto
  dos `stored_files`; a lista de tipos de `storage_usage_daily` não muda.
- `admin_armazenamento_arquivos` (0055) é redefinida só para o filtro `tipo`
  aceitar `arquivo`; o resto do corpo é o mesmo. Os totais da 0055 e o uso da
  0065 já somavam tudo de `edition_media_objects`.

## BrandTrack nos vídeos da edição (0068, BP-7.15)

O vídeo da edição (0049) é analisado pelo BrandTrack sobre a versão de análise,
sem tabela nova. Regras de negócio e suposições de amostragem em
`docs/business/brandtrack-video.md`.

- `brandtrack_media.edition_media_id` (FK `on delete set null`, índice único
  parcial): uma linha de BrandTrack por vídeo da edição, no projeto do
  BrandTrack da própria edição (`brandtrack_events.property_id`). Analisar de
  novo reaproveita a linha e refaz as detecções.
- `brandtrack_media.analyzed_until_seconds` (`>= 0`): até onde o vídeo já foi
  analisado. A `brandtrack-detect-image` grava a cada quadro e zera no quadro
  0; a tela retoma daqui.
- Gatilho `trg_brandtrack_media_zz_edicao` (`security invoker`, depois do
  `trg_brandtrack_media_org` da 0016): a mídia da edição precisa existir e
  estar visível pela RLS da 0049 para quem grava (senão `23503`), ser `video`
  e ser da mesma organização e edição do projeto do BrandTrack (`22023`).
  A organização da linha vem da mídia; `media_type` vira `video`. Mídia de
  BrandTrack sem `edition_media_id` segue como antes.
- RLS sem mudança: padrão 1 (0005). Analisar exige o módulo operacional na
  função.
- A duração de cada detecção de vídeo passa a ser a que o navegador manda
  (`duracao`, entrada não confiável presa a 0,5–30 s). Sem ela continua 2 s,
  como no envio avulso do BrandTrack.

Suposições:

- Mídia da edição arquivada continua com a análise. Ela só sai da lista de
  vídeos a analisar. A exposição já medida continua na soma da edição.
- O vídeo apagado da edição (não há `DELETE` pela tela) deixa a linha do
  BrandTrack com `edition_media_id` nulo, como mídia avulsa.

Teste: `supabase/tests/brandtrack_video.sql`.
