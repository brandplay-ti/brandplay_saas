# ADR-0018: Arquivos públicos servidos do R2 por URL pré-assinada

Status: Accepted (2026-12-06, implementada na BP-54.13)

Decide a D-C de `docs/architecture/plano-armazenamento-admin.md` (spike
BP-54.09). Complementa a [ADR-0017](0017-r2-como-armazenamento-unico.md) e
segue as regras de URL da [ADR-0015](0015-midia-da-edicao-no-cloudflare-r2.md).

## Contexto

Quatro buckets do Supabase Storage são públicos desde a 0007: `asset-photos`,
`property-media`, `sponsor-logos` e `org-logos`. Qualquer pessoa com o
endereço lê o arquivo, sem login e sem RLS (`/storage/v1/object/public/...`).
Com a ADR-0017 eles migram para o R2 (BP-54.13), e o bucket do R2 de cada
ambiente é privado: só abre por URL pré-assinada.

Quem usa esses arquivos hoje, levantado no código em 2026-12-01:

| Quem | Arquivos | Como |
|---|---|---|
| Media kit `/p/:slug` (`PublicMediaKit.tsx`), sem login | capa do projeto, galeria do projeto, foto de capa dos ativos, logos dos patrocinadores | `getPublicUrl` no navegador, com os caminhos lidos pelas policies `*_public_read` (0005) |
| Relatório `/r/:slug` (`report-view`) | logos da organização e dos patrocinadores, capa, fotos da galeria | URL pública montada pela função; fotos e capa redimensionadas pelo imgproxy (`/render/image`) |
| Telas internas (projetos, ativos, patrocinadores, seletor de organização, editor do relatório, portal do patrocinador) | os quatro buckets | `getPublicUrl`, algumas com `transform` do imgproxy |
| Edge Functions de PDF e BrandTrack | logos | `fetch` da URL pública, de servidor para servidor |

O que o modelo atual expõe e não deveria:

1. **Tudo que está nos quatro buckets é público**, não só o que a página
   pública mostra: foto de projeto não publicado, galeria de projeto
   despublicado, logo de patrocinador em negociação. O que protege é só o
   caminho ser difícil de adivinhar (tem `user_id` e `uuid`).
2. **Foto marcada com menores** (`property_media.contains_minors`, 0040) sai
   do relatório público, mas o arquivo continua aberto por URL. E a policy
   `property_media_public_read` não filtra essa coluna: o media kit mostra a
   foto.
3. Despublicar não revoga nada: quem guardou o endereço continua lendo.

As opções avaliadas para servir esses arquivos a partir do R2:

- **A. URL pré-assinada por função pública**, como a `report-view` já faz com
  as fotos da edição (0052). O bucket continua privado; uma Edge Function sem
  login recebe o slug, decide no banco o que é público e devolve URLs de
  leitura com validade curta.
- **B. Bucket público em domínio próprio, com cache da CDN.** Um segundo
  bucket por ambiente com acesso público, ligado a um domínio como
  `arquivos.brandplay.com.br`, e o navegador monta a URL a partir da chave.
- **C. Worker da Cloudflare na frente do bucket privado**, validando um token
  próprio e usando o cache da CDN.
- **D. Proxy pela Edge Function**, que lê do R2 e devolve os bytes.

## Comparação

| | A. URL assinada por função | B. Bucket público + domínio | C. Worker + cache | D. Proxy pela função |
|---|---|---|---|---|
| **Segurança** | Só sai URL do que o banco declara público na hora do pedido. Despublicar para de emitir URL; a já emitida vale no máximo 2 h | Tudo no bucket é público para sempre. Exige copiar o objeto entre buckets ao publicar e despublicar, ou aceitar que tudo da área "pública" vaza | Igual à A, se o token for curto | Igual à A |
| **Custo** | Classe B por leitura sem cache do navegador (US$ 0,36 por milhão, 10 milhões grátis por mês). Chamada da função na VPS, sem custo por chamada | Leitura servida pelo cache não conta como operação. Redimensionar pela Cloudflare (Image Transformations) é cobrado à parte | Workers: plano pago acima da faixa grátis | Banda e CPU da VPS em toda imagem |
| **Cache** | Do navegador, com assinatura em janela fixa (abaixo). Sem CDN: URL assinada do R2 só funciona pelo endereço da API (`<conta>.r2.cloudflarestorage.com`) | CDN e navegador, URL estável. Trocar o arquivo pede purge ou chave nova | CDN e navegador | O que a VPS conseguir; Traefik sem cache hoje |
| **CORS** | Nenhuma mudança: `<img>` não usa CORS, e a origem do portal já tem `GET` no bucket | Política própria no bucket público | No Worker | Na função |
| **Infraestrutura** | Nada novo: mesma chave, mesmo bucket, mesmo `_shared/s3.ts` | Bucket novo por ambiente e a zona DNS de `brandplay.com.br` na Cloudflare (domínio próprio em R2 exige a zona na mesma conta; o DNS de hoje, com registros `A` para a VPS, não está documentado na Cloudflare). O `r2.dev` tem limite de taxa e não é para produção | Wrangler e deploy fora do Dockploy e do CI, código em outro runtime | Nada novo |
| **Esforço** | Função pública e função SQL do conjunto público (molde da `report-view`), media kit chamando a função | Configuração na Cloudflare, cópia entre buckets no publicar/despublicar, purge | O da A, mais o Worker e o pipeline dele | Pequeno, mas contradiz a 0015 (nada de arquivo pela VPS) |

