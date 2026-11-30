# Supabase

## Banco de dados

Toda alteração estrutural exige uma migration nova em
`supabase/migrations/000N_descricao.sql`. Nunca editar uma migration já
aplicada (`0001_extensions.sql` … `0005_rls_policies.sql`) — mesmo para
corrigir um erro nela: crie uma migration nova que corrige o efeito.

Nunca alterar o schema manualmente (inclusive via Supabase Studio) como
solução definitiva — isso não fica versionado e diverge entre ambientes.

## Boas práticas para tabelas novas

- Toda tabela precisa de `created_at` e `updated_at` (padrão já usado em todo
  o schema atual).
- Toda tabela de domínio precisa de `organization_id` — direto, ou herdado de
  uma tabela pai quando a linha não faz sentido sem o pai (ver padrões de RLS
  abaixo).
- Exclusão de registro de negócio relevante (contrato, patrocinador,
  proposta) deve ser avaliada como desativação lógica (campo de status) em vez
  de `DELETE` físico, seguindo o padrão já usado (`status = 'ativo'` /
  `'revogado'` em `organization_members`, `sponsor_portal_access` etc.),
  exceto quando o domínio já tratar aquela entidade como descartável.

## Migrations

Migrations devem ser:

- determinísticas e reproduzíveis;
- versionadas em ordem (não pule nem reutilize um número);
- revisáveis (uma migration, uma intenção clara);
- cuidadosas com operações destrutivas — antes de remover tabela, coluna,
  índice, constraint ou policy, verifique referências no código
  (`portal/src/integrations/supabase/types.ts`, Edge Functions, componentes).

Toda migration aplicada à mão precisa ficar registrada em
`migrations.schema_migrations`. Da `0045` em diante, a **última instrução** de
cada arquivo é o próprio registro, com o nome do arquivo sem `.sql`:

```sql
insert into migrations.schema_migrations (version)
values ('0045_descricao');
```

Assim o registro entra mesmo com o arquivo colado no SQL Editor do Studio. Não
use `on conflict`: colar de novo tem de falhar na chave primária e desfazer
tudo. O `migrate.sh` e o bundle completam o checksum, e o CI recusa o arquivo
sem essa linha (`supabase/tools/checar-autorregistro.mjs`). Ao orientar uma
aplicação manual, indique o `migrate.sh` ou o bundle
(`gerar-bundle.mjs --desde <versao>`): as migrations até a `0044` não têm a
linha e, coladas cruas, não se registram.

## RLS — obrigatória em toda tabela de organização

Toda tabela exposta à aplicação via `anon`/`authenticated` precisa de RLS
habilitada (`alter table ... enable row level security`) e de policy
explícita de SELECT/INSERT/UPDATE/DELETE. Nunca desabilite RLS para resolver
um problema de aplicação, nem mesmo temporariamente.

O schema atual (`0005_rls_policies.sql`) já estabelece 4 padrões — ao criar
uma tabela nova, identifique qual padrão ela segue em vez de inventar um novo:

1. **Tenant por linha própria** (`<tabela>_tenant`) — a tabela tem
   `organization_id` direto. Uma única policy `for all` usando
   `is_org_member(organization_id)` cobre select/insert/update/delete. É o
   padrão da maioria das ~71 tabelas.
2. **Tenant herdado** (`<tabela>_via_<pai>`) — a tabela não tem
   `organization_id` próprio, mas referencia uma tabela que tem (ex.:
   `ai_messages` via `ai_conversations`). A policy faz join/subquery contra o
   pai para checar `is_org_member`.
3. **Escopo por usuário** (`<tabela>_own`) — dado pessoal do usuário, não da
   organização inteira (ex.: `notifications`: um admin não deve ver
   notificações de outro membro só por serem da mesma organização). Policy
   usa `user_id = auth.uid()`, às vezes combinada com `is_org_member` quando a
   tabela também carrega `organization_id` (preferência pessoal escopada por
   organização).
4. **Escrita restrita a admin** (`<tabela>_admin_write`) — além do padrão 1,
   algumas tabelas administrativas (`organizations`, `organization_invites`,
   `organization_members`, `pipeline_funnels`, `contract_clause_templates`)
   restringem insert/update/delete a `has_org_role(organization_id,
   ['owner','admin'])`, mesmo que a leitura siga o padrão 1.

Dois padrões bônus, usados apenas onde o produto exige acesso fora do modelo
de `organization_members`:

5. **Catálogo/leitura pública** (`<tabela>_public_read`) — usado pelo Media
   Kit público (`/p/:slug`): leitura anônima restrita a registros de uma
   `sports_property` publicada (`is_property_published` e funções irmãs em
   `0004_functions.sql`).
