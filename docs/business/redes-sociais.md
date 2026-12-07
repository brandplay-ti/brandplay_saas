# Redes sociais no cadastro

Vale para o cadastro de patrocinador e de projeto (bloco "Redes sociais" do
`SponsorProfileFields`). Decisão e levantamento: [ADR-0022](../adr/0022-numeros-das-redes-sociais-no-cadastro.md).
Métricas de posts do relatório são outra coisa: `docs/business/relatorios.md`.

## O que a busca automática traz

Ao colar a URL do perfil (ou em "Atualizar números"), a plataforma tenta
preencher seguidores e posts. O usuário sempre pode corrigir à mão, e o número
digitado vale até a próxima busca daquela rede.

| Rede | Busca automática | Origem | O que vem |
|---|---|---|---|
| YouTube | Sim | API oficial, com `YOUTUBE_API_KEY` no ambiente; sem a chave, a página do canal | Inscritos e vídeos. Canal com inscritos ocultos: só vídeos |
| X | Sim | Página do perfil | Seguidores e posts |
| LinkedIn | Sim | Página da empresa | Seguidores |
| Instagram | Não, por enquanto | Aguarda o app da Meta (BP-77) | — |
| Facebook | Não, por enquanto | Aguarda o app da Meta, com App Review (BP-77) | — |
| TikTok | **Não** | Sem API para uso comercial | — |

Instagram e Facebook continuam com o botão de busca: ela falha e a tela pede
o preenchimento manual. Quando o app da Meta estiver ativo, o Instagram só
traz números de contas **Empresa ou Criador**; conta pessoal fica manual.

## TikTok

O TikTok não oferece consulta dos números de um perfil qualquer para uso
comercial, e a página pública bloqueia acesso automatizado. A tela mostra o
aviso "O TikTok não oferece consulta pública desses números. Por enquanto,
preencha manualmente." e não tem o botão de atualizar para ele. A Edge
Function também recusa o TikTok sem acessar a rede.

## Ponto em aberto

A busca grava o **total** de posts (ou vídeos) do perfil, mas o campo na tela
se chama "Posts/mês" e o painel do patrocinador soma esse campo como volume
mensal. Falta decidir se o campo passa a ser "Posts" (total) ou se a busca
deixa de preenchê-lo.
