# Segurança

## Princípio

Nunca confiar no frontend para autorização. O frontend controla UX
(esconder um botão, desabilitar uma ação); a autorização real vive na RLS do
Postgres e nas Edge Functions.

## Checklist de autorização

Antes de implementar ou alterar qualquer operação que leia ou escreva dado de
domínio, responda explicitamente:

1. O usuário está autenticado?
2. O usuário está autorizado para este tipo de operação (papel compatível)?
3. O recurso pertence à organização (ou ao patrocinador, no caso do portal) à
   qual o usuário tem acesso?
4. A operação (SELECT/INSERT/UPDATE/DELETE) é permitida para o papel do
   usuário nessa organização?

Não confiar em `organization_id`, `user_id` ou papel enviados pelo frontend no
corpo da requisição. Em Edge Functions, derive `user.id` do JWT validado, e
consulte `organization_members`/`sponsor_portal_access` para confirmar
associação e papel — nunca aceite esses dados "prontos" vindos do client.

## Secrets

Nunca ler, imprimir ou modificar secrets reais sem necessidade explícita para
a tarefa. Não acessar `.env`, `.env.*`, certificados, chaves SSH ou arquivos
de credenciais fora do necessário.

Nunca inserir secrets em código, logs, commits, PRs ou mensagens de erro.

`SUPABASE_SERVICE_ROLE_KEY`, `AI_KEYS_MASTER_KEY`, chaves de fornecedor de IA
(`AI_DEFAULT_API_KEY` e credenciais em `ai_credentials`), `RESEND_API_KEY`,
`STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET` só podem existir em Edge
Functions / ambiente server-side. Nunca com prefixo `VITE_`
(tudo que tem esse prefixo é público no bundle) e nunca no `useEffect` de um
componente React.

A anon/publishable key (`VITE_PUBLIC_SUPABASE_ANON_KEY`) pode ser pública —
ela só é segura porque toda tabela de domínio tem RLS. Se uma tabela nova não
tiver RLS, essa chave deixa de ser segura para ela.

## Input

Toda entrada externa é não confiável: parâmetros de rota, query strings, body
de requisição, uploads e headers relevantes devem ser validados (zod no
frontend, validação equivalente nas Edge Functions) antes de uso.

## Logs

Nunca registrar: senha, token, cookie, header de autorização, service role,
CPF/CNPJ completo ou qualquer dado pessoal sensível do patrocinador/contato.
O `logBackendDbError`/`errorReporter` existentes devem ser usados para
telemetria de erro — confira que não estão vazando payload sensível ao
estender esse fluxo.

## Superfícies sensíveis do BrandPlay

- **RLS por organização** (`is_org_member`/`has_org_role`) — ver
  `.claude/rules/supabase.md` e `CLAUDE.md` seção 6.
- **Portal do patrocinador** (`sponsor_portal_access`) — acesso cross-tenant
  deliberado e restrito; qualquer policy nova para uma tabela acessível pelo
  portal precisa ser tão específica quanto as existentes (escopada por
  `sponsor_id`, nunca por organização inteira).
- **Media Kit público** (`/p/:slug`, `portal/src/pages/PublicMediaKit.tsx`) — única
  superfície que aceita leitura anônima (`anon`) e insert público (formulário
  de lead). Qualquer alteração nessa página ou nas policies `*_public_read`
  precisa considerar que é acessível sem login, por qualquer visitante da
  internet — nunca exponha ali um campo que não esteja explicitamente
  destinado a ser público. As imagens vêm da Edge Function `media-kit`
  (ADR-0018, 0062), sem login: só o slug na entrada, a lista de
  `media_kit_arquivos` (só `service_role`, nada com menores, foto só pelas
  versões) e URL do R2 em janela fixa. Nunca assine ali caminho, chave ou id
  vindo do pedido.
- **Relatório em landing page** (`/r/:slug`, `report-view`, ADR-0011) — sem
  login e sem policy `anon`: a função usa service role e só devolve os campos
  de `report_landing_data` (0040). Nunca acrescente ali valor de contrato,
  parcela ou cota, nota interna ou conteúdo de outro patrocinador; no modo
  público, nada marcado com menores nem evidência privada. Embed de rede
  social só pelo id validado (`external_id`), nunca pela URL crua.
