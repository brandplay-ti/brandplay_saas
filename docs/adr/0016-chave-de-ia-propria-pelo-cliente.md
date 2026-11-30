# ADR-0016: Chave de IA própria cadastrada pelo cliente

Status: Accepted

Revisa: [ADR-0010](0010-ia-multi-fornecedor-por-organizacao.md), só no ponto
"credencial exclusiva cadastrada pelo superadmin". O resto da 0010 continua.

## Contexto

A ADR-0010 deixou a chave exclusiva da organização com o superadmin: o cliente
pedia, a equipe Brandplay cadastrava em `/admin/ia`. Com a análise de mídia da
edição (BP-7, D9 e D9a), o uso de IA cresce e passa a ter franquia por plano.
Quem quiser passar da franquia, ou usar a própria conta no fornecedor, precisa
fazer isso sozinho, sem abrir chamado.

## Decisão

1. **Quem cadastra.** Owner e admin da organização cadastram, testam, trocam e
   removem a chave própria em Configurações → IA. Os demais membros só veem se
   a organização usa chave própria e de qual fornecedor.
2. **Por onde.** Edge Function nova `ia-chave-propria` (não a `admin-ai`, que
   continua só do superadmin). Ordem:
   1. JWT;
   2. `user.id` do token;
   3. com o token do usuário, confere que ele é owner/admin ativo da
      organização pedida e que ela não está bloqueada pela cobrança;
   4. testa a chave no fornecedor;
   5. cifra com `AI_KEYS_MASTER_KEY` e grava com service role.

   O `organization_id` do corpo só escolhe entre as organizações do usuário;
   nunca é aceito sem a conferência do passo 3.
3. **O que se cadastra.** Fornecedor (`openai`, `gemini`, `anthropic`) e
   chave. Os modelos são os padrão do fornecedor (`MODELOS_PADRAO`), os mesmos
   da plataforma; o superadmin ainda pode ajustar pela `admin-ai`.
4. **Chave que não funciona não é gravada.** O teste de conexão roda antes de
   salvar.
5. **Segredo.** Igual à 0010:
   - a chave fica cifrada em `ai_credentials`, sem nenhuma policy para
     `authenticated`;
   - a resposta, a auditoria, o aviso e o log levam só o final da chave
     (`key_hint`);
   - a leitura para o portal é a `ia_chave_propria(_org_id)` (0051).
6. **Auditoria e aviso.**
   - Cadastrar, trocar e remover vão para `ai_credential_events` (quem, quando,
     fornecedor, final da chave). Owner/admin leem; ninguém grava pela API.
   - Cada ação avisa os superadmins (notificação in-app e e-mail, se
     aceitarem).
   - As ações do superadmin continuam em `platform_admin_audit_log`.
7. **Revogação pelo suporte.** O superadmin continua podendo revogar pela
   `admin-ai`. A credencial guarda a origem da revogação (`revoked_origin`:
   `cliente`, `suporte` ou `troca`). O cliente vê "revogada pelo suporte" e
   pode cadastrar outra.
8. **Chave cadastrada pelo suporte.** O owner/admin pode trocá-la ou
   removê-la. A chave é da organização, não de quem cadastrou; a troca fica
   auditada e os superadmins são avisados.
9. **Falha da chave própria.** Continua a regra da 0010: não cai na chave da
   plataforma. O que muda é que, além dos superadmins, o owner/admin da
   organização também recebe o aviso, porque é ele quem corrige.

## Consequências

Positivas:

- O cliente passa a usar a própria conta no fornecedor sem chamado ao suporte.
- A chave continua sem caminho de leitura para o portal; só muda quem pede a
  gravação.

Negativas / pontos de atenção:

- **Mais chaves com problema.** Chave sem saldo ou inválida para a IA da
  organização até ser corrigida. A tela mostra o estado, e owner/admin e
  superadmins são avisados.
- **Superfície nova.** Uma Edge Function que recebe chave de fornecedor do
  cliente:
  - a chave não pode aparecer em log, em erro nem na resposta;
  - a organização tem de vir conferida pelo token;
  - teste de acesso em `ia-chave-propria_test.ts` e de banco em
    `supabase/tests/chave_ia_propria.sql`.
- **Custo de teste.** Cada "Testar" e cada "Salvar" faz uma chamada mínima ao
  fornecedor, paga pela conta do cliente.
- **Vídeo.** A regra "na análise de vídeo, só chave de fornecedor com vídeo"
  (BP-7, seção 7.4) fica para a classificação no servidor (BP-7.12).

## Relacionadas

- ADR-0010 (IA multi-fornecedor), ADR-0008 (superadmin), ADR-0007 (cobrança)
- BP-7 (análise de mídia da edição), BP-7.19
- `docs/runbooks/ia.md`, `supabase/migrations/SCHEMA_NOTES.md` (0051)
