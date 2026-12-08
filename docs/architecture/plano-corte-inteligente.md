# Corte inteligente: spike do híbrido C → A (BP-7.11)

Spike que mede, antes da BP-7.12, se o desenho híbrido do corte inteligente
funciona com material real: os **sinais do vídeo** (etapa C, baratos, já
gerados no navegador pela BP-7.08) escolhem os trechos candidatos, e só eles
vão ao **modelo multimodal** (etapa A, caro), que dá as categorias da lista
base D6. Ferramenta: `supabase/tools/corte-inteligente/` (README lá).

Estado em 2026-12-08: **ferramenta pronta e testada com vídeo sintético;
nenhum número com material real ainda.** Falta o rótulo da equipe, a chave
do Gemini no `.env` local e um segundo esporte (ver "O que falta medir").

## Perguntas do spike

1. O filtro de sinais deixa passar o que importa? (cobertura do filtro: dos
   segundos que a equipe marcou como não descartáveis, quanto foi ao modelo)
2. O modelo acerta as categorias? (precisão, cobertura e F1 por categoria,
   contra o rótulo à mão)
3. Quanto custa e quanto demora por hora de vídeo, com e sem o filtro?
4. O áudio ajuda o modelo? (a versão de análise do produto é sem áudio)
5. A heurística serve para mais de um esporte?

## Desenho

```
vídeo ─► versão de análise (lado menor 480) + sinais (cena 2/s, energia 1 s)
            │
            ▼
        trechos do vídeo inteiro (corte nas trocas de cena, 4 a 30 s)
            │                                  │
            ▼                                  ▼
   pontuação dos sinais ─► candidatos     página de rótulo (equipe marca D6)
            │                                  │
            ▼                                  │
   Gemini: vídeo do trecho + pedido ──► categorias, nota, marcas, motivo
            │                                  │
            └──────────────► avaliação ◄───────┘
```

As regras puras ficam em `supabase/functions/_shared/corte/`, com teste em
Deno no CI, para a BP-7.12 usar as mesmas na Edge Function:

- `candidatos.ts` — trechos, pontuação e escolha dos candidatos;
- `categorias.ts` — lista D6, instrução do sistema, pedido, esquema da resposta
  e leitura tolerante da resposta;
- `avaliacao.ts` — acerto por categoria e cobertura do filtro.

### Trechos

O vídeo inteiro é dividido, sem buraco, nas trocas de cena válidas. Pedaço
menor que 4 s junta com o seguinte (o último, com o anterior); plano maior que
30 s é dividido em partes iguais. Todos os trechos vão ao rótulo, não só os
candidatos: sem isso não dá para medir o que o filtro perdeu.

### Pontuação (heurística inicial, a calibrar)

- **Pico de áudio relativo**: maior energia de janela de 1 s do trecho menos a
  mediana do vídeo, em desvios (MAD × 1,4826). A mediana e o desvio só usam
  janelas acima de −55 dBFS: silêncio (pausa, troca de arquivo) puxava a
  mediana para baixo e escondia o pico.
- **Densidade de cortes**: trocas de cena por minuto numa vizinhança de 5 s em
  volta do trecho. Como o trecho é cortado nas trocas, contar só as de dentro
  dava sempre zero.
- Pontuação = 0,75 × min(1, pico / 4) + 0,25 × min(1, cortes / 20); sem
  áudio, só os cortes.
- **Provável descartável**: nenhuma troca de cena dentro e energia média até
  −55 dBFS. Não vai ao modelo.
- **Candidatos**: maiores pontuações até 40% da duração, mais todo trecho com
  pico ≥ 3 desvios, mesmo além dos 40%.

### Pedido ao modelo

Instrução fixa em português (versão 1): mais de uma categoria por trecho,
`descartavel` sozinha, nota de 0 a 100, marcas só as que aparecem (até 20,
sem inventar), motivo em uma frase, qualidade técnica, e nunca estimar idade
de pessoa. Resposta em JSON com esquema; resposta fora do esquema ou sem
categoria válida conta como "não marcou nada".

## Achados até aqui

- **O vídeo não passa pela camada de IA atual.** A `_shared/ai` fala com o
  Gemini pelo endpoint compatível com a OpenAI, que aceita imagem, não vídeo.
  O spike usa a API nativa (`generateContent` com o trecho em `inlineData`).
  A BP-7.12 precisa de um caminho de vídeo na camada (provavelmente só
  Gemini) ou de mandar quadros como imagem, o que perde o áudio e o
  movimento.
