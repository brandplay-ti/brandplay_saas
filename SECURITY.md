# Security Policy

## Reportando uma vulnerabilidade

Se você encontrar uma vulnerabilidade de segurança no BrandPlay, reporte
diretamente para a equipe responsável pelo projeto, sem abrir uma issue
pública. Descreva o cenário, os passos para reproduzir e o impacto potencial
(quais dados de quais organizações/patrocinadores poderiam ser expostos).

## Superfícies sensíveis do BrandPlay

- **RLS por organização.** Toda tabela de domínio é protegida por Row Level
  Security baseada em `is_org_member(organization_id)` /
  `has_org_role(organization_id, roles)` (`supabase/migrations/0004_functions.sql`
  e `0005_rls_policies.sql`). Um usuário só acessa organizações das quais é
  membro ativo — nunca "a organização atual", que não existe como conceito de
  banco (ver ADR-0002). Dentro da organização, `can_access_module` lê
  `organization_role_grants` (0036): o proprietário ou um administrador edita
  o acesso de cada papel, e o proprietário permanece com edição. A tela só
  reflete isso.
- **Edge Functions** (`supabase/functions/`). Recebem o JWT do usuário, devem
  derivar `user.id` dele e escopar toda consulta por organização. Nunca devem
  confiar em `organization_id`/`user_id` vindos do corpo da requisição.
  Funções de IA de produto (`ai-assistant`, `score-leads`, `generate-proposal-wizard`,
  `estimate-activation-values`, entre outras) passam pela camada `_shared/ai/` (ADR-0010): credencial por
  organização (OpenAI, Gemini ou Anthropic), guardas de orçamento e registro em
  `ai_usage_events`. Chaves de fornecedor ficam cifradas em `ai_credentials`;
  a Edge Function `admin-ai` grava e testa credenciais (superadmin), e a
  `ia-chave-propria` deixa o owner/admin cadastrar a chave da própria
  organização (ADR-0016), conferindo papel e cobrança pelo token. Nunca
  exponha `AI_KEYS_MASTER_KEY`, `AI_DEFAULT_API_KEY` nem chaves de cliente no
  client (`VITE_*`) ou em logs.

  O despachante `main` **não** verifica JWT (nada lê `VERIFY_JWT`, e o runtime
  sobe sem `--verify-jwt`): cada função valida o usuário por conta própria com
  `auth.getUser()` — direto, ou pelo `autenticar()` de
  `supabase/functions/_shared/ai/funcao.ts` nas funções de IA. Verificar no
  despachante não substituiria isso — a anon key é um JWT válido e está no
  bundle do portal, então "ter um JWT" não significa "estar logado". Sem usuário, de propósito, só três
  funções e um caminho do próprio despachante:
  `billing-webhook` (autentica pela assinatura do Stripe), `saude`
  (healthcheck, não lê nada), `report-error` (aceita relato de erro anônimo)
  e `GET /functions/v1/metricas` (não é diretório de função; o `main` responde
  contadores Prometheus se `EDGE_METRICS_TOKEN` estiver definido, e 404 se
  não estiver). O log transacional do despachante grava nomes de campo, nunca
  valores, senha ou `Authorization` (`docs/infrastructure/monitoring.md`).
  Função nova começa com `getUser()`; ficar fora dessa lista exige o motivo
  registrado aqui.

- **Busca de URL externa** (`fetch-social-stats`). Única função que faz
  requisição para uma URL vinda do usuário. Ela roda dentro da rede Docker do
  Supabase, então aceitar "qualquer http(s)" seria SSRF contra `kong`, `rest`,
  `meta`, `db`. Exige usuário logado e só busca `https://`, na porta padrão,
  em host do domínio da rede declarada ou subdomínio dele (lista em
  `supabase/functions/fetch-social-stats/busca.ts`); redirect é seguido à mão
  e revalidado a cada salto, com no máximo 2,5 MB e 10 s por link, e o erro
  volta como frase fixa, sem a mensagem do runtime. Função nova que busque
  URL externa segue o mesmo modelo: lista de hosts, nunca "qualquer URL".
- **Portal do patrocinador.** Usuários com `sponsor_portal_access` ativo
  acessam contratos, entregas, parcelas, propostas e documentos de **um**
  patrocinador específico, sem serem membros da organização dona dele. É um
  escopo de acesso intencionalmente cross-tenant, mas restrito por
  `sponsor_id` — qualquer policy nova nessa superfície precisa manter esse
  escopo estreito.
- **Cobrança** (ADR-0007). Estado de assinatura e faturas é escrito só pelo
  servidor: `billing-webhook` (autenticado pela assinatura do Stripe — sem
  `STRIPE_WEBHOOK_SECRET` recusa tudo) e `manage-billing` (JWT + owner/admin
  ativo na organização, conferido em `organization_members`). As tabelas
  `billing_*` não aceitam escrita de `authenticated`, então ninguém se dá um
  plano ou estende o próprio teste pela API. Limites de plano são gatilhos no
  banco, não verificação de tela.
