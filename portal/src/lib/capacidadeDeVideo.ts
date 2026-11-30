// Regras do teste de capacidade da máquina (BP-7.02/7.06, D5a, D5c, seção
// 7.1.1 da BP-7). Funções puras: a medição no navegador fica em
// `bancadaDeVideo.ts`; aqui só a conta e a decisão.
//
// O resultado só orienta a tela (RNF5): não é regra de segurança nem de
// cobrança, e o servidor nunca confia nele.

/** D5c: o tamanho máximo por vez é o que a máquina processa em 2 horas. */
export const HORAS_POR_VEZ = 2;

/** Com RAM informada até este valor, 4K e ProRes vão para o plano B (7.1.1, item 2). */
export const RAM_BAIXA_GB = 4;

/** Altura a partir da qual o vídeo conta como 4K. */
export const ALTURA_4K = 2160;

/**
 * Segundos de vídeo processados por segundo de relógio. 2 = processa duas
 * vezes mais rápido que o tempo real. 0 quando a medição não tem dado.
 */
export function fatorDeVelocidade(segundosDeVideo: number, segundosGastos: number): number {
  if (!(segundosDeVideo > 0) || !(segundosGastos > 0)) return 0;
  return segundosDeVideo / segundosGastos;
}

/**
 * Bytes do arquivo que a máquina processa em `horas` (D5c), dada a taxa do
 * arquivo (bytes por segundo de vídeo) e o fator de velocidade medido.
 * Ex.: 10 Mbps (1,25 MB/s) com fator 4 → 1,25 MB × 4 × 7.200 s = 36 GB em 2 h.
 */
export function limitePorVez(bytesPorSegundoDeVideo: number, fator: number, horas = HORAS_POR_VEZ): number {
  if (!(bytesPorSegundoDeVideo > 0) || !(fator > 0)) return 0;
  return Math.floor(bytesPorSegundoDeVideo * fator * horas * 3600);
}

/** Tempo estimado, em segundos, para processar `duracaoSegundos` de vídeo. */
export function tempoEstimado(duracaoSegundos: number, fator: number): number | null {
  if (!(duracaoSegundos > 0) || !(fator > 0)) return null;
  return duracaoSegundos / fator;
}

export type Destino =
  | { onde: "navegador" }
  | { onde: "plano_b"; motivo: "formato" | "memoria" | "tamanho" | "sem_medicao" };

export type DadosDoArquivo = {
  /** O navegador decodifica o vídeo (WebCodecs). */
  decodificavel: boolean;
  /** Codec do Mediabunny (`avc`, `hevc`, `prores`, ...) ou null. */
  codec: string | null;
  altura: number;
  tamanhoBytes: number;
};

export type DadosDaMaquina = {
  /** `navigator.deviceMemory`, em GB. Null no Safari e no Firefox. */
  memoriaGb: number | null;
  /** Bytes processáveis em 2 h, medidos com este arquivo (ou um do mesmo formato). */
  limiteBytes: number;
};

/**
 * Onde o arquivo seria processado, pela ordem da seção 7.1.1:
 *   1. formato que o navegador não decodifica → plano B;
 *   2. RAM informada até 4 GB e vídeo 4K ou ProRes → plano B;
 *   3. sem medição de velocidade → plano B (não há como prometer o limite);
 *   4. arquivo que sozinho passa do limite por vez → plano B;
 *   5. senão, navegador.
 */
export function destinoDoArquivo(arquivo: DadosDoArquivo, maquina: DadosDaMaquina): Destino {
  if (!arquivo.decodificavel) return { onde: "plano_b", motivo: "formato" };
  const pesado = arquivo.altura >= ALTURA_4K || arquivo.codec === "prores";
  if (pesado && maquina.memoriaGb !== null && maquina.memoriaGb <= RAM_BAIXA_GB) {
    return { onde: "plano_b", motivo: "memoria" };
  }
  if (!(maquina.limiteBytes > 0)) return { onde: "plano_b", motivo: "sem_medicao" };
  if (arquivo.tamanhoBytes > maquina.limiteBytes) return { onde: "plano_b", motivo: "tamanho" };
  return { onde: "navegador" };
}

export const MOTIVO_DO_PLANO_B: Record<Exclude<Destino, { onde: "navegador" }>["motivo"], string> = {
  formato: "O navegador não decodifica este formato.",
  memoria: "4K ou ProRes numa máquina com 4 GB de memória ou menos.",
  sem_medicao: "Não foi possível medir a velocidade desta máquina com o arquivo.",
  tamanho: "Sozinho, o arquivo passa do que a máquina processa em 2 horas.",
};