- **Trecho por chamada, não o vídeo inteiro.** O trecho recortado da versão
  de análise (H.264, 480p, até 30 s) tem poucos MB e cabe no pedido com
  `inlineData` (o tamanho de cada trecho fica registrado na classificação).
  O vídeo inteiro exigiria a API de arquivos do Gemini, com o vídeo do
  cliente guardado no Google.
- **A versão de análise do produto é sem áudio** (BP-7.06). Se o spike
  mostrar que o som muda o acerto (torcida, comemoração, entrevista), a
  versão precisa levar áudio mono de baixa taxa.
- **Preço não está no banco.** `ai_model_prices` é cadastrada pelo
  superadmin; o spike lê o preço do ambiente para não fixar valor no código.
- O material real do SCP 2026 é de celular, vertical, HEVC (1080p e 4K); a
  maior parte do vídeo da pasta é peça pronta (comercial de patrocinador,
  LED, publicação), não jogo (`docs/business/material-do-evento.md`). Peça
  pronta não é caso de corte. O bruto que existe está nos briefings: clipes
  curtos (12 a 64 s) de comemoração, jogo, torcida, vestiário e entrevista.
- **Clipe de celular é um plano só.** Nos 8 clipes da amostra houve uma
  troca de cena no total: o trecho sai só do teto de 30 s, e a troca de cena
  quase não ajuda a cortar nem a pontuar. No bruto de celular, quem separa os
  momentos é o áudio e o próprio arquivo (cada clipe já é um momento). O
  spike mede se trechos de até 30 s são finos o bastante; se não, a BP-7.12
  precisa cortar por pico de áudio ou por janela menor.

## Patente US 11,025,985

Levantamento para dar ciência ao negócio, **não é parecer jurídico**: antes
de vender fora do Brasil, a análise de liberdade de operação tem de ser feita
por advogado de patentes.

- Título: *Audio processing for detecting occurrences of crowd noise in
  sporting event television programming*. Titular: Stats LLC (Stats Perform),
  vinda da Thuuz. Prioridade 2018-06-05, concedida em 2021-06-01, ativa, com
  expiração prevista em 2039-05-23 (dados do Google Patents).
- O que a reivindicação 1 protege, em resumo: transformar o áudio do evento em
  **espectrograma**, achar **picos de magnitude espectral numa janela
  deslizante de tempo × frequência**, tirar a média desses picos como
  indicador de empolgação da torcida, e marcar os destaques pelo tempo dos
  indicadores. As dependentes agrupam indicadores vizinhos acima de um limiar
  em eventos (magnitude, tempo, duração) e filtram por espaçamento, duração e
  magnitude mínima.
- Família: EP, JP, CN, AU e PCT. **Não aparece pedido no Brasil.** Há também
  um pedido derivado sobre "explosões curtas de som" (US 11,264,048) que
  precisa entrar na mesma análise.
- O nosso filtro, hoje, é diferente no ponto central da reivindicação: usa a
  energia RMS do sinal inteiro em janelas de 1 s, no tempo, sem espectrograma
  nem janela de frequência, comparada à mediana do próprio vídeo, e combina
  com troca de cena. Mesmo assim, o objetivo (achar o momento de torcida pelo
  áudio para marcar destaque) é o mesmo.
- Consequência para a BP-7.12: **não evoluir o filtro para análise espectral
  da torcida** (banda de frequência, picos no espectrograma) sem essa análise
  jurídica, e registrar qualquer mudança no filtro neste documento.

## O que falta medir

- [ ] Rótulo da equipe na amostra do SCP 2026 (futebol): 8 clipes de
      celular dos briefings, 5 min 11 s, 14 trechos (`IMG_0114`, `3353`,
      `5958`, `6187`, `7318`, `7499`, `9018`, `9978`), escolhidos pela
      miniatura para cobrir as categorias.
- [ ] Um segundo esporte, antes de fechar o spike (decisão do usuário em
      2026-12-08: começar só com o SCP 2026).
- [ ] Chave do Gemini em `AVALIAR_IA_GEMINI_KEY` no `docker/supabase/.env`
      local e o preço do modelo no ambiente.
- [ ] Rodar com e sem filtro (`--todos`) e com e sem áudio (`--sem-audio`);
      anotar aqui a tabela por categoria, a cobertura do filtro, o custo e o
      tempo por hora de vídeo.
- [ ] Calibrar pesos, limiares e a fração de 40% com o resultado.
- [ ] Decidir com os números: híbrido, só modelo ou só sinais na BP-7.12.
