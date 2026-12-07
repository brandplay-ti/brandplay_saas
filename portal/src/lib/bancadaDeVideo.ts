// Bancada de medição de vídeo no navegador (BP-7.02, D5, D14, seção 7.1).
//
// Mede, com o arquivo do próprio usuário e sem enviar nada a lugar nenhum:
//   - o que o arquivo é (conteiner, codec, resolução, taxa, duração);
//   - se este navegador decodifica o vídeo, e se com aceleração;
//   - a velocidade de decodificação (alguns segundos do arquivo);
//   - a velocidade para gerar a versão de análise (480p H.264, D5).
//
// O arquivo é lido em partes (`BlobSource`): um vídeo de 40 GB não vai para
// a memória. O Mediabunny entra por import dinâmico, só nesta tela.
//
// O resultado é de spike: alimenta a calibração do teste de capacidade
// (BP-7.06) e a estimativa do que vai para o plano B (BP-7.18).

import { destinoDoArquivo, fatorDeVelocidade, limitePorVez, tempoEstimado, type Destino } from "@/lib/capacidadeDeVideo";
import { LADO_DA_ANALISE, tamanhoDaAnalise } from "@/lib/processamentoNoNavegador";

export type InfoDaMaquina = {
  navegador: string;
  nucleos: number | null;
  memoriaGb: number | null;
  cotaDeDiscoBytes: number | null;
  webcodecs: boolean;
};

export type InfoDoArquivo = {
  nome: string;
  tamanhoBytes: number;
  conteiner: string;
  duracaoSegundos: number;
  video: {
    codec: string | null;
    codecCompleto: string | null;
    largura: number;
    altura: number;
    quadrosPorSegundo: number | null;
    taxaBitsVideo: number | null;
    hdr: boolean;
  } | null;
  audio: { codec: string | null; canais: number; taxaAmostragem: number } | null;
  decodificavel: boolean;
  /** `MediaCapabilities.powerEfficient`: indício de decodificação por hardware. */
  aceleradoPorHardware: boolean | null;
  /** Por que o navegador não leu o arquivo (contêiner desconhecido, arquivo corrompido). */
  erroDeLeitura?: string;
};

/** Arquivo que o navegador nem abre: é resultado da bancada (vai para o plano B), não falha. */
export function arquivoNaoLido(arquivo: File, erro: unknown): InfoDoArquivo {
  return {
    nome: arquivo.name,
    tamanhoBytes: arquivo.size,
    conteiner: "não reconhecido",
    duracaoSegundos: 0,
    video: null,
    audio: null,
    decodificavel: false,
    aceleradoPorHardware: null,
    erroDeLeitura: String((erro as Error)?.message ?? erro).slice(0, 200),
  };
}

export type Medicao = {
  segundosDeVideo: number;
  segundosGastos: number;
  fator: number;
  quadros?: number;
  bytesGerados?: number;
  erro?: string;
};

export type ResultadoDaBancada = {
  versao: 1;
  medidoEm: string;
  maquina: InfoDaMaquina;
  arquivo: InfoDoArquivo;
  decodificacao: Medicao | null;
  versaoDeAnalise: Medicao | null;
  /** Bytes que esta máquina processa em 2 h (D5c), pela versão de análise. */
  limitePorVezBytes: number;
  tempoEstimadoSegundos: number | null;
  destino: Destino;
};

/** Segundos medidos por padrão: ~10 s do próprio arquivo (seção 7.1.1). */
export const SEGUNDOS_DE_AMOSTRA = 10;

type NavegadorComMemoria = Navigator & { deviceMemory?: number };

export async function infoDaMaquina(): Promise<InfoDaMaquina> {
  const nav = navigator as NavegadorComMemoria;
  let cota: number | null = null;
  try {
    cota = (await navigator.storage?.estimate?.())?.quota ?? null;
  } catch {
    cota = null;
  }
  return {
    navegador: nav.userAgent,
    nucleos: nav.hardwareConcurrency ?? null,
    memoriaGb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
    cotaDeDiscoBytes: cota,
    webcodecs: typeof globalThis.VideoDecoder === "function",
  };
}

