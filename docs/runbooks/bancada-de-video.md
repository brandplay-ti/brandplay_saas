# Bancada de vídeo (BP-7.02)

Ferramenta do spike de processamento no navegador (BP-7, D5, D14, seção 7.1).
Mede, na máquina de quem abre e com arquivos de exemplo dos clientes:

- o que o arquivo é: contêiner, codec, resolução, quadros por segundo, taxa e
  duração;
- se o navegador decodifica o vídeo, e se provavelmente com aceleração por
  hardware (`MediaCapabilities.powerEfficient`);
- a velocidade de decodificação, com 10 s do meio do arquivo;
- a velocidade para gerar a versão de análise (480p, H.264, sem áudio), que é
  a etapa mais pesada e por isso dá o limite por vez;
- o limite por vez desta máquina (velocidade × 2 h, D5c) e para onde o
  arquivo iria: navegador ou plano B, pelas regras da seção 7.1.1
  (`portal/src/lib/capacidadeDeVideo.ts`).

O arquivo **nunca sai da máquina**: é lido em partes pelo navegador
([Mediabunny](https://mediabunny.dev), WebCodecs), sem upload. Um arquivo de
40 GB não vai inteiro para a memória.

## Onde fica

Portal → área da plataforma → **Bancada de vídeo** (`/admin/bancada-video`),
só para o superadmin. Funciona em qualquer ambiente: não lê nem grava nada no
banco.

## Como medir

1. Abra a bancada no navegador que o cliente usa (Chrome, Edge, Safari ou
   Firefox) e na máquina que se quer medir.
2. Em **Arquivos de vídeo**, escolha um ou mais arquivos de exemplo. Use o
   arquivo original da câmera, sem converter: a pergunta da D14 é justamente
   o que os clientes gravam.
3. **Medir**. Cada arquivo leva alguns segundos.
4. **Copiar resultado (JSON)** e guarde o JSON com o nome da máquina (ex.:
   `notebook-comum-chrome.json`). Ele tem tudo da tela, mais o navegador e os
   tempos brutos.

Para a BP-7.02, meça as mesmas amostras em três máquinas (notebook comum,
desktop, Mac) e, se possível, em mais de um navegador.

## Como ler

| Campo | O que quer dizer |
| --- | --- |
| Decodifica no navegador | "não" → o arquivo vai para o plano B (D5b). Contêiner "não reconhecido" (MXF, por exemplo) também. |
| Aceleração por hardware | "provável" quando o navegador diz que decodifica com eficiência de energia. É indício, não garantia. |
| Decodificação | Quantas vezes mais rápido que o tempo real a máquina só lê o vídeo. |
| Versão de análise (480p) | Quantas vezes mais rápido que o tempo real a máquina gera a versão de análise. É a que vale para o limite. |
| Limite por vez (2 h) | Quanto deste tipo de arquivo a máquina processa em 2 horas. |
| Navegador / Plano B | Para onde o arquivo iria pelas regras da seção 7.1.1. |

Memória: `navigator.deviceMemory` só existe no Chrome e no Edge, e vem
arredondada e com teto de 8 GB (16 GB em alguns). Safari e Firefox não
informam; nesses, só a velocidade decide.

## Primeira medição (2026-11-30)

Vídeos **sintéticos** gerados no próprio navegador (1080p, 30 fps, 20 s), num
Windows com 12 núcleos, no Chromium do app do Claude (Chrome 156):

| Codec | Decodificação | Versão de análise | Aceleração |
| --- | --- | --- | --- |
| H.264 (`avc1.640428`) | 22× | 2,5× | provável |
| HEVC (`hvc1.1.6.L120.B0`) | 20× | 2,5× | provável |
| VP9 | 14× | 2,4× | provável |
| AV1 | 19× | 2,5× | provável |
| arquivo `.mxf` inválido | não reconhecido | — | — |

Leitura com cuidado:

- Vídeo sintético comprime muito melhor que vídeo de câmera, e a taxa (1 a 5
  Mbps) é bem menor que a de uma câmera de evento (25 a 100 Mbps ou mais). O
  limite por vez em bytes sai, por isso, subestimado. Só as amostras reais
  respondem.
- A versão de análise ficou em ~2,5× para os quatro codecs, apesar de a
  decodificação variar de 14× a 22×. O gargalo parece ser a codificação H.264
  em 480p, não a leitura. Isso precisa ser confirmado com as amostras reais e
  em outras máquinas antes de calibrar a BP-7.06.
- **Revisto em 2026-12-08:** essa medição foi feita com o ícone do botão
  girando, e a animação deixa a versão de análise até 3× mais lenta (ver
  "Animação durante a medição"). Os ~2,5× desta tabela estão subestimados e
  precisam ser refeitos.

## Primeira pasta real de cliente (2026-12-06)

Levantamento em `docs/business/material-do-evento.md`: 688 vídeos, quase
todos `mp4` e `MOV` de celular (15 MB a ~700 MB), sem câmera profissional
(nenhum `mxf`, `braw`, `r3d` nem ProRes pelo nome). Só a listagem foi feita;
os arquivos ainda precisam passar pela bancada para confirmar o codec (o
iPhone grava em HEVC por padrão).

## Na tela de envio (BP-7.06, BP-7.08)

A medição da bancada roda também, sem a tela de admin, quando a pessoa escolhe
vídeos para enviar (`testeDeCapacidade.ts`, diálogo "Teste dos vídeos nesta
máquina"):

- cada vídeo é inspecionado e, para cada formato novo (contêiner, codec,
  resolução, quadros por segundo), mede ~10 s da versão de análise. A medição
  fica no `localStorage` (`brandplay:capacidade-video:v2`) por 30 dias e por
  navegador;
- o diálogo mostra onde cada vídeo será processado: nesta máquina (com o tempo
  estimado), no servidor (com o motivo de `MOTIVO_DO_PLANO_B`) ou no próximo
  envio, quando a soma passaria das 2 horas (`planejarEnvio`);
- os que ficam nesta máquina passam por `prepararVideo`
  (`processamentoNoNavegador.ts`) enquanto o original sobe: versão de análise
  (H.264 480p, sem áudio, gravada no OPFS), miniatura (JPEG 640 px) e sinais
  (JSON com as trocas de cena e a energia do áudio por segundo). As três sobem
  como variantes do mesmo objeto, na frente do original, que cede a vez e
  retoma de onde parou.

Conferido no navegador do app em 2026-12-07 com um H.264 720p de 6 s gerado
na hora (corte de cena aos 3 s, 2 s de silêncio): análise 854×480 `avc` sem
áudio, troca de cena em 3,0 s (intensidade 0,99), áudio em -90 dB nos 2
primeiros segundos e -9 dBFS depois.

### Vídeo real do cliente (2026-12-07)

`IMG_5958.mov` da pasta do cliente (`docs/business/material-do-evento.md`),
baixado só para o teste e apagado depois. Navegador do app (Chrome 156,
Windows, 12 núcleos, 16 GB):

| | |
| --- | --- |
| Arquivo | QuickTime, 157 MB, 29 s, HEVC Main 10 HDR 2160×3840 (em pé), 30 fps, ~43 Mbps, AAC estéreo |
| Teste de capacidade | decodifica por hardware; 0,44× o tempo real; destino "nesta máquina"; ~65 s estimados; ~17 GB deste formato por envio; o próprio teste levou 23 s |
| Preparo completo | 65 s na primeira rodada, 43 s na segunda; pico de 62 MB de memória JS (o arquivo não vai para a memória) |
| Versão de análise | H.264 480×854, ~2,3 Mbps, 8 MB (20× menor que o original) |
| Miniatura | JPEG 640×1138, 67 KB, cores corretas (o HDR é convertido sem ficar lavado) |
| Sinais | uma troca de cena aos 28,5 s (a câmera vira para o chão, tomada única); energia do áudio entre -12 e -33 dBFS |

Achado corrigido: a versão de análise fixava a altura em 480, e o vídeo em pé
saía 270×480. Agora o lado menor fica em 480 (`tamanhoDaAnalise`), e a
bancada mede com o mesmo tamanho.

### Vídeo longo (2026-12-08)

Arquivo sintético gerado com o ffmpeg, fora do repositório: MP4, 1,5 GB,
40 min, H.264 1080p a 30 fps, ~5 Mbps, com mudança de cor a cada 45 s e o
volume do áudio alternando a cada 30 s. Medido pelo `e2e/video-longo.spec.ts`
(Chrome instalado, com janela, Windows com 12 núcleos e 16 GB), contra o stack
local com o MinIO:

| | |
| --- | --- |
| Teste de capacidade | 4 s; destino "nesta máquina"; estimativa de 7 min 24 s |
| Preparo até `pronto` | 6 min 31 s (o original de 1,5 GB subiu ao MinIO local no primeiro minuto) |
| Memória JS | entre 48 e 124 MB durante o preparo; pico de 291 MB no começo do envio da versão de análise (as partes de 64 MiB passam pela memória), e não cresce com a duração |
| OPFS | cresce até 68 MB (a versão de análise) e volta a 0 depois do envio |
| Versão de análise | 68 MB (22× menor que o original) |
| Miniatura e sinais | 14 KB e 16 KB; 53 trocas de cena (as 53 mudanças de cor) e 2.401 s de energia do áudio |

Para repetir com outro arquivo (um `IMG_####.MOV` real, por exemplo):

```bash
E2E_MIDIA=1 E2E_VIDEO_LONGO=/caminho/do/video.mp4 E2E_CANAL=chrome   E2E_SUPABASE_ANON_KEY=<ANON_KEY do .env>   npx playwright test e2e/video-longo.spec.ts --project=chromium --headed
```

A medição sai no terminal e no anexo `medicao.json` do teste.

### Animação durante a medição (2026-12-08)

Na primeira rodada do vídeo longo, o diálogo estimou **42 min** para um
preparo que levou 6 min 31 s. A medição de 10 s rodava com o ícone de
"Testando…" girando, e, na mesma página e no mesmo arquivo:

| Onde a medição rodou | Fator (vídeo / tempo) |
| --- | --- |
| Diálogo, com o ícone girando | 1,8× |
| Diálogo, com o ícone parado | 5,7× |
| Fora do diálogo, com e sem o diálogo aberto | 5,5× a 6,4× |
| Preparo inteiro do arquivo (análise, miniatura e sinais) | 6,1× |

A thread principal ficou ociosa durante a medição lenta: o gargalo é a GPU.
Uma animação contínua por cima do fundo do diálogo obriga o navegador a
redesenhar a tela a cada quadro, disputando a GPU com o codificador e com o
redimensionamento do vídeo. Por isso:

- nada anima no diálogo nem na bancada (`/admin/bancada-video`) enquanto a
  medição roda; um teste do `TesteDeCapacidade` falha se voltar a ter
  `animate-*`;
- as medições salvas antes da correção foram descartadas (chave
  `brandplay:capacidade-video:v2`);
- a tabela da primeira medição (2026-11-30) foi feita com o botão girando e
  precisa ser refeita.

## O que falta para fechar a BP-7.02

- Medir na bancada alguns arquivos da pasta real (`IMG_####.MOV` e um `mp4`
  de peça pronta), e amostras de outros clientes, se houver câmera
  profissional (D14).
- Medição nas três máquinas, com os JSONs guardados.
- Refazer os sintéticos de 2026-11-30, agora sem animação na bancada.
- ProRes e MXF: o Mediabunny lê ProRes em MOV (a decodificação depende do
  navegador ou de uma extensão em WASM, avaliada à parte) e não lê MXF. Com a
  bancada, isso fica medido em vez de suposto.