O volume não decide a escolha. Um media kit com 40 imagens e 10 mil visitas
por mês dá até 400 mil leituras sem nenhum cache, dentro da faixa grátis da
classe B. Preços conferidos em 2026-11-30 (`docs/runbooks/armazenamento-r2.md`).

## Decisão

Opção **A**. O bucket do R2 continua privado em todos os ambientes, sem
acesso público, sem `r2.dev` e sem domínio próprio. Nenhum arquivo do
cliente tem URL permanente.

1. **Página pública recebe URL por função pública.** O media kit passa a ler
   os arquivos por uma Edge Function sem login, no molde da `report-view`:
   - a entrada é só o slug, validado como o `slugValido` do relatório; slug
     inexistente e projeto não publicado dão a mesma resposta (404);
   - a lista de chaves sai de uma função SQL `SECURITY DEFINER`, executável
     só por `service_role`, que monta **o mesmo conjunto que a página mostra
     hoje**, e só ele: capa do projeto publicado, galeria dele, capa dos
     ativos alocados a ele, logos dos patrocinadores com contrato ativo ou
     vencendo, ou com cota vendida nele;
   - **nada marcado com menores** entra no conjunto, como no relatório
     público (D10 da 0040). Isso corrige o furo de hoje no media kit;
   - a função nunca aceita caminho, chave nem id de arquivo vindo do pedido.
     Ela assina só o que a função SQL devolveu;
   - a resposta tem um teto de itens, e a função grava no log transacional
     só o `code` (sem slug nem chave).

   O relatório (`report-view`) passa a assinar logos, capa e fotos da galeria
   do mesmo jeito que já assina as fotos da edição.

2. **Assinatura em janela fixa, para o navegador poder guardar.** A URL é
   assinada com o horário do início da hora corrente (UTC) e validade de 2
   horas (o `_shared/s3.ts` já aceita o `agora`). Quem pedir na mesma hora
   recebe a mesma URL, que vale pelo menos 1 hora a partir do pedido. O
   objeto é gravado com `Cache-Control: private, max-age=3600`, para o
   navegador reaproveitar a imagem enquanto a URL não muda. Nenhum cache
   compartilhado guarda arquivo de cliente.

3. **Tamanhos gerados no envio, não no pedido.** O imgproxy do stack só lê o
   Supabase Storage. Para o R2, a foto pública ganha as versões `miniatura`
   (720 px) e `exibicao` (1.920 px) no navegador, no envio, como a versão
   `relatorio` da mídia da edição (BP-7.09). A página escolhe a versão; o
   original não vai para a página pública. Logos são servidos como foram
   enviados. Arquivos que já existem ganham as versões na migração
   (BP-54.15).

4. **Telas internas usam a função dos membros.** Para membro da organização e
   portal do patrocinador, a URL sai da função de arquivos da BP-54.10 (a
   `midia-r2` generalizada), com a RLS da tabela dona lida com o token do
   usuário e a mesma janela fixa do item 2. Nenhuma tela interna monta URL a
   partir de caminho.

5. **Servidor lê direto do R2.** PDFs (`generate-*-pdf`), BrandTrack
   (`brandtrack-detect-image`, `brandtrack-report`) e a `report-view` leem o
   logo com a chave do servidor (URL de 5 minutos, `publica: false`), nunca
   por endereço público.