async function abrir(arquivo: File) {
  const mb = await import("mediabunny");
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(arquivo) });
  return { mb, input };
}

async function aceleracao(config: VideoDecoderConfig | null): Promise<boolean | null> {
  if (!config || !navigator.mediaCapabilities?.decodingInfo || !config.codedWidth || !config.codedHeight) return null;
  try {
    const info = await navigator.mediaCapabilities.decodingInfo({
      type: "media-source",
      video: {
        contentType: `video/mp4; codecs="${config.codec}"`,
        width: config.codedWidth,
        height: config.codedHeight,
        bitrate: 10_000_000,
        framerate: 30,
      },
    });
    return info.supported ? info.powerEfficient : null;
  } catch {
    return null;
  }
}

export async function inspecionarArquivo(arquivo: File): Promise<InfoDoArquivo> {
  const { input } = await abrir(arquivo);
  try {
    const [formato, duracao, video, audio] = await Promise.all([
      input.getFormat(),
      input.computeDuration(),
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);

    let infoVideo: InfoDoArquivo["video"] = null;
    let decodificavel = false;
    let acelerado: boolean | null = null;
    if (video) {
      const [codecCompleto, estatisticas, hdr, config] = await Promise.all([
        video.getCodecParameterString(),
        video.computePacketStats(200).catch(() => null),
        video.hasHighDynamicRange().catch(() => false),
        video.getDecoderConfig().catch(() => null),
      ]);
      decodificavel = await video.canDecode().catch(() => false);
      acelerado = decodificavel ? await aceleracao(config) : null;
      infoVideo = {
        codec: video.codec,
        codecCompleto,
        largura: video.displayWidth,
        altura: video.displayHeight,
        quadrosPorSegundo: estatisticas ? Math.round(estatisticas.averagePacketRate * 100) / 100 : null,
        taxaBitsVideo: estatisticas ? Math.round(estatisticas.averageBitrate) : null,
        hdr,
      };
    }

    return {
      nome: arquivo.name,
      tamanhoBytes: arquivo.size,
      conteiner: formato.name,
      duracaoSegundos: duracao,
      video: infoVideo,
      audio: audio ? { codec: audio.codec, canais: audio.numberOfChannels, taxaAmostragem: audio.sampleRate } : null,
      decodificavel,
      aceleradoPorHardware: acelerado,
    };
  } finally {
    input.dispose();
  }
}

/** Trecho medido: do meio do arquivo, para fugir da abertura (costuma ser tela preta). */
export function trechoDeAmostra(duracao: number, segundos = SEGUNDOS_DE_AMOSTRA): { inicio: number; fim: number } {
  if (!(duracao > 0)) return { inicio: 0, fim: 0 };
  const tamanho = Math.min(segundos, duracao);
  const inicio = Math.max(0, Math.min(duracao / 2, duracao - tamanho));
  return { inicio, fim: inicio + tamanho };
}

/** Decodifica o trecho e conta os quadros: mede só a leitura e a decodificação. */
export async function medirDecodificacao(arquivo: File, duracao: number, segundos = SEGUNDOS_DE_AMOSTRA): Promise<Medicao> {
  const { mb, input } = await abrir(arquivo);
  const { inicio, fim } = trechoDeAmostra(duracao, segundos);
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) return { segundosDeVideo: 0, segundosGastos: 0, fator: 0, erro: "sem faixa de vídeo" };
    const sink = new mb.VideoSampleSink(video);
    let quadros = 0;
    const t0 = performance.now();
    for await (const amostra of sink.samples(inicio, fim)) {
      quadros++;
      amostra.close();
    }
    const gastos = (performance.now() - t0) / 1000;
    return { segundosDeVideo: fim - inicio, segundosGastos: gastos, fator: fatorDeVelocidade(fim - inicio, gastos), quadros };
  } catch (e) {
    return { segundosDeVideo: fim - inicio, segundosGastos: 0, fator: 0, erro: String((e as Error)?.message ?? e).slice(0, 200) };
  } finally {
    input.dispose();
  }
}