6. **Portal do patrocinador** (`<tabela>_sponsor_portal_*`) — leitura (e, em
   `deliveries`/`delivery_approval_log`, a aprovação) para usuários com
   `sponsor_portal_access` ativo, via `has_sponsor_portal_access(sponsor_id)`,
   escopada por `sponsor_id`, não por organização.

Padrão adicionado pela reconciliação com o Lovable (ADR-0005, `0017`):

7. **Escrita por módulo** (`<tabela>_tenant_read` + `<tabela>_module_<cmd>` /
   `<tabela>_admin_delete`) — leitura para qualquer membro ativo;
   insert/update/delete só para `owner`/`admin` ou o papel do módulo, via
   `can_access_module(auth.uid(), organization_id, '<crm|operacional|financeiro>', true)`
   (`comercial` → crm, `operacional` → operacional, `financeiro` →
   financeiro). Usado nas 38 tabelas de CRM, propostas, contratos, parcelas,
   entregas, ativos e projetos. Ao criar uma tabela nova desses módulos,
   use este padrão, não o 1 (que deixaria qualquer membro escrever).

Padrão da cobrança (ADR-0007, `0024`):

8. **Cobrança** (`billing_*_admin_read`) — leitura só para
   `has_org_role(organization_id, ['owner','admin'])`, nenhuma policy de
   escrita e `insert/update/delete` revogados de `authenticated`. Estado de
   cobrança é escrito só pelas Edge Functions (service role) e por gatilhos.
   Os demais membros leem o resumo por `billing_status(_org_id)`.

Toda tabela nova com `organization_id` precisa também da policy restritiva
`billing_access_restrictive` (formato da `0026`), que bloqueia os membros de
organização sem acesso. O teste `(m)` de `supabase/tests/cobranca.sql` falha
se faltar. Exceção: dado **da plataforma** que só referencia a organização
(ex.: `platform_admin_audit_log`) entra na lista de exceções do teste, com o
motivo.

Padrão da plataforma (ADR-0008, `0027`–`0029`):

9. **Superadmin** (`<tabela>_platform_admin_read`) — leitura extra para
   `is_platform_admin()`, só em tabelas da cobrança e da própria plataforma
   (`billing_*`, `platform_admin_audit_log`, e os logs de falha
   `backend_error_logs`/`error_reports`, que desde a 0045 só o superadmin lê). Nunca em tabela de domínio dos
   clientes. O resto do que o superadmin vê vem por funções `admin_*`
   `SECURITY DEFINER` que começam com `platform_admin_require()`, devolvem só
   cadastro, cobrança e contagens, e gravam toda alteração em
   `platform_admin_audit_log`. `platform_admins` não tem policy de escrita e a
   concessão (`platform_admin_grant`) não é executável por `authenticated`.

Relatório em landing page (ADR-0011, `0040`): `property_posts` e
`property_indicators` seguem o padrão 7 com os módulos `crm` ou
`operacional`, e a organização vem **do projeto** pelo gatilho
`tg_relatorio_vinculos` (o valor enviado pelo cliente é descartado). `reports`
tem leitura por membro e pelo portal do patrocinador (publicado), escrita pelo
módulo, regras de publicação no gatilho `tg_reports_regras` (público e
exclusão só owner/admin) e nenhum `DELETE`. Quem não é membro chega à página
só pela Edge Function `report-view`; não crie policy `anon` nessas tabelas.

Equipes de trabalho (ADR-0012, `0042`): `work_teams`, `work_team_members` e
`work_team_properties` seguem o padrão 4 (leitura por membro, escrita por
owner/admin), mais o líder nos membros comuns da própria equipe
(`lidera_equipe`). Vínculo entre equipe, pessoa e projeto é por FK composta
`(organization_id, id)`, e o `organization_id` vem da equipe por gatilho.
Equipe se arquiva e membro se revoga, sem `DELETE`. Até a fase 2 do plano,
nenhuma policy de domínio olha as equipes nem `organization_role_grants.scope`:
não use essas tabelas para esconder dado antes de ela existir.

Mídia da edição (BP-7, `0049`): `edition_folders` e `edition_media` seguem o
padrão 7 (`crm` ou `operacional`), sem `DELETE` (arquiva por `archived_at`),
com a organização vinda do projeto por gatilho e pasta do mesmo projeto por
FK composta `(property_id, id)`. O caminho do objeto no R2
(`storage_prefix`, `object_key`) é montado no banco com identificadores,
nunca aceito do cliente. Status, erro e tamanho da mídia e tudo de
`edition_media_objects` são escritos só pelo servidor (service role); uso de
armazenamento é a soma de `size_bytes` lido no R2, nunca o tamanho que o
navegador informou. Linha de `edition_media_objects` apagada (inclusive em
cascata) põe a chave na fila `r2_orphan_objects` (0053), que a
`limpar-r2-orfaos` esvazia no R2 depois de 30 dias. Não apague objeto do R2
por outro caminho, e não ponha mídia arquivada nessa fila (D3).