6. **CORS não muda.** `<img>` e `background-image` não fazem pedido CORS; a
   origem do portal já tem `GET` em cada bucket (runbook, passo 3).

As opções B, C e D ficam rejeitadas:

- **B** deixa público tudo o que entrar no bucket público, não só o que está
  publicado, e precisa de cópia entre buckets a cada publicação e
  despublicação. Também exige a zona DNS na Cloudflare.
- **C** dá o cache da CDN com o controle da A, mas põe um runtime e um deploy
  fora do Dockploy e do CI. Reavaliar se a latência ou o volume do media kit
  pedirem CDN.
- **D** volta a passar arquivo pela VPS, o que a 0015 evitou.

## Consequências

- O isolamento dos arquivos públicos passa a ser o mesmo dos dados: o que é
  público é decidido no banco a cada pedido, e despublicar um projeto encerra
  o acesso aos arquivos em até 2 horas.
- O media kit faz uma chamada a mais (a função) antes de mostrar as imagens,
  e cada imagem vem do R2 na ENAM, sem CDN no Brasil. O cache do navegador
  cobre a segunda visita na mesma hora.
- Link de imagem copiado da página para de funcionar em até 2 horas. Logo em
  e-mail ou em material externo precisa ir anexado ou embutido, nunca como
  link do R2.
- O redimensionamento sob demanda (`render/image`) acaba para esses arquivos.
  A tela que precisar de um tamanho novo precisa de uma versão nova, gerada no
  envio.
- A função pública é uma superfície nova sem login. Entra no `SECURITY.md`
  com a `report-view` e ganha teste como o `testar-midia-r2.mjs`: projeto não
  publicado, foto com menores, ativo de outro projeto e patrocinador sem
  contrato não recebem URL.
- A correção do filtro de menores vale para o arquivo (função SQL nova) e
  para a linha: a 0062 acrescenta `not contains_minors` à policy
  `property_media_public_read`, e o `anon` deixa de ver a foto marcada.

## Implementação (BP-54.13, migration 0062)

- Cada versão é uma linha própria de `stored_files` (`original_id`,
  `versao`), com chave própria `<org>/<área>/<dono>/<id>`: o MinIO não guarda
  um objeto e uma "pasta" com o mesmo nome, então a versão não fica embaixo
  da chave do original. Apagar o original apaga as versões (FK em cascata), e
  as chaves vão para a fila de órfãos. Só as áreas `projetos` e `ativos` têm
  versões.
- Áreas novas: `projetos` (galeria e capa do projeto), `ativos` (fotos do
  ativo) e `brandtrack_marcas` (logo da marca do BrandTrack). Logo de
  patrocinador e da organização e peças do kit de marca usam as áreas que já
  existiam (`patrocinadores`, `marca`).
- Função SQL `media_kit_arquivos(slug)` e Edge Function pública `media-kit`
  (item 1). A página nunca recebe caminho do banco: recebe as URLs prontas.
- A `arquivos-r2` assina leitura de imagem na janela fixa (item 2); download
  continua com URL de 1 hora a partir do pedido.
- PDFs, BrandTrack e `report-view` leem logo e foto do R2 pelo índice de
  `stored_files` da organização, conferindo área e dono (item 5).
- Caminho antigo do Storage continua com a URL pública do bucket até a
  migração dos arquivos (BP-54.15).

## A conferir na BP-54.13

Spike só documental: nada foi testado contra o R2 nesta decisão. Resultado
no stack local (MinIO), 2026-12-06:

- **`Cache-Control`**: o MinIO devolve no `GET` assinado o
  `Cache-Control: private, max-age=3600` gravado no envio (multipart e PUT
  único). A mesma URL volta em pedidos da mesma hora. **Falta conferir no R2
  de verdade** e medir o reaproveitamento pelo navegador: imagem de outra
  origem sem `Timing-Allow-Origin` não informa no navegador se veio do cache.
- **Tempo do media kit a partir do Brasil**: não medido; depende do R2 de
  verdade em homologação.
- **Virada da hora**: a URL é assinada no início da hora com validade de 2
  horas, e o teste `janela fixa` de `_shared/arquivos_publicos_test.ts`
  confere a data e a validade; a `report-view` aberta às hh:59 recebe URL que
  vale até hh+1:59.
- **Achado**: a página pública (`PublicMediaKit.tsx`) carrega a galeria do
  projeto e nunca a desenha, já em `origin/dev`. A função entrega as URLs; a
  galeria na página fica para uma demanda própria.
