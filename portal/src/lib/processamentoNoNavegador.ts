// Processamento do vídeo na máquina do cliente (BP-7.08, D5, RF3, RNF1,
// RNF6): gera, a partir do original e sem enviá-lo a lugar nenhum,
//   - a versão de análise (480p, H.264, sem áudio), que vai para a IA;
//   - a miniatura (JPEG, 640 px de largura);
//   - os sinais (trocas de cena e energia do áudio, `sinaisDeVideo.ts`).
//
// O arquivo é lido em partes (Mediabunny, WebCodecs): um vídeo de dezenas de
// GB não vai para a memória. A versão de análise é gravada no armazenamento
// privado do navegador (OPFS) quando existe, para não ficar inteira na
// memória; sem ele, fica na memória (versão de análise é pequena: ~1 Mbps).
//
// Tudo que sai daqui é entrada não confiável para o servidor (RNF5): ele
// confere tipo e tamanho ao concluir o envio (`midia-r2`).

import {
  DetectorDeCena,
  EnergiaPorJanela,
  histogramaDeLuminancia,
  misturarEmMono,
  momentosDeAmostra,
  montarSinais,
} from "@/lib/sinaisDeVideo";

/** Lado menor da versão de análise, em pixels: "480p" (seção 7.1, D5). */
export const LADO_DA_ANALISE = 480;
export const LARGURA_DA_MINIATURA = 640;
const LARGURA_DO_QUADRO_DE_CENA = 64;
const PASTA_NO_NAVEGADOR = "brandplay-analise";

export type EtapaDoPreparo = "versao_de_analise" | "miniatura" | "cenas" | "audio";

export const ROTULO_DA_ETAPA: Record<EtapaDoPreparo, string> = {
  versao_de_analise: "Gerando a versão de análise",
  miniatura: "Gerando a miniatura",
  cenas: "Marcando as trocas de cena",
  audio: "Medindo a energia do áudio",
};

/** Fração do tempo total que cada etapa costuma levar, para uma barra só. */
const PESO: Record<EtapaDoPreparo, [inicio: number, fim: number]> = {
  versao_de_analise: [0, 0.75],
  miniatura: [0.75, 0.77],
  cenas: [0.77, 0.92],
  audio: [0.92, 1],
};

/** Progresso geral (0 a 1) a partir da etapa e do avanço dentro dela. */
export function progressoGeral(etapa: EtapaDoPreparo, dentro: number): number {
  const [ini, fim] = PESO[etapa];
  return ini + (fim - ini) * Math.min(1, Math.max(0, dentro));
}

/**
 * Tamanho da versão de análise: o lado menor fica em 480. Vídeo em pé, como o
 * de celular (2160×3840), sai 480×854; com a altura fixa em 480 ele sairia
 * 270×480, pequeno demais para ler marca e placa. As medidas são as de
 * exibição, já com a rotação do arquivo.
 */
export function tamanhoDaAnalise(largura: number, altura: number): { width: number } | { height: number } {
  return altura > largura ? { width: LADO_DA_ANALISE } : { height: LADO_DA_ANALISE };
}

/** Nome dos arquivos gerados: o do original sem extensão, com o sufixo da versão. */
export function nomeGerado(nomeOriginal: string, sufixo: string, extensao: string): string {
  const base = nomeOriginal.replace(/\.[^./\\]+$/, "") || "video";
  return `${base}.${sufixo}.${extensao}`;
}

/** Aviso do preparo que não deu certo: o vídeo não se perde, só o processamento muda de lugar. */
export const ERRO_DO_PREPARO =
  "Não foi possível processar este vídeo nesta máquina. O original sobe do mesmo jeito e o processamento fica com o servidor.";

export class PreparoCancelado extends Error {
  constructor() {
    super("Preparo cancelado.");
  }
}

export type VideoPreparado = { analise: File; miniatura: File | null; sinais: File };

type Opcoes = {
  /** Identifica o arquivo guardado no navegador (o id da mídia). */
  chave: string;
  sinal?: AbortSignal;
  aoProgresso?: (etapa: EtapaDoPreparo, geral: number) => void;
};

function conferirCancelamento(sinal?: AbortSignal) {
  if (sinal?.aborted) throw new PreparoCancelado();
}

async function pastaNoNavegador(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const raiz = await navigator.storage?.getDirectory?.();
    return raiz ? await raiz.getDirectoryHandle(PASTA_NO_NAVEGADOR, { create: true }) : null;
  } catch {
    return null;
  }
}

/** Nome do arquivo da versão de análise guardada no navegador. */
export const nomeGuardado = (chave: string) => `${chave}.mp4`;