- **Suporte da plataforma** (0046). Segundo papel de `platform_admins`
  (`role = 'suporte'`), lido por `is_platform_staff()`. Lista clientes, abre a
  ficha, dá baixa em fatura (`admin-invoices`), lança desconto e abre sessão de
  suporte; `is_platform_admin()` (cobrança direta, faturamento, planos, IA,
  auditoria) continua só do superadmin. O superadmin concede e revoga Suporte
  pela tela (`admin_equipe_*`, `admin-team`); nenhuma função de
  `authenticated` grava ou revoga superadmin.
- **Superadmin da plataforma** (ADR-0008, área `/admin`). Papel em
  `platform_admins`, lido por `is_platform_admin()`; só `service_role` e as
  funções de concessão escrevem ali, e `authenticated` não as executa — a
  concessão é operada à mão (`docs/runbooks/superadmin.md`), nunca pela API nem
  por migration. O superadmin lê a cobrança de todas as organizações e
  contagens de uso, pelas policies `*_platform_admin_read` e pelas funções
  `admin_*` (que recusam quem não é superadmin). Sem sessão de suporte, não lê
  dados de domínio dos clientes. Uma sessão aberta
  (`admin_abrir_sessao_suporte`, 1 a 8 horas, comentário obrigatório) faz
  `is_org_member(uuid)` e `has_org_role(uuid, text[])` — quando o papel exigido
  inclui `admin` — valerem só para aquela organização. `can_access_module`
  usa, para o `auth.uid()` da sessão, a linha `admin` de
  `organization_role_grants`: se o administrador daquela organização não lê um
  módulo, a sessão também não lê. O operador age com o próprio `auth.uid()`.
  A sessão não vira `organization_members` e não concede `owner`. Os logs de
  falha (`backend_error_logs`, `error_reports`) também são só do superadmin
  (0045, tela `/admin/logs-falhas`): trazem mensagens internas do banco e o SQL
  das policies, e não aparecem para cliente nenhum. Toda ação administrativa vai para
  `platform_admin_audit_log`, imutável pela API. Ao estender essa área, mantenha
  as duas coisas: leitura mínima e registro de quem fez. O armazenamento do
  `/admin` mostra só métricas e ids; nomes de projeto, edição, pasta e arquivo e
  os envios por usuário saem só com sessão de suporte vigente naquela
  organização, e cada leitura vai para a auditoria
  (`admin_armazenamento_nomes`, 0063, ADR-0020).
- **IA por organização** (ADR-0010, `/admin/ia`, `admin-ai`). Tabelas
  `ai_credentials`, `ai_org_settings`, `ai_usage_events`, `ai_model_prices`:
  `authenticated` não lê cifra nem escreve credenciais; owner/admin lê só
  consumo agregado (`ia_consumo_organizacao`); superadmin lê metadados via
  `admin_ia_*` e escreve via `admin-ai`. Prompts e anexos saem para o
  fornecedor da credencial em uso — tratar como subprocessador (IA-37).
  Operação: `docs/runbooks/ia.md`.
- **Media Kit público** (`/p/:slug`, `portal/src/pages/PublicMediaKit.tsx`). Única
  rota que aceita leitura anônima (`anon`) de projetos publicados e
  insert público de leads. Qualquer dado exposto ali é público por definição
  — nunca adicione um campo a essa página ou às policies `*_public_read` sem
  confirmar que ele deveria mesmo ser visível sem login.
- **Relatório em landing page** (`/r/:slug`, Edge Function `report-view`,
  ADR-0011). Segunda superfície sem login, mas **sem** policy para `anon`: a
  `report-view` usa service role, deriva organização e patrocinador do
  próprio relatório e monta a página pela lista de campos de
  `report_landing_data` (0040). Nunca entra valor financeiro (D7), nota
  interna nem dado de outro patrocinador; no modo público, nunca foto marcada
  com menores nem evidência de entrega (D10). Campo novo na página = campo
  novo nessa função, com o teste de `supabase/tests/relatorios.sql`.
  As fotos da edição no R2 vêm de `report_landing_fotos_r2` (0052): só as
  marcadas para o relatório, pela versão `relatorio`, com as mesmas regras de
  menores e de patrocinador. A `report-view` assina cada uma por uma hora;
  teste em `supabase/tests/fotos_r2_relatorio.sql`.
  Embeds de redes sociais são montados pelo id validado, nunca pela URL crua.
- **Arquivos do media kit** (Edge Function `media-kit`, 0062, ADR-0018).
  Terceira superfície sem login. Recebe só o slug (formato validado);
  projeto inexistente e não publicado dão o mesmo 404. A lista sai de
  `media_kit_arquivos`, só `service_role`: o que a página mostra e nada
  marcado com menores; do R2, foto só pelas versões `miniatura`/`exibicao`,
  nunca o original. A função não aceita caminho, chave nem id de arquivo do
  pedido e loga só o `code`. As URLs do R2 são assinadas em janela fixa
  (início da hora, 2 horas), então despublicar encerra o acesso em até 2
  horas. Teste em `supabase/tests/arquivos_publicos_r2.sql`.
