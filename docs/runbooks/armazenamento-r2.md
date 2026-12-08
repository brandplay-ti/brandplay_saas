# Runbook — Armazenamento de mídia no Cloudflare R2

Feature BP-7 (análise de mídia da edição), decisões D2 e D10. Os vídeos e as
fotos do material da edição vão direto entre o navegador e o R2 por URL
pré-assinada, sem passar pela VPS. A URL é emitida pela Edge Function da
BP-7.05 (`midia-r2`, ADR-0015), que confere a permissão antes. O banco guarda a estrutura e o tamanho
real de cada objeto (`edition_media`, `edition_media_objects`, migration
0049).

Este runbook cobre o lado da Cloudflare (conta, buckets, CORS e chaves) e como
ligar o stack local a um bucket. É feito uma vez por ambiente, por quem
administra a conta. Criar a conta e cadastrar forma de pagamento é com o
usuário, não com o Claude.

Nada no código depende de uma conta específica: tudo o que muda de uma conta
da Cloudflare para outra são as quatro variáveis `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` e `R2_BUCKET`. Um dev com a própria
conta segue os passos 1 a 4 nela e depois a seção
[Local contra o R2 de verdade](#local-contra-o-r2-de-verdade).

## O que criar

| Ambiente    | Bucket                     | Origem do portal (CORS)         | Onde fica a chave                        |
| ----------- | -------------------------- | ------------------------------- | ---------------------------------------- |
| local       | `brandplay-midia-dev`      | `http://localhost:8080`         | `docker/supabase/.env.r2-dev` (fora do Git) |
| homologação | `brandplay-midia-hml`      | `https://teste.brandplay.com.br` | Dockploy, Compose do Supabase de hml     |
| produção    | `brandplay-midia-prd`      | `https://brandplay.com.br`      | Dockploy, Compose do Supabase de produção |

Um bucket e uma chave por ambiente. A chave de um ambiente nunca abre o bucket
de outro, e o material de teste nunca se mistura com o de cliente. Dentro do
bucket, a hierarquia é o caminho do objeto, montado pelo banco:
`<organizacao>/<projeto>/<edicao>/<midia>/<variante>` (D10). Não crie um bucket
por cliente: o isolamento é feito pela Edge Function e pela RLS.

## Passo a passo

### 1. Conta e R2

1. Crie ou use a conta da Cloudflare da empresa (não uma conta pessoal).
2. **R2 Object Storage** → ative o R2. A Cloudflare pede forma de pagamento
   mesmo dentro da faixa grátis.
3. Anote o **Account ID**: na página inicial do R2 (**R2 Object Storage →
   Overview**), no quadro **Account Details** à direita. São 32 caracteres
   hexadecimais. Ele entra no endereço da API:
   `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Não é segredo, mas fica
   no mesmo arquivo da chave.

### 2. Bucket (repita por ambiente)

**R2 → Create bucket**:

- Nome: o da tabela acima.
- Location: **Automatic** com a dica **Eastern North America (ENAM)**. Não há
  região no Brasil; a ENAM é a mais próxima em latência.
- Default storage class: **Standard**. A Infrequent Access fica para quando
  houver limite por plano (D3).

Depois de criar, em **Settings** do bucket:

- **Public access**: deixe **desligado**. Sem domínio `r2.dev` e sem domínio
  próprio: o bucket é privado e só abre por URL pré-assinada.
- **Object lifecycle rules**: confira se existe a regra de **abortar uploads
  multipart incompletos** (7 dias é suficiente). Ela só limpa envio
  interrompido que nunca terminou, não apaga material (D3 continua: sem
  política de limpeza de objetos).

### 3. CORS (repita por bucket)

**Settings → CORS policy**, com a origem do ambiente da tabela. É o endereço
do **portal** (`teste.brandplay.com.br`), não o da API do Supabase
(`db.teste...`): quem fala com o R2 pela URL assinada é o navegador.

```json
[
  {
    "AllowedOrigins": ["https://teste.brandplay.com.br"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["content-type", "content-length", "content-md5"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

- `ExposeHeaders: ["ETag"]` é obrigatório: no upload multipart, o navegador
  lê o ETag de cada parte e o devolve à Edge Function para concluir o envio.
  Sem ele, o envio sobe e não fecha.
- Uma origem por bucket, sem `*`. O bucket local só aceita
  `http://localhost:8080`, e os hospedados, só o domínio do próprio portal.
  No bucket de desenvolvimento, inclua também a origem em que o seu portal
  local roda se ela for outra (por exemplo `http://127.0.0.1:8080` ou a porta
  de um stack de validação); a origem precisa bater exatamente, com esquema e
  porta. O `testar-midia-r2.mjs` não precisa de CORS: ele não é um navegador.
- `DELETE` fica de fora: o navegador não apaga nada no bucket.

### 4. Chave da API (repita por ambiente)

Na página inicial do R2, quadro **Account Details** → **API Tokens: Manage**
(em algumas versões do painel: **Manage R2 API Tokens**) → **Create Account
API token**. O _Account API token_ pertence à conta e continua valendo se
quem o criou sair da equipe; o _User API token_ morre junto com o usuário.
Criar o de conta exige o papel **Super Administrator** na conta; sem ele, peça
a quem tem.

- Token name: `brandplay-<ambiente>` (`brandplay-dev`, `brandplay-hml`, ...).
- Permissions: **Object Read & Write**. Não use _Admin Read & Write_: ele cria
  e apaga buckets.
- Specify bucket(s): **Apply to specific buckets only** → só o bucket do
  ambiente.
- TTL: **Forever**, ou a data em que a chave será trocada.
- Client IP Address Filtering: deixe vazio. O navegador não usa a chave (usa a
  URL assinada), mas a Edge Function, sim, e o IP de saída da VPS pode mudar.

Ao clicar **Create API Token**, a tela mostra três valores, **uma única vez**:

| Na tela                         | Formato                       | Variável               |
| ------------------------------- | ----------------------------- | ---------------------- |
| **Token value**                 | texto longo, não hexadecimal  | não usado              |
| **Access Key ID**               | 32 caracteres hexadecimais    | `R2_ACCESS_KEY_ID`     |
| **Secret Access Key**           | 64 caracteres hexadecimais    | `R2_SECRET_ACCESS_KEY` |

O _Token value_ é para a API da Cloudflare, não para o S3: trocar ele pelo
Secret é o erro mais comum, e o `checar-env-r2.mjs` aponta. Copie os dois
valores direto para o lugar do passo 5 (ou para o arquivo local) antes de
fechar a tela. Se perder o Secret, apague o token e crie outro: ele não é
mostrado de novo.

### 5. Onde guardar

No Dockploy, no serviço **Compose do Supabase** do ambiente (o mesmo das
chaves do Stripe):

| Variável               | Valor                                 |
| ---------------------- | ------------------------------------- |
| `R2_ACCOUNT_ID`        | Account ID da conta                   |
| `R2_ACCESS_KEY_ID`     | Access Key ID da chave do ambiente    |
| `R2_SECRET_ACCESS_KEY` | Secret Access Key da chave do ambiente |
| `R2_BUCKET`            | nome do bucket do ambiente            |

`R2_ENDPOINT`, `R2_PUBLIC_ENDPOINT` e `R2_REGION` ficam **vazios** nos
ambientes hospedados: o endpoint sai do `R2_ACCOUNT_ID` e a região é `auto`.
Elas só existem para o MinIO local.

Depois de preencher, publique o Compose do Supabase do ambiente: as variáveis
entram no serviço `functions` e a Edge Function `midia-r2` passa a assinar.
Sem elas, a função responde 503 ("armazenamento de mídia não configurado").

Nunca:

- commitar a chave, colar em PR, issue, Plane ou conversa;
- usar o prefixo `VITE_`: a chave é só do servidor (RNF4);
- criar chave com acesso à conta inteira ou a todos os buckets;
- reaproveitar a chave de um ambiente em outro.

## Desenvolvimento local

Sem conta na Cloudflare, o MinIO local faz o papel do R2 (profile `midia` do
`docker-compose.local.yml`, ADR-0015):

1. `npm run supabase:chaves` gera, além dos segredos do Supabase, a senha do
   MinIO e as `R2_*` apontando para ele (`R2_ENDPOINT=http://minio:9000`,
   `R2_PUBLIC_ENDPOINT=http://localhost:9010`, `R2_REGION=us-east-1`, bucket
   `brandplay-midia-dev`). Num `.env` anterior, cole só essas linhas.
2. `npm run supabase:up`, depois `npm run supabase:midia`: sobe o MinIO
   (API na 9010, console na 9011) e cria o bucket.
3. Recrie o `functions` para ele ler as variáveis novas:
   `docker compose ... up -d --force-recreate functions`.

### Local contra o R2 de verdade

Para medir velocidade, retomada e custo reais (BP-7.01), o stack local pode
apontar para o bucket `brandplay-midia-dev` de qualquer conta. O `.env` local
não muda: as `R2_*` do R2 ficam num segundo arquivo, que o compose lê **por
cima** dele (o último `--env-file` vence).

1. Na sua conta da Cloudflare, faça os passos 1 a 4 para o bucket
   `brandplay-midia-dev` (CORS com a origem do seu portal local).
2. Copie o modelo e preencha com os seus valores:

   ```bash
   cp docker/supabase/.env.r2.example docker/supabase/.env.r2-dev
   ```

   O nome e a pasta importam: `docker/supabase/.env.r2-dev` é ignorado pelo
   Git (`.env.*`), e os scripts abaixo procuram por ele. Em qualquer outro
   lugar (por exemplo `supabase/env.r2-dev`, sem o ponto), o arquivo **não**
   está no `.gitignore` e pode ser commitado por engano.

   | Variável               | De onde vem                                      |
   | ---------------------- | ------------------------------------------------ |
   | `R2_ACCOUNT_ID`        | passo 1, item 3                                  |
   | `R2_ACCESS_KEY_ID`     | passo 4, _Access Key ID_                         |
   | `R2_SECRET_ACCESS_KEY` | passo 4, _Secret Access Key_ (não o _Token value_) |
   | `R2_BUCKET`            | `brandplay-midia-dev`                            |
   | `R2_ENDPOINT`          | **vazia**                                        |
   | `R2_PUBLIC_ENDPOINT`   | **vazia**                                        |
   | `R2_REGION`            | **vazia**                                        |

   As três últimas linhas têm de existir, vazias. Elas zeram os valores do
   MinIO que vêm do `.env`. Se faltarem, a função continua falando com o
   MinIO, agora com a chave da Cloudflare, e o envio falha com
   `InvalidAccessKeyId`. Sem aspas e sem espaço em volta do `=`.

3. Confira sem mostrar nenhum valor:

   ```bash
   npm run supabase:r2:checar
   ```

   Ele lê `docker/supabase/.env` e depois `docker/supabase/.env.r2-dev`, diz
   se o modo é _Cloudflare R2_ ou _MinIO local_ e aponta Account ID com
   tamanho errado, _Token value_ no lugar do Secret, aspas, as três vazias
   faltando e arquivo fora do `.gitignore`. Sai com erro se algo impede a
   assinatura.

4. Com o stack de pé (`npm run supabase:up`), troque o `functions` para o R2:

   ```bash
   npm run supabase:r2:usar
   ```

   Roda o verificador e recria só o `functions` com os dois arquivos. O MinIO
   pode continuar de pé; ele só deixa de ser usado.

5. Teste de ponta a ponta contra o bucket:

   ```bash
   npm run supabase:r2:testar
   ```

   É o mesmo roteiro da seção seguinte, com os dois arquivos. **Ele não
   esvazia o bucket**: apaga as linhas do banco, mas a `midia-r2` não tem ação
   de apagar objeto, e o arquivo enviado (~7 MiB por rodada) fica no R2. O E2E
   de envio deixa ~140 MiB por rodada. Depois de testar, apague pelo painel da
   Cloudflare o que estiver no bucket de dev.

6. Para voltar ao MinIO: `npm run supabase:r2:sair` (recria o `functions` só
   com o `.env`). Um `npm run supabase:up` comum também volta, porque o compose
   percebe a mudança de variáveis e recria o `functions`.

Outro dev, com outra conta, repete só os passos 1 a 3 com os valores dele: o
nome do bucket pode ser o mesmo (`brandplay-midia-dev`), já que nome de bucket
é por conta. Cada dev tem a própria chave; não se compartilha o
`.env.r2-dev`.

### Conferir o ambiente local

```bash
node supabase/tools/testar-midia-r2.mjs
```

`--env` pode vir mais de uma vez, na mesma ordem do compose (o
`supabase:r2:testar` passa `--env docker/supabase/.env --env
docker/supabase/.env.r2-dev`).

Com o seed aplicado, o roteiro cria um projeto de teste e faz um envio
multipart de verdade (2 partes), a retomada, a conclusão, a leitura e o
download. Confere que o tamanho gravado é o do armazenamento e que outra
organização, um financeiro (sem módulo) e uma mídia arquivada não recebem URL.
No fim apaga o que criou no banco (o objeto no armazenamento fica). Só roda
contra `localhost`: ele usa a service role
do `.env` local.

Os demais arquivos (contrato, proposta, patrocinador, entrega, checklist,
BrandTrack e marca, 0056) passam pela Edge Function `arquivos-r2`, com o mesmo
bucket, as mesmas variáveis `R2_*` e o mesmo CORS. O roteiro dela é o mesmo
molde, com os mesmos `--env` e `--api`:

```bash
npm run supabase:testar-arquivos
```

Ele envia um arquivo de patrocinador em 2 partes, lê, baixa, recusa um logo
da marca maior que o limite pelo tamanho real, aborta, exclui (a chave vai para
a fila de órfãos) e confere que um não membro, um financeiro e um comercial
só fazem o que a linha dona deixa. Confere também a leitura em lote
(`ler_varios`) e a referência `r2:<id>` gravada num documento do
patrocinador (0059): aceita para o próprio patrocinador, recusada (409) para
outro, e o arquivo apagado junto com o documento.

Desde a BP-54.11, contrato, documento e interação do patrocinador, anexo de
oportunidade, anexo da entrega e evidência do checklist sobem para o R2. A
coluna de caminho guarda `r2:<id>`; caminho antigo continua lido do
Supabase Storage até a migração (BP-54.15). Para saber de onde um arquivo vem,
veja o prefixo da coluna.

Desde a BP-54.12, os PDFs de contrato e de proposta também vão para o R2
(`contracts.pdf_path`, `proposals.pdf_path`), e só o último de cada um fica
guardado. Sem as `R2_*` no serviço `functions`, as duas funções de PDF
respondem 503 ("armazenamento não configurado"): configure o R2 do ambiente
antes de publicar.

Desde a BP-54.14, a mídia do BrandTrack e os quadros de evidência de vídeo
também vão para o R2 (área `brandtrack`, dono = projeto do BrandTrack). Mídia
antiga continua lida do bucket `brandtrack-media` até a migração.

Desde a BP-54.13 (ADR-0018), foto e vídeo do projeto, foto de ativo, logos
(organização, patrocinador, marca do BrandTrack) e peças do kit de marca vão
para o R2. O bucket continua **privado**: o media kit `/p/:slug` recebe as
URLs da Edge Function pública `media-kit`, e a `report-view` assina logos,
capa e galeria. Foto de projeto e de ativo sobe com as versões `miniatura`
(720 px) e `exibicao` (1.920 px), geradas no navegador; a página pública só
recebe as versões. As URLs de imagem são assinadas no início da hora, com
validade de 2 horas, e o objeto é gravado com
`Cache-Control: private, max-age=3600`. Os buckets antigos
(`property-media`, `asset-photos`, `sponsor-logos`, `org-logos`) seguem lidos
até a migração.

Para conferir num ambiente, com um projeto publicado que tenha foto nova:

```bash
curl -s -X POST <API>/functions/v1/media-kit -H "Content-Type: application/json" -d '{"slug":"<slug>"}'
curl -s -D - -o /dev/null "<uma url da resposta>" | grep -i cache-control
```

A resposta traz `galeria`, `ativos`, `patrocinadores` e `capa` com URLs do
bucket do ambiente; o `GET` deve devolver o `Cache-Control` acima (no MinIO
local já devolve; no R2 de verdade ainda não foi conferido, ver ADR-0018).
Projeto despublicado dá 404.

### Envio pelo navegador (E2E)

O envio da aba Material (BP-7.07) tem E2E próprio, que só roda com o MinIO de
pé e `E2E_MIDIA=1`:

```bash
E2E_MIDIA=1 E2E_SUPABASE_ANON_KEY=<ANON_KEY do .env> npm run test:e2e -- e2e/envio-de-midia.spec.ts
```

Ele envia um arquivo de 70 MiB (duas partes), confere o tamanho gravado no
banco, recarrega a página no meio de outro envio (aviso de saída) e retoma
com o mesmo arquivo sem reenviar a parte que já subiu. Com um vídeo de
verdade de 6 s (`e2e/fixtures/jogo-curto.mp4`), confere também o caminho do
navegador (BP-7.06, BP-7.08): o teste de capacidade manda processar nesta
máquina, a mídia fica `pronto` com análise, miniatura e sinais, e os sinais
gravados têm a troca de cena aos 3 s.

Para medir um vídeo longo (memória, OPFS e tempo), há o
`e2e/video-longo.spec.ts`, que só roda com `E2E_VIDEO_LONGO=<arquivo>`
(procedimento em `docs/runbooks/bancada-de-video.md`). Se o Node recusar
conexão em `localhost` (ECONNRESET), use `127.0.0.1` em `E2E_SUPABASE_URL` e
em `VITE_PUBLIC_SUPABASE_URL`.

## Limites e custos

Conferidos em 2026-11-30 nas páginas oficiais da Cloudflare
([preços](https://developers.cloudflare.com/r2/pricing/),
[limites](https://developers.cloudflare.com/r2/platform/limits/),
[classes](https://developers.cloudflare.com/r2/buckets/storage-classes/)).
Confira de novo antes de mudar de plano ou de classe.

| | Standard | Infrequent Access |
| --- | --- | --- |
| Armazenamento | US$ 0,015 por GB-mês | US$ 0,01 por GB-mês |
| Classe A (por milhão) | US$ 4,50 | US$ 9,00 |
| Classe B (por milhão) | US$ 0,36 | US$ 0,90 |
| Leitura de dados | sem custo | US$ 0,01 por GB |
| Download (egress) | sem custo | sem custo |
| Faixa grátis por mês | 10 GB, 1 milhão de A, 10 milhões de B | **nenhuma** |
| Permanência mínima | nenhuma | **30 dias** (cobrados mesmo se apagar antes) |

- **Classe A**: `CreateMultipartUpload`, cada `UploadPart`, `ListParts`,
  `CompleteMultipartUpload`, `PutObject` e `ListObjects`. **Classe B**:
  `GetObject` e `HeadObject`. Sem custo: `DeleteObject` e
  `AbortMultipartUpload`. Pedido recusado na autenticação não é cobrado.
- Uma edição de 60 GB em partes de 64 MiB dá ~940 partes, ou seja, ~940
  operações classe A (US$ 0,004), mais ~US$ 0,90 por mês de armazenamento
  Standard. O custo é dominado pelo armazenamento, não pelas operações.
- A Infrequent Access só compensa para material que fica parado por meses: a
  leitura é cobrada por GB, e cada análise ou download de vídeo lê tudo.
  Lifecycle passa de Standard para IA, mas não volta. Fica para quando houver
  limite por plano (D3).
- Objeto de até 5 TiB. Parte de até 5 GiB, até 10.000 partes. O mínimo de
  5 MiB por parte (menos a última) é o do S3: a página da Cloudflare não diz
  qual é, e o spike só usou partes de 5 MiB ou mais.
- Escrita concorrente na **mesma chave**: 1 por segundo (acima disso, 429).
  Partes do mesmo multipart não contam como escrita na chave.
- Durabilidade declarada: 11 noves por ano, em todas as classes. A página de
  SLA da Cloudflare (`/r2-sla/`) respondeu 404, e as páginas de referência não
  dão um número de disponibilidade. Se o contrato com o cliente depender
  disso, peça o SLA à Cloudflare.
- URL pré-assinada funciona só pelo endereço da API
  (`<ACCOUNT_ID>.r2.cloudflarestorage.com`), não por domínio próprio, e não
  passa pelo cache da CDN.

## Spike contra o R2 de verdade (BP-7.01, 2026-11-30)

Bucket `brandplay-midia-dev`, chave Object Read & Write restrita a ele, a
partir de uma conexão residencial no Brasil.

**Direto na API S3**, com a assinatura do `_shared/s3.ts`:

- PUT, HEAD, GET e DELETE de objeto simples: ok.
- Multipart com partes de 64 MiB (320 MiB no total): **19,3 MiB/s de envio**,
  uma parte por vez. **Download a 58,4 MiB/s**, com o sha256 conferindo.
- Retomada: o envio parou na metade, o `ListParts` devolveu as partes já
  enviadas com o ETag e o envio terminou sem reenviar nada.
- `AbortMultipartUpload`: ok.
- Nesse ritmo, 60 GB levam por volta de 53 minutos com uma parte por vez. O
  navegador manda partes em paralelo, o que deve encurtar o tempo se a banda
  do usuário permitir. Decidimos não medir com um arquivo de 10 a 60 GB: o
  multipart e a retomada não mudam com o tamanho, e a estimativa acima basta.

**Pela Edge Function `midia-r2`**, num stack local isolado apontando para o
bucket (`testar-midia-r2.mjs`): todos os itens passaram ("TUDO OK"). Isso inclui URL
pré-assinada de envio multipart, tamanho gravado a partir do HEAD no R2, uso
de armazenamento, leitura e download com nome do arquivo, abort, recomeço, e
recusa para outra organização, para o financeiro e para mídia arquivada.

**Na conta da Cloudflare** (feito pelo painel; a chave da aplicação não lê
nem muda a configuração do bucket):

- Lifecycle: a regra "Abort incomplete multipart uploads after 7 days" está
  ativa no `brandplay-midia-dev`, conferida no painel.
- CORS do `brandplay-midia-dev` com a origem `http://localhost:8080`: o
  preflight responde 204 e o PUT expõe o `ETag`. Outras origens, inclusive
  `http://127.0.0.1:8080`, continuam recusadas, por isso abra o portal local
  por `localhost`.
- **Envio pelo navegador contra o R2**: o E2E `envio-de-midia.spec.ts`
  (chromium, `E2E_MIDIA=1`), com o portal em `localhost:8080` e o
  `functions` apontando para o bucket, passou nos 3 cenários: vídeo de 70 MiB
  em duas partes, foto com a versão de relatório e retomada depois de
  recarregar.
- **CORS em outro bucket**: para ver se está valendo, faça um preflight. Sem
  a política **ou com a origem fora dela**, o R2 responde 403 com a mesma
  mensagem, `CORS not configured for this bucket`, e o envio pelo navegador
  falha mesmo com a função assinando certo:

  ```bash
  curl -si -X OPTIONS -H "Origin: http://localhost:8080" \
    -H "Access-Control-Request-Method: PUT" \
    "https://<ACCOUNT_ID>.r2.cloudflarestorage.com/brandplay-midia-dev/x" | head -1
  ```

- Os buckets `brandplay-midia-hml` e `brandplay-midia-prd` foram criados em
  2026-12-01. A **restrição da chave** foi conferida com a chave de dev:
  PUT, GET e HEAD dão 200 no `-dev` e **403** no `-hml` e no `-prd`. A
  primeira chave de dev, criada com escopo "All buckets", abria os três
  buckets. Foi trocada e apagada.
- CORS conferido por preflight em 2026-12-01: o `-hml` libera só
  `https://teste.brandplay.com.br`, e o `-prd` só `https://brandplay.com.br`
  e `https://www.brandplay.com.br`, com `GET`, `PUT` e `HEAD`. `localhost`,
  o outro ambiente e uma origem qualquer recebem 403. O `ETag` exposto não
  aparece no preflight (só na resposta do PUT, que exige a chave do bucket);
  a política salva o inclui.
- **A origem é a do portal, não a da API.** A primeira política dos dois
  buckets usava `db.teste.brandplay.com.br` e `db.brandplay.com.br`, o
  endereço do Supabase. Quem envia as partes ao R2 e lê o `ETag` é o
  navegador, na página do portal; a `midia-r2` fala com o R2 de servidor para
  servidor, sem CORS.
- Falta conferir no painel o lifecycle do `-hml` e do `-prd` ("Abort
  incomplete multipart uploads after 7 days").

**Conferir a restrição de uma chave nova:** com a chave de um ambiente, um
PUT assinado em outro bucket tem de dar **403**. 404 quer dizer que o bucket
não existe, e 200 quer dizer que a chave não está restrita: troque-a na hora
(seção "Trocar uma chave"), porque ela abre o material dos outros ambientes.

## Backup

O bucket de produção é espelhado todo dia na VPS de backup, com uma chave
**Object Read only** só dele (ADR-0019). Criar essa chave, ligar o espelho e
restaurar objetos: `docs/runbooks/backup-r2.md`. Ao trocar a chave do espelho,
siga a seção abaixo trocando as `ESPELHO_R2_*` no Dockploy da VPS de backup.

## Trocar uma chave

1. Crie a chave nova (passo 4) para o mesmo bucket.
2. Troque `R2_ACCESS_KEY_ID` e `R2_SECRET_ACCESS_KEY` no Dockploy e publique
   o Compose do Supabase.
3. Confira um envio pelo portal e só então apague a chave antiga na
   Cloudflare.

URLs já emitidas com a chave antiga param de valer quando ela é apagada. Por
isso a troca é feita fora do horário de envio de material.

## Migração dos arquivos antigos do Storage (BP-54.15)

Os arquivos enviados antes das 0059–0062 saem dos buckets do Storage para o R2
pela Edge Function `migrar-storage-r2`, operada pelo
`supabase/tools/migrar-storage-r2.mjs`. Passo a passo, conferência e como
desfazer: [migracao-storage-r2.md](migracao-storage-r2.md).

## Limpeza de objetos órfãos (BP-7.20)

Excluir um projeto, uma edição ou uma organização apaga as linhas da mídia em
cascata, mas não o arquivo no R2. Desde a 0053, a chave do objeto entra na
fila `r2_orphan_objects` e sai do R2 **30 dias** depois. Mídia arquivada não
entra: o material do cliente fica (D3).

Como funciona: o job `limpar-r2-orfaos` do `pg_cron` roda todo dia às 04:30
UTC. Se houver item vencido, ele chama a Edge Function `limpar-r2-orfaos` pelo
`pg_net`, no endereço interno `http://functions:9000/limpar-r2-orfaos`, com o
token de `r2_limpeza_config`. O token é gerado pela própria migration, e não
há nada a configurar no Dockploy. A função cancela o item cuja chave voltou a
existir no banco (restore), aborta o multipart pendente e apaga o objeto.

Conferir num ambiente (SQL Editor do Studio, só leitura):

```sql
-- Fila: pendentes, vencidos, apagados, cancelados e com erro.
select count(*) filter (where purged_at is null and cancelled_at is null) as pendentes,
       count(*) filter (where purged_at is null and cancelled_at is null and purge_after <= now()) as vencidos,
       count(*) filter (where purged_at is not null) as apagados,
       count(*) filter (where cancelled_at is not null) as cancelados,
       count(*) filter (where attempts >= 5 and purged_at is null) as desistidos
  from public.r2_orphan_objects;

-- Últimas rodadas do job e respostas da função.
select d.start_time, d.status, d.return_message
  from cron.job_run_details d join cron.job j using (jobid)
 where j.jobname = 'limpar-r2-orfaos'
 order by d.start_time desc limit 10;
select created, status_code, content from net._http_response order by created desc limit 10;
```

Item com 5 tentativas sai da rodada e fica com o `last_error` (status do R2,
sem URL). Corrija a causa (chave do R2 trocada, bucket errado) e devolva o
item à fila:

```sql
update public.r2_orphan_objects set attempts = 0, last_error = null
 where purged_at is null and cancelled_at is null and attempts >= 5;
```

Para não esperar o dia seguinte, quem opera o banco roda
`select public.disparar_limpeza_r2();`. Ele só chama a função se houver item
vencido.

Órfãos de exclusões **anteriores** à 0053 não estão na fila: a limpeza não
varre o bucket. Apague-os pelo painel da Cloudflare.
