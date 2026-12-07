# ADR-0020: Nomes no armazenamento do /admin só com sessão de suporte

Status: Accepted (2026-12-06, decisão D-B aprovada pelo usuário)

Revisa o escopo da [ADR-0008](0008-superadmin-da-plataforma.md). Decide a
D-B de `docs/architecture/plano-armazenamento-admin.md` (BP-54.17).

## Contexto

A ADR-0008 dá à equipe da plataforma (superadmin e, desde a 0046, suporte) só
cadastro, cobrança e **contagens** de cada cliente, nunca dado de domínio. O
armazenamento no `/admin` (BP-54.02–05, 0055) seguiu essa regra: projeto e
edição aparecem por número ("Projeto 3 › Edição 3.2") e o arquivo pelo id
curto. Isso basta para ver quem ocupa espaço, mas não para atender o cliente:
"o vídeo da final sumiu", "qual pasta está pesando". Também deixava de fora o
filtro por pasta e os envios por usuário, que só fazem sentido com nome.

Nome de projeto, pasta e arquivo é dado de domínio do cliente, e o envio por
usuário é dado pessoal. A sessão de suporte da 0035 já existe para a equipe
ver uma organização como admin, por prazo curto, com motivo e auditoria.

## Decisão

1. **Nomes só com sessão de suporte vigente naquela organização.** Uma função
   nova, `admin_armazenamento_nomes(org, media_ids)` (0063), devolve nome de
   projeto e edição, nome e projeto de cada pasta, nome dos arquivos pedidos
   (até 200, a página da lista) e envios por usuário. Ela exige
   `platform_staff_require()` e `sessao_suporte_vigente(org)`: sessão aberta
   por quem chama, nessa organização, não encerrada, não expirada, por quem
   continua na equipe. Sem sessão, recusa com `42501` e hint
   `sessao_suporte_necessaria`.
2. **Cada leitura é auditada.** A função grava
   `armazenamento_nomes_lidos` em `platform_admin_audit_log`, com a
   organização, a sessão (`target_type = 'platform_support_session'`) e
   quantos nomes de arquivo foram lidos. A abertura da sessão já era auditada
   (0035).
3. **As métricas não mudam.** As funções da 0055 continuam sem nome. Sem
   sessão, a tela segue por número e id curto.
4. **Continua fora:** caminho e chave do objeto, URL, miniatura, legenda,
   etiqueta, mensagem de erro e e-mail. O envio por usuário leva o nome do
   perfil (`profiles.full_name`), nunca o e-mail.
5. **Abrir a sessão pela tela.** O detalhe do armazenamento oferece "Ver
   nomes", que abre a sessão da 0035 por 2 horas com motivo fixo ("Ver nomes
   no armazenamento do /admin"), depois de uma confirmação que diz o prazo, o
   acesso como admin e a auditoria. Se houver sessão aberta em outro cliente,
   a confirmação avisa que ela será encerrada (regra da 0035).
6. Vale para superadmin e suporte: os dois já abrem sessão de suporte (0046).

## Alternativas rejeitadas

- **Nomes para toda a equipe, sem sessão.** Abriria dado de domínio de todos
  os clientes a qualquer momento, sem motivo nem prazo, contra o princípio da
  ADR-0008.
- **Nomes por policy (`or is_platform_staff()`) nas tabelas de domínio.** É o
  atalho que a ADR-0008 proíbe; vazaria para toda tela e consulta.
- **Auditar só a abertura da sessão.** A sessão já dá acesso amplo como admin;
  registrar cada leitura dos nomes deixa claro o uso feito no `/admin`, que é
  a superfície nova. O custo é uma linha por página lida.

## Consequências

- O `/admin` mostra nomes só enquanto a sessão vale; ao expirar ou ser
  encerrada, a próxima leitura é recusada e a tela volta aos números.
- A auditoria ganha uma linha por leitura de nomes. A tela guarda o resultado
  por 10 minutos e não repete a consulta ao focar a janela.
- O filtro por pasta volta à lista de arquivos (só com sessão).
- Abrir a sessão pela tela dá à equipe, por 2 horas, o mesmo acesso de admin
  que o seletor de cliente dá: não é um acesso só aos nomes.

## Relacionados

ADR-0008 (superadmin), ADR-0017 (R2 como armazenamento único), migrations
0035 (sessão de suporte), 0046 (perfil suporte), 0055 (métricas) e 0063.