/** Apaga a versão de análise guardada no navegador depois do envio (ou do cancelamento). */
export async function apagarVersaoGuardada(chave: string): Promise<void> {
  const pasta = await pastaNoNavegador();
  await pasta?.removeEntry(nomeGuardado(chave)).catch(() => undefined);
}

/**
 * Apaga as versões guardadas há mais de `idadeMs`: sobras de uma aba fechada
 * no meio do envio. Não apaga as recentes, que podem ser de outra aba aberta.
 */
export async function limparVersoesAntigas(idadeMs: number, agora = Date.now()): Promise<void> {
  const pasta = await pastaNoNavegador();
  if (!pasta) return;
  try {
    // `entries()` é assíncrono e não está no lib.dom de todas as versões do TS.
    const itens = (pasta as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
    for await (const [nome, item] of itens) {
      if (item.kind !== "file") continue;
      const arquivo = await (item as FileSystemFileHandle).getFile().catch(() => null);
      if (arquivo && agora - arquivo.lastModified > idadeMs) await pasta.removeEntry(nome).catch(() => undefined);
    }
  } catch {
    // Sem como listar: o navegador limpa a cota sozinho quando precisar.
  }
}

async function gerarVersaoDeAnalise(arquivo: File, opcoes: Opcoes): Promise<File> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(arquivo) });
  const pasta = await pastaNoNavegador();
  let handle: FileSystemFileHandle | null = null;
  let target: InstanceType<typeof mb.BufferTarget> | InstanceType<typeof mb.StreamTarget>;
  if (pasta && typeof FileSystemFileHandle !== "undefined" && "createWritable" in FileSystemFileHandle.prototype) {
    handle = await pasta.getFileHandle(nomeGuardado(opcoes.chave), { create: true });
    const escrita = await handle.createWritable();
    // O FileSystemWritableFileStream aceita `{ type: "write", position, data }`,
    // o mesmo formato dos pedaços do StreamTarget; o tipo do lib.dom é mais largo.
    target = new mb.StreamTarget(escrita as unknown as WritableStream<import("mediabunny").StreamTargetChunk>, { chunked: true });
  } else {
    target = new mb.BufferTarget();
  }
  try {
    const trilha = await input.getPrimaryVideoTrack();
    if (!trilha) throw new Error("O arquivo não tem vídeo.");
    const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target });
    const conversao = await mb.Conversion.init({
      input,
      output,
      tracks: "primary",
      video: {
        ...tamanhoDaAnalise(trilha.displayWidth, trilha.displayHeight),
        fit: "contain",
        codec: "avc",
        bitrate: mb.QUALITY_LOW,
        forceTranscode: true,
      },
      audio: { discard: true },
      showWarnings: false,
    });
    if (!conversao.isValid) {
      throw new Error(conversao.discardedTracks.map((d) => d.reason).join(", ") || "Formato que este navegador não converte.");
    }
    conversao.onProgress = (p) => opcoes.aoProgresso?.("versao_de_analise", progressoGeral("versao_de_analise", p));
    const cancelar = () => void conversao.cancel();
    opcoes.sinal?.addEventListener("abort", cancelar, { once: true });
    try {
      await conversao.execute();
    } finally {
      opcoes.sinal?.removeEventListener("abort", cancelar);
    }
    conferirCancelamento(opcoes.sinal);
    const nome = nomeGerado(arquivo.name, "analise", "mp4");
    if (handle) return new File([await handle.getFile()], nome, { type: "video/mp4" });
    const buffer = (target as InstanceType<typeof mb.BufferTarget>).buffer;
    if (!buffer) throw new Error("A versão de análise saiu vazia.");
    return new File([buffer], nome, { type: "video/mp4" });
  } catch (e) {
    if (opcoes.sinal?.aborted) throw new PreparoCancelado();
    throw e;
  } finally {
    input.dispose();
  }
}

type Quadro = { getContext(id: "2d", o?: { willReadFrequently?: boolean }): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null };

function telaDeLeitura(largura: number, altura: number): { tela: OffscreenCanvas | HTMLCanvasElement; ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D } {
  const tela: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(largura, altura) : Object.assign(document.createElement("canvas"), { width: largura, height: altura });
  const ctx = (tela as unknown as Quadro).getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas indisponível.");
  return { tela, ctx };
}

async function exportarJpeg(tela: OffscreenCanvas | HTMLCanvasElement): Promise<Blob | null> {
  if ("convertToBlob" in tela) return tela.convertToBlob({ type: "image/jpeg", quality: 0.8 }).catch(() => null);
  return new Promise((ok) => tela.toBlob(ok, "image/jpeg", 0.8));
}