Segmentos (BP-7.12, `0054`): `edition_segments` (trechos de vídeo),
`organization_tags` (etiquetas livres da organização) e
`edition_segment_tags` seguem o padrão 7 (`crm` ou `operacional`), sem
`DELETE` de trecho nem de etiqueta. Trecho é criado só pelo servidor; nota,
marcas, motivo, qualidade e origem são da análise. A lista base de categorias
(D6) é `check`, não tabela: mudar a lista é migration nova. Etiqueta de
outra organização não liga a trecho (FK composta).

Uma tabela nova que represente algo **limitado por plano** precisa de gatilho
`trg_zz_billing_limit` no padrão da `0024` (erro com
`hint = 'limite_plano:<recurso>'` e plano sugerido em `detail`) e de uma
coluna correspondente em `billing_plans`.

Nunca use `has_role(..., 'admin')` (papel **global** de `user_roles`) em
policy de tabela de organização: no Lovable isso dava acesso a todas as
organizações e não foi portado de propósito (ADR-0005).

Ao criar ou alterar uma tabela, sempre avalie explicitamente quem pode ler,
inserir, atualizar e excluir, implemente a policy correspondente e confirme
que ela preserva o isolamento por organização (`CLAUDE.md` seção 6).

## Funções usadas pelas policies

`is_org_member(target_org_id uuid)` e `has_org_role(target_org_id uuid,
allowed_roles text[])`, ambas em `0004_functions.sql`, usam `auth.uid()`
internamente — não aceitam `user_id` como parâmetro. São as preferidas em
policies novas (mais seguras para uso direto em `USING`/`WITH CHECK`).

Existem também as sobrecargas reais do Lovable, com o usuário explícito e
**`_user_id` sempre como primeiro parâmetro** (recriadas nessa ordem em
`0012`): `is_org_member(_user_id, _org_id)`, `has_org_role(_user_id, _org_id,
_roles org_role[])`, `can_access_module(_user_id, _org_id, _module, _write)`,
`has_sponsor_access(_user_id, _sponsor_id)`, `has_role(_user_id, _role)` e
`can_access_contract_file(_user_id, _path)`. As funções e triggers portados
do Lovable as chamam de forma posicional nessa ordem; não a altere. Em Edge
Functions, chame-as via RPC com parâmetros nomeados e sempre com o `user.id`
derivado do JWT, nunca de um campo do body. São executáveis só por
`authenticated` e `service_role`.

Permissões de função: Postgres concede `EXECUTE` a `PUBLIC` (inclusive
`anon`) por padrão. Toda função nova `SECURITY DEFINER` deve fazer
`revoke all ... from public, anon, authenticated` e conceder só a quem
precisa. Funções de trigger ficam só com `service_role` (o disparo do trigger
não exige `EXECUTE`).

## Auth

Nunca colocar credenciais privilegiadas no frontend. A `service_role` nunca é
exposta ao browser. Variáveis `VITE_*` são públicas.

## Edge Functions

Toda Edge Function que recebe requisição autenticada deve validar o JWT,
derivar `user.id` dele, escopar por organização consultando
`organization_members` (nunca aceitar `organization_id` do body) e checar
papel quando a operação exigir.

Rota nova segue o log transacional do despachante
(`docs/infrastructure/monitoring.md`). `request.inicio` e `request.fim` já
saem para toda função. Depois de validar o JWT, chame `logContexto` em
`supabase/functions/_shared/observabilidade.ts` com `user_id`,
`organization_id` e um `code` curto. Não logue corpo, senha, token, documento
nem `Authorization`. Não crie outro formato de log de request. Métrica de
tráfego é `GET /functions/v1/metricas` (token `EDGE_METRICS_TOKEN`); o nome
`metricas` é reservado pelo despachante.

### Tabelas de IA (0031–0032, ADR-0010)

Padrão **cobrança restrita** para `ai_org_settings` e `ai_usage_events`:
leitura `has_org_role(organization_id, ['owner','admin'])`, sem escrita para
`authenticated`. `ai_credentials` e `ai_model_prices`: só `service_role` —
superadmin lê metadados por funções `admin_ia_*`, escrita por `admin-ai`.
Nunca policy de SELECT em `key_ciphertext`/`key_iv` para roles do client.
Detalhe: `supabase/migrations/SCHEMA_NOTES.md` (IA). Chaves de fornecedor e
`AI_KEYS_MASTER_KEY` só no ambiente `functions`.

## Ambiente local

O ambiente sobe via `docker/supabase/` (`npm run supabase:up`, depois
`npm run supabase:migrate`). Chaves geradas localmente
(`npm run supabase:chaves`) são exclusivas de desenvolvimento — nunca
reaproveitar em homologação ou produção. Detalhes em
`docker/supabase/README.md`.
