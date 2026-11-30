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

## O que falta para fechar a BP-7.02

- Amostras reais dos clientes (D14): câmera, codec, resolução, taxa e
  tamanho. Sem elas, a proporção que vai para o plano B não tem como ser
  estimada.
- Medição nas três máquinas, com os JSONs guardados.
- ProRes e MXF: o Mediabunny lê ProRes em MOV (a decodificação depende do
  navegador ou de uma extensão em WASM, avaliada à parte) e não lê MXF. Com a
  bancada, isso fica medido em vez de suposto.