/** Miniatura e trocas de cena, lidas da versão de análise (480p decodifica rápido). */
async function quadrosDaAnalise(analise: File, nomeOriginal: string, opcoes: Opcoes) {
  const mb = await import("mediabunny");
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(analise) });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error("A versão de análise não tem vídeo.");
    const duracao = await input.computeDuration();

    opcoes.aoProgresso?.("miniatura", progressoGeral("miniatura", 0));
    let miniatura: File | null = null;
    const quadro = await new mb.CanvasSink(video, { width: LARGURA_DA_MINIATURA }).getCanvas(duracao * 0.1).catch(() => null);
    if (quadro) {
      const { tela, ctx } = telaDeLeitura(quadro.canvas.width, quadro.canvas.height);
      ctx.drawImage(quadro.canvas, 0, 0);
      const blob = await exportarJpeg(tela);
      if (blob) miniatura = new File([blob], nomeGerado(nomeOriginal, "miniatura", "jpg"), { type: "image/jpeg" });
    }
    conferirCancelamento(opcoes.sinal);

    const detector = new DetectorDeCena();
    const sink = new mb.CanvasSink(video, { width: LARGURA_DO_QUADRO_DE_CENA });
    let leitura: ReturnType<typeof telaDeLeitura> | null = null;
    for await (const q of sink.canvasesAtTimestamps(momentosDeAmostra(duracao))) {
      conferirCancelamento(opcoes.sinal);
      if (!q) continue;
      leitura ??= telaDeLeitura(q.canvas.width, q.canvas.height);
      leitura.ctx.drawImage(q.canvas, 0, 0);
      const { data } = leitura.ctx.getImageData(0, 0, q.canvas.width, q.canvas.height);
      detector.adicionar(q.timestamp, histogramaDeLuminancia(data));
      opcoes.aoProgresso?.("cenas", progressoGeral("cenas", duracao > 0 ? q.timestamp / duracao : 1));
    }
    return { miniatura, trocas: detector.trocas, duracao };
  } finally {
    input.dispose();
  }
}

/** Energia do áudio do original, por segundo. `null` sem áudio ou sem decodificador. */
async function energiaDoAudio(original: File, opcoes: Opcoes): Promise<number[] | null> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(original) });
  try {
    const audio = await input.getPrimaryAudioTrack();
    if (!audio || !(await audio.canDecode().catch(() => false))) return null;
    const duracao = await input.computeDuration();
    const energia = new EnergiaPorJanela(audio.sampleRate);
    for await (const amostra of new mb.AudioSampleSink(audio).samples()) {
      try {
        conferirCancelamento(opcoes.sinal);
        const canais: Float32Array[] = [];
        for (let c = 0; c < amostra.numberOfChannels; c++) {
          const plano = new Float32Array(amostra.numberOfFrames);
          amostra.copyTo(plano, { planeIndex: c, format: "f32-planar" });
          canais.push(plano);
        }
        energia.adicionar(misturarEmMono(canais));
        opcoes.aoProgresso?.("audio", progressoGeral("audio", duracao > 0 ? amostra.timestamp / duracao : 1));
      } finally {
        amostra.close();
      }
    }
    return energia.terminar();
  } catch (e) {
    if (e instanceof PreparoCancelado) throw e;
    // Áudio que não decodifica não impede o resto: os sinais saem sem ele.
    return null;
  } finally {
    input.dispose();
  }
}

/**
 * Prepara um vídeo nesta máquina. Lança `PreparoCancelado` se o sinal for
 * abortado; qualquer outro erro quer dizer que o arquivo não se processa aqui
 * (vai para o servidor, BP-7.10).
 */
export async function prepararVideo(arquivo: File, opcoes: Opcoes): Promise<VideoPreparado> {
  opcoes.aoProgresso?.("versao_de_analise", 0);
  const analise = await gerarVersaoDeAnalise(arquivo, opcoes);
  const { miniatura, trocas, duracao } = await quadrosDaAnalise(analise, arquivo.name, opcoes);
  const energia = await energiaDoAudio(arquivo, opcoes);
  conferirCancelamento(opcoes.sinal);
  const sinais = montarSinais({ duracaoSegundos: duracao, trocas, energia });
  const json = new Blob([JSON.stringify(sinais)], { type: "application/json" });
  opcoes.aoProgresso?.("audio", 1);
  return { analise, miniatura, sinais: new File([json], nomeGerado(arquivo.name, "sinais", "json"), { type: "application/json" }) };
}
