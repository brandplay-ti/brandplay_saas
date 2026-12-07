// Sinais baratos do vídeo, calculados no navegador (BP-7.08, D5, seção 7.2,
// opção C): trocas de cena e energia do áudio. Servem para filtrar o
// material e marcar picos antes de mandar trechos ao modelo (BP-7.11/7.12).
//
// Funções puras: a leitura dos quadros e do áudio fica em
// `processamentoNoNavegador.ts`. O JSON montado aqui é o mesmo que o
// processamento no servidor (BP-7.10) vai gravar, para o resto do fluxo não
// saber de onde ele veio. O servidor trata como entrada não confiável (RNF5).

/** Faixas do histograma de luminância de cada quadro amostrado. */
export const FAIXAS_DO_HISTOGRAMA = 32;

/** Quadros por segundo amostrados para a troca de cena (sobre a versão de análise). */
export const AMOSTRAS_POR_SEGUNDO = 2;

/**
 * Diferença mínima entre dois histogramas (0 a 1, metade da distância L1)
 * para contar como troca de cena. Corte seco em vídeo de evento costuma
 * passar de 0,4; câmera andando fica abaixo de 0,2.
 */
export const LIMIAR_DE_CENA = 0.35;

/** Janela da energia do áudio, em segundos. */
export const JANELA_DE_AUDIO = 1;

/** Piso da energia, em dBFS: silêncio digital vira este valor, não -Infinity. */
export const PISO_DB = -90;

/**
 * Histograma de luminância normalizado (soma 1) de um quadro RGBA. Usa a
 * luminância BT.601 em inteiros, sem alocar por pixel.
 */
export function histogramaDeLuminancia(rgba: Uint8ClampedArray | Uint8Array, faixas = FAIXAS_DO_HISTOGRAMA): Float32Array {
  const h = new Float32Array(faixas);
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return h;
  for (let i = 0; i < pixels * 4; i += 4) {
    const y = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
    h[Math.min(faixas - 1, Math.floor((y * faixas) / 256))]++;
  }
  for (let i = 0; i < faixas; i++) h[i] /= pixels;
  return h;
}

/** Metade da distância L1 entre dois histogramas normalizados: 0 iguais, 1 sem nada em comum. */
export function diferencaDeHistograma(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error("Histogramas de tamanhos diferentes.");
  let soma = 0;
  for (let i = 0; i < a.length; i++) soma += Math.abs(a[i] - b[i]);
  return Math.min(1, soma / 2);
}

export type TrocaDeCena = { t: number; intensidade: number };

/** Acumula as trocas de cena quadro a quadro, sem guardar os histogramas. */
export class DetectorDeCena {
  private anterior: Float32Array | null = null;
  readonly trocas: TrocaDeCena[] = [];

  constructor(private readonly limiar = LIMIAR_DE_CENA) {}

  adicionar(t: number, histograma: Float32Array) {
    if (this.anterior) {
      const d = diferencaDeHistograma(this.anterior, histograma);
      if (d >= this.limiar) this.trocas.push({ t: arredondar(t, 2), intensidade: arredondar(d, 3) });
    }
    this.anterior = histograma;
  }
}

/** Momentos amostrados de 0 até `duracao`, `porSegundo` vezes por segundo. */
export function* momentosDeAmostra(duracao: number, porSegundo = AMOSTRAS_POR_SEGUNDO): Generator<number> {
  if (!(duracao > 0) || !(porSegundo > 0)) return;
  const passo = 1 / porSegundo;
  for (let t = 0; t < duracao; t += passo) yield arredondar(t, 3);
}

/**
 * Energia do áudio por janela fixa (RMS em dBFS), alimentada em blocos de
 * amostras mono de qualquer tamanho. A janela incompleta do fim também conta.
 */
export class EnergiaPorJanela {
  private soma = 0;
  private contadas = 0;
  private readonly porJanela: number;
  readonly valores: number[] = [];

  constructor(taxaDeAmostragem: number, janelaSegundos = JANELA_DE_AUDIO) {
    if (!(taxaDeAmostragem > 0)) throw new Error("Taxa de amostragem inválida.");
    this.porJanela = Math.max(1, Math.round(taxaDeAmostragem * janelaSegundos));
  }

  adicionar(amostras: Float32Array) {
    for (let i = 0; i < amostras.length; i++) {
      this.soma += amostras[i] * amostras[i];
      if (++this.contadas === this.porJanela) this.fecharJanela();
    }
  }

  terminar(): number[] {
    if (this.contadas > 0) this.fecharJanela();
    return this.valores;
  }

  private fecharJanela() {
    this.valores.push(emDecibeis(Math.sqrt(this.soma / this.contadas)));
    this.soma = 0;
    this.contadas = 0;
  }
}

/** Mistura os canais de um bloco planar em mono (média). */
export function misturarEmMono(canais: Float32Array[]): Float32Array {
  if (canais.length === 0) return new Float32Array(0);
  if (canais.length === 1) return canais[0];
  const n = Math.min(...canais.map((c) => c.length));
  const mono = new Float32Array(n);
  for (const c of canais) for (let i = 0; i < n; i++) mono[i] += c[i];
  for (let i = 0; i < n; i++) mono[i] /= canais.length;
  return mono;
}

export function emDecibeis(rms: number): number {
  if (!(rms > 0)) return PISO_DB;
  return Math.max(PISO_DB, arredondar(20 * Math.log10(rms), 1));
}

function arredondar(n: number, casas: number): number {
  const f = 10 ** casas;
  return Math.round(n * f) / f;
}

export type SinaisDoVideo = {
  versao: 1;
  /** Quem gerou: a máquina do cliente ou o servidor (BP-7.10). */
  origem: "navegador" | "servidor";
  geradoEm: string;
  duracaoSegundos: number;
  cenas: { amostrasPorSegundo: number; limiar: number; trocas: TrocaDeCena[] };
  /** `null` quando o vídeo não tem áudio ou o navegador não decodifica o áudio. */
  audio: { janelaSegundos: number; dbfs: number[] } | null;
};

export function montarSinais(dados: {
  duracaoSegundos: number;
  trocas: TrocaDeCena[];
  energia: number[] | null;
  agora?: Date;
}): SinaisDoVideo {
  return {
    versao: 1,
    origem: "navegador",
    geradoEm: (dados.agora ?? new Date()).toISOString(),
    duracaoSegundos: arredondar(dados.duracaoSegundos, 3),
    cenas: { amostrasPorSegundo: AMOSTRAS_POR_SEGUNDO, limiar: LIMIAR_DE_CENA, trocas: dados.trocas },
    audio: dados.energia ? { janelaSegundos: JANELA_DE_AUDIO, dbfs: dados.energia } : null,
  };
}
