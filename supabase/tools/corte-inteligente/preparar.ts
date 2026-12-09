// Passo 1 do spike (BP-7.11): versão de análise e sinais de um vídeo, com o
// mesmo algoritmo do navegador (`portal/src/lib/sinaisDeVideo.ts`), e os
// trechos que vão para o rótulo.
//
//   npx vite-node supabase/tools/corte-inteligente/preparar.ts -- <video>
//
// Saída em `saida/<nome>/`: analise.mp4, sinais.json, trechos.json e
// rotular.html (a página para rotular à mão).
//
// Diferenças conhecidas em relação ao navegador (registradas no relatório do
// spike): quem decodifica é o ffmpeg, não o WebCodecs; os quadros de cena são
// os do filtro `fps` do ffmpeg, a 64 px de largura como no navegador; e a
// versão de análise leva o áudio, para o spike medir o modelo com e sem som
// (a do produto é sem áudio).

import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  AMOSTRAS_POR_SEGUNDO,
  DetectorDeCena,
  EnergiaPorJanela,
  histogramaDeLuminancia,
  montarSinais,
} from "../../../portal/src/lib/sinaisDeVideo.ts";
import { pontuarTrechos, trechosDoVideo } from "../../functions/_shared/corte/candidatos.ts";
import { emBlocos, gravarJson, lerJson, pastaDoVideo, rodar, SAIDA, sondar } from "./comum.ts";
import { indiceDasPaginas, paginaDeRotulo } from "./pagina-de-rotulo.ts";

const LARGURA_DO_QUADRO_DE_CENA = 64;
const TAXA_DO_AUDIO = 16_000;

async function principal() {
  const video = process.argv.slice(2).find((a) => a !== "--");
  if (!video) throw new Error("Uso: preparar.ts -- <video>");
  const pasta = pastaDoVideo(video);
  const inicio = Date.now();
  const sonda = await sondar(video);
  console.log(`${path.basename(video)}: ${sonda.largura}x${sonda.altura}, ${Math.round(sonda.duracao)} s, áudio: ${sonda.temAudio ? "sim" : "não"}`);

  // Versão de análise: lado menor em 480, H.264, como o navegador gera.
  const escala = sonda.altura > sonda.largura ? "scale=480:-2" : "scale=-2:480";
  const analise = path.join(pasta, "analise.mp4");
  await rodar("ffmpeg", [
    "-y", "-v", "error", "-i", video, "-vf", escala, "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
    "-pix_fmt", "yuv420p", ...(sonda.temAudio ? ["-c:a", "aac", "-b:a", "64k", "-ac", "1"] : ["-an"]),
    "-movflags", "+faststart", analise,
  ]);
  const sondaDaAnalise = await sondar(analise);
  console.log(`versão de análise: ${sondaDaAnalise.largura}x${sondaDaAnalise.altura} (${Math.round((Date.now() - inicio) / 1000)} s)`);

  // Trocas de cena: quadros RGBA de 64 px de largura, 2 por segundo.
  const altura = Math.max(2, Math.round((LARGURA_DO_QUADRO_DE_CENA * sondaDaAnalise.altura) / sondaDaAnalise.largura / 2) * 2);
  const detector = new DetectorDeCena();
  let quadro = 0;
  await emBlocos(
    "ffmpeg",
    ["-v", "error", "-i", analise, "-vf", `fps=${AMOSTRAS_POR_SEGUNDO},scale=${LARGURA_DO_QUADRO_DE_CENA}:${altura}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
    LARGURA_DO_QUADRO_DE_CENA * altura * 4,
    (b) => detector.adicionar(quadro++ / AMOSTRAS_POR_SEGUNDO, histogramaDeLuminancia(b)),
  );

  // Energia do áudio por janela de 1 s, do original (como o navegador faz).
  let energia: number[] | null = null;
  if (sonda.temAudio) {
    const janelas = new EnergiaPorJanela(TAXA_DO_AUDIO);
    await emBlocos("ffmpeg", ["-v", "error", "-i", video, "-vn", "-ac", "1", "-ar", String(TAXA_DO_AUDIO), "-f", "f32le", "-"], 4 * 4096, (b) => {
      const copia = Buffer.from(b);
      janelas.adicionar(new Float32Array(copia.buffer, copia.byteOffset, Math.floor(copia.length / 4)));
    });
    energia = janelas.terminar();
  }

  const sinais = { ...montarSinais({ duracaoSegundos: sonda.duracao, trocas: detector.trocas, energia }), origem: "servidor" as const };
  gravarJson(path.join(pasta, "sinais.json"), sinais);

  const trechos = pontuarTrechos(sinais, trechosDoVideo(sinais)).map((t, i) => ({ id: `t${String(i + 1).padStart(3, "0")}`, ...t }));
  gravarJson(path.join(pasta, "trechos.json"), { video: path.basename(video), duracao: sonda.duracao, trechos });
  writeFileSync(path.join(pasta, "rotular.html"), paginaDeRotulo(path.basename(video), trechos));

  console.log(`${detector.trocas.length} trocas de cena, ${trechos.length} trechos, ${Math.round((Date.now() - inicio) / 1000)} s no total`);
  console.log(`rotular: ${path.join(pasta, "rotular.html")}`);

  // Índice de todos os vídeos já preparados, para a equipe abrir de um lugar só.
  const videos = readdirSync(SAIDA)
    .filter((p) => existsSync(path.join(SAIDA, p, "trechos.json")))
    .map((p) => {
      const t = lerJson<{ video: string; duracao: number; trechos: unknown[] }>(path.join(SAIDA, p, "trechos.json"));
      return { pasta: p, video: t.video, duracao: t.duracao, trechos: t.trechos.length };
    });
  writeFileSync(path.join(SAIDA, "indice.html"), indiceDasPaginas(videos));
}

principal().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