- **Mídia da edição no R2** (`midia-r2`, ADR-0015) — assina URL só depois de
  ler a mídia com o token do usuário (sem linha visível pela RLS, sem URL);
  envio exige escrita em `crm`/`operacional`; caminho do objeto só o do banco,
  nunca do corpo; tamanho gravado é o do HEAD no R2. Versão gerada no
  navegador (`analise`, `miniatura`, `sinais`, `relatorio`) é entrada não
  confiável: tipo da lista da variante e teto de tamanho
  (`TETO_DA_VARIANTE`), conferido no HEAD; o que passa é apagado. Patrocinador e visitante
  só recebem URL do R2 pela `report-view`: versão `relatorio` de foto marcada
  para o relatório (`report_landing_fotos_r2`, 0052), com as regras da galeria
  (D10, D11). Nunca o original nem caminho vindo do corpo.
  `R2_SECRET_ACCESS_KEY` só no serviço `functions`, nunca com `VITE_`.
  A `migrar-storage-r2` (0064) se autentica pelo token do banco, não por
  usuário, e só copia o que o inventário listou: nunca aceita bucket, caminho
  ou dono do corpo.
- **Demais arquivos no R2** (`arquivos-r2`, 0056) — o arquivo herda a
  permissão da linha dona (`area` + `resource_id`): leitura pela RLS dela,
  escrita por `arquivo_pode_escrever` (policies de UPDATE dela, via
  `FOR UPDATE`). Área nova entra no `check`, nas duas funções, no gatilho de
  vínculos, num gatilho de exclusão na tabela dona e em `REGRAS_DA_AREA`.
  Nunca policy de escrita em `stored_files` para `authenticated`. Coluna
  de caminho com `r2:<id>` (0059) só aponta arquivo da área e do dono da
  linha; tabela nova que guarde referência ganha os dois gatilhos
  `tg_referencia_de_arquivo_r2`. Na `report-view`, evidência do R2 só da
  própria entrega e da organização do relatório.
  **`limpar-r2-orfaos`** (0053) — sem usuário: só o token de
  `r2_limpeza_config` (chamada do `pg_cron`/`pg_net`); apaga só o que está na
  fila `r2_orphan_objects` e só chave no formato da 0049, nunca chave vinda do
  corpo.
- **Edge Functions de IA** (`ai-assistant`, `score-leads`, etc.) — usam a
  camada `_shared/ai/` (ADR-0010), não API de fornecedor direta. Confirme
  `organization_id` derivado do JWT/`organization_members`, nunca do body;
  nunca logue prompt, resposta ou chave. **`brandtrack-detect-image`**
  (`acao: "estimar"`, BP-7.15) — escolhe a chave sem decifrar
  (`chaveQueSeraUsada`) e devolve só escopo e fornecedor; o custo é lido de
  `ai_usage_events` com o token do usuário (só owner/admin veem). **`admin-ai`** — só superadmin ativo;
  auditar em `platform_admin_audit_log`; resposta e auditoria só com `key_hint`.
  **`ia-chave-propria`** (ADR-0016) — só owner/admin ativo da organização,
  conferido com o token do usuário (o `organization_id` do corpo só escolhe);
  organização bloqueada pela cobrança recusada; auditar em
  `ai_credential_events`; resposta, aviso e log só com `key_hint`.
- **Suporte da plataforma** (`platform_admins.role = 'suporte'`, 0046) — lê
  pela `is_platform_staff()`/`platform_staff_require()` só o que a demanda deu
  a ele (clientes, ficha, desconto, baixa, sessão de suporte, métricas do
  armazenamento). Nome de dado do cliente no `/admin` só com sessão de suporte
  vigente e leitura auditada (ADR-0020, `admin_armazenamento_nomes`). Função ou Edge
  Function administrativa nova é do superadmin (`platform_admin_require()`,
  `role = 'superadmin'`) a menos que a regra de negócio diga o contrário.
  Nenhuma função de `authenticated` grava, rebaixa ou revoga superadmin.
- **Superadmin da plataforma** (`platform_admins`, `admin_*`, `admin-plans`,
  área `/admin`, ADR-0008) — papel concedido só à mão por quem opera o banco;
  nunca abra escrita de `platform_admins` para `authenticated` nem crie
  superadmin em migration. O superadmin lê cobrança e contagens, nunca dado de
  domínio dos clientes: não acrescente `or is_platform_admin()` em policy de
  tabela de domínio. Função administrativa nova começa com
  `platform_admin_require()` e grava em `platform_admin_audit_log`. Edge
  Function administrativa confere `platform_admins` (ativo) para o `user.id`
  do JWT.
- **Cobrança** (`manage-billing`, `billing-webhook`, tabelas `billing_*`, ADR-0007)
  — estado de cobrança só é escrito pelo servidor; nunca abra escrita dessas
  tabelas para `authenticated` nem aceite plano, status ou fim de teste vindos
  do client. O webhook se autentica pela assinatura do Stripe e recusa tudo
  sem `STRIPE_WEBHOOK_SECRET`. Limites de plano são gatilhos no banco: não
  substitua por checagem de tela.

## Dependências

Antes de adicionar uma dependência nova: verificar se já existe solução
equivalente instalada, avaliar manutenção do pacote, avaliar riscos de
supply-chain e evitar pacotes desnecessários.