/** Mesmo tamanho da versão de análise de verdade (`tamanhoDaAnalise`), para a medição valer. */
async function tamanhoDaTrilha(input: { getPrimaryVideoTrack(): Promise<{ displayWidth: number; displayHeight: number } | null> }) {
  const trilha = await input.getPrimaryVideoTrack();
  return trilha ? tamanhoDaAnalise(trilha.displayWidth, trilha.displayHeight) : { height: LADO_DA_ANALISE };
}

/**
 * Gera a versão de análise (480p, H.264, sem áudio) do trecho e mede o tempo.
 * É a etapa mais pesada do processamento no navegador (D5), por isso é ela
 * que dá o limite por vez.
 */
export async function medirVersaoDeAnalise(arquivo: File, duracao: number, segundos = SEGUNDOS_DE_AMOSTRA): Promise<Medicao> {
  const { mb, input } = await abrir(arquivo);
  const { inicio, fim } = trechoDeAmostra(duracao, segundos);
  try {
    const target = new mb.BufferTarget();
    const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target });
    const conversao = await mb.Conversion.init({
      input,
      output,
      tracks: "primary",
      trim: { start: inicio, end: fim },
      video: { ...(await tamanhoDaTrilha(input)), fit: "contain", codec: "avc", bitrate: mb.QUALITY_LOW, forceTranscode: true },
      audio: { discard: true },
      showWarnings: false,
    });
    if (!conversao.isValid) {
      const motivo = conversao.discardedTracks.map((d) => d.reason).join(", ") || "conversão inválida";
      return { segundosDeVideo: fim - inicio, segundosGastos: 0, fator: 0, erro: motivo };
    }
    const t0 = performance.now();
    await conversao.execute();
    const gastos = (performance.now() - t0) / 1000;
    return {
      segundosDeVideo: fim - inicio,
      segundosGastos: gastos,
      fator: fatorDeVelocidade(fim - inicio, gastos),
      bytesGerados: target.buffer?.byteLength ?? 0,
    };
  } catch (e) {
    return { segundosDeVideo: fim - inicio, segundosGastos: 0, fator: 0, erro: String((e as Error)?.message ?? e).slice(0, 200) };
  } finally {
    input.dispose();
  }
}

/** Mede um arquivo de ponta a ponta. `aoAvancar` recebe a etapa em curso. */
export async function medirArquivo(arquivo: File, aoAvancar?: (etapa: string) => void): Promise<ResultadoDaBancada> {
  aoAvancar?.("Lendo o arquivo");
  const [maquina, info] = await Promise.all([
    infoDaMaquina(),
    inspecionarArquivo(arquivo).catch((e: unknown) => arquivoNaoLido(arquivo, e)),
  ]);

  let decodificacao: Medicao | null = null;
  let versaoDeAnalise: Medicao | null = null;
  if (info.decodificavel && info.duracaoSegundos > 0) {
    aoAvancar?.("Medindo a decodificação");
    decodificacao = await medirDecodificacao(arquivo, info.duracaoSegundos);
    aoAvancar?.("Gerando a versão de análise");
    versaoDeAnalise = await medirVersaoDeAnalise(arquivo, info.duracaoSegundos);
  }

  const fator = versaoDeAnalise?.fator ?? 0;
  const bytesPorSegundo = info.duracaoSegundos > 0 ? info.tamanhoBytes / info.duracaoSegundos : 0;
  const limite = limitePorVez(bytesPorSegundo, fator);

  return {
    versao: 1,
    medidoEm: new Date().toISOString(),
    maquina,
    arquivo: info,
    decodificacao,
    versaoDeAnalise,
    limitePorVezBytes: limite,
    tempoEstimadoSegundos: tempoEstimado(info.duracaoSegundos, fator),
    destino: destinoDoArquivo(
      { decodificavel: info.decodificavel, codec: info.video?.codec ?? null, altura: info.video?.altura ?? 0, tamanhoBytes: info.tamanhoBytes },
      { memoriaGb: maquina.memoriaGb, limiteBytes: limite },
    ),
  };
}
