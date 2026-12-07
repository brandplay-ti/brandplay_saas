# ADR-0022: Números das redes sociais no cadastro (API oficial por rede, TikTok manual)

Status: Accepted

Complementa a [ADR-0011](0011-relatorio-em-landing-page.md), que já descarta a
leitura de página como base para as métricas do relatório. Decisão de
2026-12-07, a partir do levantamento abaixo. Regra por rede:
`docs/business/redes-sociais.md`.

## Contexto

O cadastro de patrocinador e de projeto (`SponsorProfileFields`) busca
seguidores e posts de cada rede pela Edge Function `fetch-social-stats`, que
lia a página pública do perfil. Em HML, com o Desimpedidos como caso de teste,
YouTube e Instagram voltavam "sem dados públicos".

Levantamento de 2026-12-07, com a mesma busca da função (`buscarPagina`)
contra o Desimpedidos e um segundo perfil grande de cada rede:

| Rede | Página pública | API oficial para um perfil qualquer |
|---|---|---|
| YouTube | Lia, depois de ajuste: o cabeçalho do canal mudou de formato | **Sim**: YouTube Data API, `channels.list`, por chave (`YOUTUBE_API_KEY`) |
| X | Lia, depois de ajuste: os números saíram do JSON para um objeto JavaScript | Sim, paga por uso desde 02/2026 (cerca de US$ 0,01 por perfil, segundo fontes não oficiais) |
| LinkedIn | Lê seguidores (`og:description`) | Só pelo programa de parceiros (Community Management API), com aprovação |
| Instagram | **Não**: só a casca da tela de login | **Sim**: Business Discovery da Graph API, a partir de uma conta profissional da plataforma |
| Facebook | **Não**: `HTTP 400` para acesso automatizado | Sim, com o recurso Page Public Metadata Access (App Review e verificação da empresa) |
| TikTok | **Não**: desafio anti-robô (WAF) | **Não para uso comercial**: a Research API é só para pesquisa acadêmica; a Display API só entrega os números da própria conta que autoriza o app |

Onde a página bloqueia o acesso automatizado, contornar o bloqueio (outro
User-Agent, API interna não documentada) está fora de questão: é exatamente o
que a rede proíbe.

## Decisão

1. **YouTube pela API oficial.** `channels.list` com a `YOUTUBE_API_KEY` dos
   relatórios; a página fica como reserva para ambiente sem chave
   (`fetch-social-stats/youtube.ts`).
2. **X e LinkedIn continuam pela página**, com o leitor ajustado ao formato
   atual (`extrair.ts`). Se o X quebrar de novo, trocar pela API paga por uso.
3. **Instagram e Facebook por um app da Meta da BrandPlay.** Um app na Meta
   for Developers e uma conta profissional do Instagram da plataforma, ligada
   a uma Página do Facebook:
   - Instagram: `business_discovery.username(<usuario>){followers_count,media_count}`,
     com token de usuário com `instagram_basic`, `instagram_manage_insights` e
     `pages_read_engagement`. Só lê contas Empresa ou Criador; conta pessoal
     continua manual.
   - Facebook: Page Public Metadata Access, que exige App Review e
     verificação da empresa. Libera `fan_count`; se `followers_count` também
     vem, falta confirmar no Graph API Explorer.
   - O token fica só no ambiente das Edge Functions, como as demais chaves.
   Configurar o app é a demanda BP-77; até lá, as duas redes ficam manuais.
4. **TikTok é manual.** A tela avisa e não oferece "Atualizar números" para
   ele, e a função recusa o TikTok sem buscar a página. Revisitar se o TikTok
   abrir uma API comercial, ou se o produto passar a conectar a conta do
   patrocinador por OAuth (Display API, escopo `user.info.stats`).

## Consequências

- O YouTube deixa de depender do formato da página nos ambientes com chave.
- Sem o app da Meta, Instagram e Facebook seguem manuais; a tela continua
  oferecendo a busca e informa "sem dados públicos" quando ela falha.
- X e LinkedIn seguem frágeis: a próxima mudança de página volta a quebrar a
  leitura, e a leitura de página segue contrária aos termos dessas redes
  (ADR-0011). Os testes de `extrair_test.ts` guardam o formato de cada uma.
- Ponto em aberto, fora desta decisão: a busca grava o **total** de posts do
  perfil num campo que a tela chama de "Posts/mês".

## Alternativas descartadas

- **Contornar o bloqueio de Instagram, Facebook e TikTok** (User-Agent de
  robô de busca, API interna do Instagram, resolver o desafio do TikTok):
  viola os termos e quebra sem aviso.
- **Serviços terceiros de coleta**: leem as mesmas páginas por nós, com os
  mesmos problemas de termos, mais um fornecedor e um custo por consulta.
- **OAuth de cada patrocinador no TikTok agora**: tela de conexão, revisão do
  app e renovação de token para um número que o usuário digita em segundos.

## Fontes

- [Meta: IG User Business Discovery](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery)
- [Meta: Page Public Metadata Access](https://developers.facebook.com/docs/features-reference/page-public-metadata-access)
- [Meta: Graph API, objeto Page](https://developers.facebook.com/docs/graph-api/reference/page/)
- [TikTok Research API: elegibilidade (TokConnect)](https://tokconnect.com/guides/tiktok-research-api/)
- [TikTok API 2026: acesso e escopos (Phyllo)](https://www.getphyllo.com/post/introduction-to-tiktok-api)
- [X API: introdução](https://docs.x.com/x-api/introduction)
- [Preços da X API em 2026 (Postproxy)](https://postproxy.dev/blog/x-api-pricing-2026/)
- [LinkedIn: Organization Network Size](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-network-size?view=li-lms-2026-09)
