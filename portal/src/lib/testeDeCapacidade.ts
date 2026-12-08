// Teste de capacidade antes do envio (BP-7.06, D5a, D5c, RF13, seção 7.1.1).
//
// Para cada vídeo escolhido: o que ele é, se o navegador decodifica e quanto
// tempo esta máquina leva para gerar a versão de análise, medido com ~10 s do
// próprio arquivo. A medição fica salva no navegador por formato (contêiner,
// codec, resolução) e por navegador, para não repetir a cada envio, e é
// refeita quando o formato muda (item 6 da seção 7.1.1).
//
// O resultado só orienta a tela (RNF5): não é regra de segurança nem de
// cobrança.

import {
  arquivoNaoLido,
  infoDaMaquina,
  inspecionarArquivo,
  medirVersaoDeAnalise,
  type InfoDaMaquina,
  type InfoDoArquivo,
} from "@/lib/bancadaDeVideo";
import { destinoDoArquivo, formatarDuracao, limitePorVez, tempoEstimado, type Destino } from "@/lib/capacidadeDeVideo";

// `:v2` (2026-12-08): as medições feitas com o ícone girando no diálogo
// saíram até 3× mais lentas que a máquina; as da chave anterior são apagadas.
export const CHAVE_DAS_MEDICOES = "brandplay:capacidade-video:v2";
export const CHAVES_ANTIGAS = ["brandplay:capacidade-video"];

/** Medição velha deixa de valer: a máquina e o navegador mudam. */
export const VALIDADE_DA_MEDICAO_DIAS = 30;

type MedicaoSalva = { fator: number; medidoEm: string };
type MedicoesSalvas = { navegador: string; porFormato: Record<string, MedicaoSalva> };

/** Formato do arquivo, para reaproveitar a medição: mesmo contêiner, codec, resolução e quadros por segundo. */
export function assinaturaDoFormato(info: InfoDoArquivo): string | null {
  if (!info.video || !info.decodificavel) return null;
  const qps = info.video.quadrosPorSegundo ? Math.round(info.video.quadrosPorSegundo) : 0;
  return [info.conteiner, info.video.codec ?? "?", `${info.video.largura}x${info.video.altura}`, qps].join("|");
}

/** Lê as medições salvas; descarta tudo se o navegador mudou ou o conteúdo estiver corrompido. */
export function lerMedicoes(bruto: string | null, navegador: string, agora = new Date()): Record<string, number> {
  if (!bruto) return {};
  try {
    const salvo = JSON.parse(bruto) as MedicoesSalvas;
    if (!salvo || salvo.navegador !== navegador || typeof salvo.porFormato !== "object" || !salvo.porFormato) return {};
    const limite = agora.getTime() - VALIDADE_DA_MEDICAO_DIAS * 86_400_000;
    const validas: Record<string, number> = {};
    for (const [formato, m] of Object.entries(salvo.porFormato)) {
      const quando = Date.parse(m?.medidoEm ?? "");
      if (typeof m?.fator === "number" && m.fator > 0 && Number.isFinite(m.fator) && quando >= limite) validas[formato] = m.fator;
    }
    return validas;
  } catch {
    return {};
  }
}

/** Acrescenta uma medição às salvas (as de outro navegador são descartadas). */
export function gravarMedicao(bruto: string | null, navegador: string, formato: string, fator: number, agora = new Date()): string {
  let porFormato: Record<string, MedicaoSalva> = {};
  try {
    const salvo = bruto ? (JSON.parse(bruto) as MedicoesSalvas) : null;
    if (salvo?.navegador === navegador && salvo.porFormato && typeof salvo.porFormato === "object") porFormato = salvo.porFormato;
  } catch {
    porFormato = {};
  }
  porFormato[formato] = { fator, medidoEm: agora.toISOString() };
  return JSON.stringify({ navegador, porFormato } satisfies MedicoesSalvas);
}

function lerDoNavegador(): string | null {
  try {
    return localStorage.getItem(CHAVE_DAS_MEDICOES);
  } catch {
    return null;
  }
}

function gravarNoNavegador(valor: string) {
  try {
    for (const antiga of CHAVES_ANTIGAS) localStorage.removeItem(antiga);
    localStorage.setItem(CHAVE_DAS_MEDICOES, valor);
  } catch {
    // Sem storage: mede de novo no próximo envio.
  }
}

export type ResultadoDoTeste = {
  info: InfoDoArquivo;
  /** Segundos de vídeo processados por segundo de relógio; 0 sem medição. */
  fator: number;
  destino: Destino;
  /** Tempo para preparar o arquivo nesta máquina, quando vai para o navegador. */
  segundosEstimados: number | null;
  /** Quanto deste tipo de arquivo a máquina processa em 2 horas. */
  limitePorVezBytes: number;
  /** A medição veio da salva (não mediu agora). */
  reaproveitado: boolean;
};

/** Testa um vídeo nesta máquina. Nunca lança: arquivo que não abre vai para o servidor. */
export async function testarVideo(arquivo: File, maquina?: InfoDaMaquina): Promise<ResultadoDoTeste> {
  const daMaquina = maquina ?? (await infoDaMaquina());
  const info = await inspecionarArquivo(arquivo).catch((e: unknown) => arquivoNaoLido(arquivo, e));
  const formato = assinaturaDoFormato(info);

  let fator = 0;
  let reaproveitado = false;
  if (formato && info.duracaoSegundos > 0) {
    const salvo = lerMedicoes(lerDoNavegador(), daMaquina.navegador)[formato];
    if (salvo) {
      fator = salvo;
      reaproveitado = true;
    } else {
      const medicao = await medirVersaoDeAnalise(arquivo, info.duracaoSegundos);
      fator = medicao.fator;
      if (fator > 0) gravarNoNavegador(gravarMedicao(lerDoNavegador(), daMaquina.navegador, formato, fator));
    }
  }

  const bytesPorSegundo = info.duracaoSegundos > 0 ? info.tamanhoBytes / info.duracaoSegundos : 0;
  const limite = limitePorVez(bytesPorSegundo, fator);
  const destino = destinoDoArquivo(
    { decodificavel: info.decodificavel, codec: info.video?.codec ?? null, altura: info.video?.altura ?? 0, tamanhoBytes: info.tamanhoBytes },
    { memoriaGb: daMaquina.memoriaGb, limiteBytes: limite },
  );
  return {
    info,
    fator,
    destino,
    segundosEstimados: destino.onde === "navegador" ? tempoEstimado(info.duracaoSegundos, fator) : null,
    limitePorVezBytes: limite,
    reaproveitado,
  };
}

const NOME_DO_CODEC: Record<string, string> = {
  avc: "H.264",
  hevc: "HEVC",
  prores: "ProRes",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
};

/** O que o vídeo é, em poucas palavras: "HEVC · 1080p · 2 min 30 s". */
export function descreverFormato(info: InfoDoArquivo): string {
  if (!info.video) return info.erroDeLeitura ? "Arquivo que o navegador não abre" : "Sem vídeo legível";
  const codec = info.video.codec ? (NOME_DO_CODEC[info.video.codec] ?? info.video.codec.toUpperCase()) : "Codec desconhecido";
  const altura = Math.min(info.video.altura, info.video.largura) || info.video.altura;
  return [codec, altura > 0 ? `${altura}p` : null, info.duracaoSegundos > 0 ? formatarDuracao(info.duracaoSegundos) : null]
    .filter(Boolean)
    .join(" · ");
}
