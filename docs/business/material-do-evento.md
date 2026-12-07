# Material de um evento: o que o cliente guarda hoje (BP-7, D14)

Levantamento de uma pasta real de cliente, compartilhada pelo Google Drive
em 2026-12-06: a pasta de um campeonato de futebol amador (projeto) na
edição 2026. Serve de amostra para a D14 (formatos dos clientes) e para o
desenho da mídia da edição. A pasta foi listada (nome, tipo, pasta); só um
vídeo foi baixado, para a medição abaixo, e apagado depois. Os tamanhos vêm de
amostras abertas no Drive.

## Números

| | Quantidade |
| --- | --- |
| Pastas | 3.190 (até 12 níveis; 122 vazias) |
| Arquivos | 7.332 |
| Imagens (`png` 3.000, `jpg`/`jpeg` 2.505, `webp`, `avif`, `svg`) | ~5.520 |
| Vídeos (`mp4` 580, `mov` 108) | 688 |
| Arquivos de design (`psd` 351, `ai` 52, `psb`, `cdr`, `eps`) | ~410 |
| Documentos (`pdf` 360, `docx` 156, `xlsx` 73, `pptx`, `txt`, `md`) | ~600 |
| Fontes (`ttf`, `otf`), `zip`, atalhos e temporários (`lnk`, `tmp`) | ~50 |
| Documentos nativos do Google (sem extensão) | 68 |

Pastas de primeiro nível: material de apoio, planejamento, apresentação,
atendimento, site, marketing de conteúdo, tempo real (uma pasta por semana de
jogos), evento (congresso, abertura, final) e ativação.

## O que isso diz sobre os formatos (D14)

- **Não há material de câmera profissional.** Nenhum `mxf`, `braw`, `r3d` nem
  ProRes identificável pelo nome. O vídeo bruto é de celular: `IMG_####.MOV`
  (iPhone) e `.MP4`, de 15 MB a ~700 MB por arquivo.
- **A maior parte do vídeo é peça pronta**, não bruto: vídeos de patrocinador
  para o telão e o LED de campo (3 a 210 MB), gols da rodada, stories e
  vinhetas, em `mp4`.
- **Imagem domina em quantidade**, e em `png` mais do que em `jpg`: artes,
  placares e cartelas, não só foto.
- Consequência para a BP-7.06/7.08 e a BP-7.18: com este cliente, quase tudo
  é H.264 ou HEVC de celular, em arquivos pequenos. O caminho do navegador
  cobre a maior parte, e o processamento em GPU (BP-7.10) vira exceção.
  **Confirmado em 2026-12-07** com um `IMG_####.MOV` da pasta (157 MB):
  HEVC Main 10 com HDR (`hvc1.2.4.L150`), 4K **em pé** (2160×3840), 30 fps,
  ~43 Mbps, 29 s, áudio AAC estéreo. O Chrome 156 no Windows decodificou por
  hardware e o arquivo foi processado no navegador. No Chrome/Edge o HEVC
  continua dependendo do hardware, e o Firefox não decodifica HEVC: nesses
  casos o vídeo vai para o servidor. Detalhes em
  `docs/runbooks/bancada-de-video.md`.
- O vídeo bruto de celular é **vertical**. A versão de análise fixa o lado
  menor em 480 (480×854), não a altura.
- Uma edição deste cliente tem bem menos que os 60 GB de referência da BP-7:
  são centenas de vídeos de dezenas a centenas de MB. O total não aparece no
  Drive sem baixar.

## Arquivos fixos do projeto repetidos na edição

O cliente copia os mesmos arquivos para várias pastas, porque o Drive não tem
o conceito de "arquivo do projeto que vale para todas as edições":

- logos dos times aparecem de 4 a 9 vezes (material de apoio, transmissão,
  briefings, artes de tempo real);
- logos de patrocinador, taça e logo da competição, de 4 a 5 vezes;
- modelos de arte (placar, "começou", "fim de jogo") com dezenas a centenas
  de cópias de nomes iguais, uma por jogo;
- o mesmo documento de planejamento em cada uma das 15 pastas de semana;
- vídeos de patrocinador repetidos entre congresso, telão e transmissão.

Pelo nome, 305 arquivos de nome distintivo se repetem em duas ou mais pastas
de primeiro e segundo nível. O número de cópias idênticas de fato não dá para
medir sem o hash do arquivo.

**Direção para o produto:** o projeto raiz guarda o acervo fixo (logos,
modelos, vídeos institucionais de patrocinador, manual de marca), e cada
edição vê esse acervo sem copiá-lo. O modelo já permite mídia no projeto raiz
(`0049`, decisão 1), mas a tela abre só a edição e não mostra o acervo do
projeto. Também ficam de fora da mídia da edição hoje os tipos que o cliente
mais usa além de foto e vídeo: `psd`, `ai`, `pdf` e documentos. Isso entra
como item próprio na BP-7 (acervo do projeto), não nesta mudança.

## Estrutura que o cliente usa

As pastas seguem o calendário do evento (semana 1, semana 2, ..., oitavas,
final) e o tipo de entrega (briefing, entrega, publicação por mês). Isso
confirma a D12: subpastas livres criadas pelo usuário, sem estrutura imposta.
