# Spike de corte inteligente (BP-7.11)

Ferramenta local para medir o desenho **híbrido C → A** antes da BP-7.12:
os sinais do vídeo (troca de cena e energia do áudio, os mesmos do navegador)
escolhem os trechos candidatos (etapa C), e só eles vão ao modelo multimodal,
que dá as categorias da lista base D6 (etapa A). O desenho, os números e o que
falta medir estão em `docs/architecture/corte-inteligente.md`.

Nada aqui roda em homologação nem produção, nem fala com o banco. As regras
puras (trechos, pontuação, pedido ao modelo, conta do acerto) ficam em
`supabase/functions/_shared/corte/`, com teste em Deno, para a BP-7.12 usar
as mesmas.

## Pré-requisitos

- `ffmpeg` e `ffprobe` no `PATH`;
- `npm ci` na raiz (o `vite-node` vem com o Vitest do portal);
- para o passo 3, uma chave do Gemini em `AVALIAR_IA_GEMINI_KEY` no
  `docker/supabase/.env` (a mesma do `avaliar-ia`). A ferramenta nunca
  imprime nem grava a chave.

| Variável | Uso |
|---|---|
| `AVALIAR_IA_GEMINI_KEY` | Chave do Gemini (ou `AI_DEFAULT_API_KEY` com `AI_DEFAULT_PROVIDER=gemini`) |
| `CORTE_GEMINI_MODELO` | Modelo; sem ela, o de visão padrão da camada de IA |
| `CORTE_PRECO_ENTRADA_USD_POR_MTOK` | Preço do milhão de tokens de entrada, para o custo |
| `CORTE_PRECO_SAIDA_USD_POR_MTOK` | Preço do milhão de tokens de saída |

## Passos

Tudo sai em `supabase/tools/corte-inteligente/saida/<vídeo>/`, que o
`.gitignore` deixa fora do git: é vídeo de cliente. Apague a pasta no fim.

```bash
# Da raiz do repositório. P é a pasta de saída do vídeo.
P=supabase/tools/corte-inteligente/saida/<vídeo>

# 1. Versão de análise, sinais, trechos e a página de rótulo
npx vite-node supabase/tools/corte-inteligente/preparar.ts -- <video>

# 2. A equipe abre saida/indice.html (link para a página de cada vídeo) ou
#    "$P"/rotular.html, escolhe o mesmo vídeo no computador (ele não sai da
#    máquina; se o original HEVC não tocar, o analise.mp4 da pasta), marca as
#    categorias de cada trecho e baixa o CSV para a pasta do vídeo.

# 3. Classificação pelo modelo (retoma de onde parou)
npx vite-node supabase/tools/corte-inteligente/classificar.ts -- "$P" --esporte futebol --marcas "Marca A,Marca B"
npx vite-node supabase/tools/corte-inteligente/classificar.ts -- "$P" --todos       # todos os trechos
npx vite-node supabase/tools/corte-inteligente/classificar.ts -- "$P" --sem-audio   # sem o som

# 4. Relatório por classificação: relatorio-*.md na pasta
npx vite-node supabase/tools/corte-inteligente/avaliar.ts -- "$P"
# Vários vídeos de uma edição, somados (relatório em saida/):
npx vite-node supabase/tools/corte-inteligente/avaliar.ts -- supabase/tools/corte-inteligente/saida/IMG_*
```

Com `--todos`, o relatório traz dois cenários: só os candidatos dos sinais
(o híbrido) e todos os trechos. Assim dá para separar o que o filtro perdeu do
que o modelo errou. `--limite N` faz só N chamadas, para testar.

## Diferenças em relação ao produto

- Quem decodifica é o ffmpeg, não o WebCodecs do navegador; o algoritmo dos
  sinais é o mesmo (`portal/src/lib/sinaisDeVideo.ts`).
- A versão de análise aqui leva áudio (AAC mono), para medir o modelo com e
  sem som. A do produto (BP-7.06) é sem áudio.
- O vídeo vai ao Gemini pela API nativa (`generateContent` com
  `inlineData`). A camada `_shared/ai` fala com o Gemini pelo endpoint
  compatível com a OpenAI, que só aceita imagem.