- **Mídia da edição no R2** (Edge Function `midia-r2`, ADR-0015). Assina URLs
  de envio e leitura do Cloudflare R2. Antes de assinar, lê a mídia com o
  token do usuário (sem linha visível pela RLS da 0049, sem URL), exige escrita
  no módulo `crm` ou `operacional` para enviar e usa só o caminho gravado no
  banco. O tamanho gravado é o do HEAD no R2. As versões geradas no navegador
  (análise, miniatura e sinais do vídeo, BP-7.08; relatório da foto) são
  entrada não confiável (RNF5): só o tipo aceito para a variante e até o teto
  de tamanho dela (`TETO_DA_VARIANTE` em `_shared/midia_r2.ts`), conferido no
  HEAD ao concluir; acima disso o objeto é descartado. O conteúdo do `sinais`
  (JSON) é validado por quem o lê, a análise da BP-7.12. `R2_SECRET_ACCESS_KEY` só no
  serviço `functions`, chave restrita ao bucket do ambiente. Roteiro de
  isolamento: `supabase/tools/testar-midia-r2.mjs` (só stack local).
- **Demais arquivos no R2** (Edge Function `arquivos-r2`, 0056, BP-54.10,
  ADR-0017). Cada arquivo de `stored_files` tem uma linha dona (contrato,
  proposta, patrocinador, oportunidade, entrega, item de checklist, evento do
  BrandTrack ou a organização). Ler exige ver a linha do arquivo com o token
  do usuário, e a RLS só a mostra a membro que vê a linha dona (o portal do
  patrocinador não lê). Enviar, continuar o envio e apagar exigem
  `arquivo_pode_escrever` com o token do usuário: `SELECT ... FOR UPDATE`
  na linha dona, que aplica as policies de UPDATE dela sem alterar nada.
  Organização e caminho vêm da linha dona por gatilho; o tamanho é o do HEAD
  no R2, e o que passa do limite da área é apagado. Só o servidor grava
  `stored_files`. Teste em `supabase/tests/arquivos_r2.sql`; roteiro de
  isolamento `supabase/tools/testar-arquivos-r2.mjs` (só stack local).
  As tabelas donas guardam `r2:<id>` na coluna de caminho (0059, BP-54.11);
  o gatilho só aceita arquivo da mesma área e do mesmo dono da linha, para
  ninguém apontar (e depois apagar) o arquivo de outro registro. A
  `report-view` assina evidência do R2 só da área `entregas`, da organização
  do relatório e da própria entrega. `ler_varios` devolve só os ids que a RLS
  mostra a quem chama. Os PDFs gerados (`generate-contract-pdf`,
  `generate-proposal-pdf`, 0060) só são gravados depois de a função ler o
  contrato ou a proposta com o token do usuário; o arquivo e o `pdf_path`
  são gravados pela service role, com o id da linha lida, nunca do corpo.
  Na `brandtrack-detect-image` (0061), a mídia do R2 é lida pela linha de
  `stored_files` que a RLS do usuário mostra, e o quadro de evidência só é
  gravado depois de `arquivo_pode_escrever` no projeto da mídia, com o token
  do usuário.
- **Limpeza de órfãos no R2** (Edge Function `limpar-r2-orfaos`, 0053). Sem
  usuário: aceita só o token de `r2_limpeza_config` (gerado no banco, lido
  pelo `service_role`, comparado sem atalho), e qualquer outra chamada leva
  401. Não recebe chave de objeto do corpo: apaga só o que está na fila
  `r2_orphan_objects`, que só o gatilho de exclusão alimenta, e só chave no
  formato montado pela 0049. Antes de apagar, confere que nenhuma linha voltou
  a apontar para a chave.

## O que nunca deve vazar

- `SUPABASE_SERVICE_ROLE_KEY`
- `AI_KEYS_MASTER_KEY` e chaves de API de fornecedores (`AI_DEFAULT_*`, chaves
  cadastradas em `ai_credentials`)
- `RESEND_API_KEY`
- `STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET`
- `R2_SECRET_ACCESS_KEY` (e o par `R2_ACCESS_KEY_ID`) do armazenamento de mídia
- `YOUTUBE_API_KEY`
- JWT secret, senha do Postgres, qualquer credencial de infraestrutura
- Tokens de sessão, cookies, headers de autorização em logs

Nenhuma dessas credenciais deve aparecer em código versionado, variável com
prefixo `VITE_` (tudo com esse prefixo é público no bundle do frontend), log,
mensagem de commit ou Pull Request.

## Princípios gerais

Nunca commitar secrets de produção, credenciais de banco, chaves de API ou
arquivos `.env` reais.

Operações privilegiadas permanecem server-side (Edge Functions), nunca no
frontend.

Dado de organização exige autorização explícita e/ou RLS — nunca um ou outro
isoladamente como única barreira quando o outro é viável.

Webhooks externos (quando existirem) devem validar autenticidade e payload,
ser idempotentes e persistir os IDs de evento já processados.

Isolamento de organização é um invariante de segurança, não uma conveniência
de filtro de UI.

Dado de negócio de produção não deve ser removido fisicamente por operações
normais de usuário — preferir desativação lógica (ver `.claude/rules/supabase.md`).
