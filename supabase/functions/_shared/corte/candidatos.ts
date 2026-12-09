// Corte inteligente, etapa C (BP-7.11, seção 7.2 da BP-7): a partir dos
// sinais baratos do vídeo (trocas de cena e energia do áudio, BP-7.08), divide
// o vídeo em trechos e escolhe quais vão ao modelo multimodal (etapa A).
//
// Regras puras, sem rede nem banco: o spike (`supabase/tools/corte-inteligente`)
// mede com elas, e a classificação no servidor (BP-7.12) usa as mesmas. Os
// sinais vêm do navegador e são entrada não confiável (RNF5): tudo aqui
// tolera valor faltando, fora de ordem ou fora do vídeo.
//
// Os valores padrão são o ponto de partida do spike, não uma decisão: o
// relatório do spike diz quanto do que importa cada ajuste deixa de fora.

export interface Sinais {
  versao: number;
  duracaoSegundos: number;
  cenas?: { trocas?: Array<{ t: number; intensidade?: number }> } | null;
  audio?: { janelaSegundos: number; dbfs: number[] } | null;
}

export interface Trecho {
  inicio: number;
  fim: number;
}

export interface TrechoPontuado extends Trecho {
  /** Energia média do áudio no trecho, em dBFS (nulo sem áudio). */
  energiaMedia: number | null;
  /** Pico de energia do trecho comparado ao vídeo todo, em desvios (MAD). */
  picoRelativo: number | null;
  /** Trocas de cena por minuto no trecho e na vizinhança dele. */
  cortesPorMinuto: number;
  /** 0–1: quanto o trecho chama atenção pelos sinais. */
  pontuacao: number;
  /** Sinais de descarte: silêncio e imagem parada, sem troca de cena. */
  provavelDescartavel: boolean;
}

export interface OpcoesDosTrechos {
  /** Trecho mais curto: pedaço menor que isso junta com o vizinho. */
  minimo: number;
  /** Trecho mais longo: plano maior que isso é dividido em partes iguais. */
  maximo: number;
}

export const TRECHOS_PADRAO: OpcoesDosTrechos = { minimo: 4, maximo: 30 };

/** Abaixo disso, em dBFS médio, o trecho é tratado como silêncio. */
export const SILENCIO_DB = -55;

/**
 * Segundos antes e depois do trecho em que as trocas de cena contam. O trecho
 * começa numa troca, então só dentro dele a contagem quase sempre daria zero;
 * a vizinhança mostra se ele está numa sequência de cortes rápidos (lance
 * editado, replay).
 */
export const VIZINHANCA_DOS_CORTES = 5;

const arredondar = (n: number, casas = 2) => Math.round(n * 10 ** casas) / 10 ** casas;

/** Trocas de cena válidas, em ordem, dentro do vídeo e sem repetição. */
function trocasValidas(sinais: Sinais): number[] {
  const duracao = sinais.duracaoSegundos;
  const tempos = (sinais.cenas?.trocas ?? [])
    .map((t) => Number(t?.t))
    .filter((t) => Number.isFinite(t) && t > 0 && t < duracao)
    .sort((a, b) => a - b);
  return tempos.filter((t, i) => i === 0 || t - tempos[i - 1] > 0.01);
}

/**
 * O vídeo inteiro em trechos que seguem os planos: corta nas trocas de cena,
 * junta pedaço curto com o seguinte e divide plano longo. Cobre o vídeo do
 * começo ao fim, sem buraco nem sobreposição.
 */
export function trechosDoVideo(sinais: Sinais, opcoes: OpcoesDosTrechos = TRECHOS_PADRAO): Trecho[] {
  const duracao = Number(sinais.duracaoSegundos);
  if (!Number.isFinite(duracao) || duracao <= 0) return [];
  const { minimo, maximo } = opcoes;

  const bordas = [0, ...trocasValidas(sinais), duracao];
  const juntos: Trecho[] = [];
  for (let i = 1; i < bordas.length; i++) {
    const anterior = juntos[juntos.length - 1];
    const inicio = bordas[i - 1];
    const fim = bordas[i];
    if (anterior && anterior.fim - anterior.inicio < minimo) anterior.fim = fim;
    else juntos.push({ inicio, fim });
  }
  // O último pedaço curto vai para o trecho anterior.
  if (juntos.length > 1 && juntos[juntos.length - 1].fim - juntos[juntos.length - 1].inicio < minimo) {
    const ultimo = juntos.pop()!;
    juntos[juntos.length - 1].fim = ultimo.fim;
  }

  const trechos: Trecho[] = [];
  for (const t of juntos) {
    const partes = Math.max(1, Math.ceil((t.fim - t.inicio) / maximo - 1e-9));
    const passo = (t.fim - t.inicio) / partes;
    for (let p = 0; p < partes; p++) {
      trechos.push({ inicio: arredondar(t.inicio + p * passo), fim: arredondar(p === partes - 1 ? t.fim : t.inicio + (p + 1) * passo) });
    }
  }
  return trechos;
}

function mediana(valores: number[]): number {
  const v = [...valores].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Energia de cada janela de áudio, sem valor estranho (o navegador pode mandar qualquer coisa). */
function energias(sinais: Sinais): { janela: number; dbfs: number[] } | null {
  const a = sinais.audio;
  const janela = Number(a?.janelaSegundos);
  if (!a || !Array.isArray(a.dbfs) || !(janela > 0)) return null;
  const dbfs = a.dbfs.map((v) => (Number.isFinite(Number(v)) ? Math.max(-90, Math.min(0, Number(v))) : -90));
  return dbfs.length > 0 ? { janela, dbfs } : null;
}

/**
 * Pontua cada trecho pelos sinais. O pico de áudio conta mais (torcida,
 * narração, apito), comparado ao próprio vídeo para não depender do volume
 * da gravação; a densidade de cortes conta menos (edição de lance, replay).
 */
export function pontuarTrechos(sinais: Sinais, trechos: Trecho[]): TrechoPontuado[] {
  const audio = energias(sinais);
  const trocas = trocasValidas(sinais);
  // O "volume normal" do vídeo sai das janelas com som: silêncio (pausa, tela
  // preta) não pode puxar a base para baixo e esconder o pico.
  const comSom = audio ? audio.dbfs.filter((v) => v > SILENCIO_DB) : [];
  const referencia = comSom.length > 0 ? comSom : audio?.dbfs ?? [];
  const base = referencia.length > 0 ? mediana(referencia) : 0;
  const desvio = referencia.length > 0 ? Math.max(1, mediana(referencia.map((v) => Math.abs(v - base))) * 1.4826) : 1;

  return trechos.map((t) => {
    const de = Math.max(0, t.inicio - VIZINHANCA_DOS_CORTES);
    const ate = Math.min(sinais.duracaoSegundos, t.fim + VIZINHANCA_DOS_CORTES);
    const perto = trocas.filter((x) => x >= de && x <= ate).length;
    const cortesPorMinuto = arredondar((perto / Math.max(0.001, ate - de)) * 60, 1);
    const cortesDentro = trocas.filter((x) => x > t.inicio && x < t.fim).length;

    let energiaMedia: number | null = null;
    let picoRelativo: number | null = null;
    if (audio) {
      const primeira = Math.floor(t.inicio / audio.janela);
      const ultima = Math.max(primeira + 1, Math.ceil(t.fim / audio.janela));
      const janelas = audio.dbfs.slice(primeira, ultima);
      if (janelas.length > 0) {
        // Média da potência, não dos decibéis.
        const potencia = janelas.reduce((s, v) => s + 10 ** (v / 10), 0) / janelas.length;
        energiaMedia = arredondar(10 * Math.log10(Math.max(potencia, 1e-9)), 1);
        picoRelativo = arredondar((Math.max(...janelas) - base) / desvio, 2);
      }
    }

    const doAudio = picoRelativo === null ? 0 : Math.min(1, Math.max(0, picoRelativo / 4));
    const dosCortes = Math.min(1, cortesPorMinuto / 20);
    const pontuacao = arredondar(audio ? 0.75 * doAudio + 0.25 * dosCortes : dosCortes, 3);
    const provavelDescartavel = cortesDentro === 0 && (energiaMedia === null ? false : energiaMedia <= SILENCIO_DB);
    return { ...t, energiaMedia, picoRelativo, cortesPorMinuto, pontuacao, provavelDescartavel };
  });
}

export interface OpcoesDosCandidatos {
  /** No máximo esta fração da duração vai ao modelo (o resto fica como não analisado). */
  fracaoMaxima: number;
  /** Pico de áudio a partir do qual o trecho vai sempre, mesmo além da fração. */
  picoQueSempreVai: number;
}

export const CANDIDATOS_PADRAO: OpcoesDosCandidatos = { fracaoMaxima: 0.4, picoQueSempreVai: 3 };

/**
 * Trechos que vão ao modelo: os de maior pontuação até a fração máxima da
 * duração, mais os de pico forte de áudio. Trecho com sinais de descarte não
 * vai. Devolve em ordem de tempo.
 */
export function escolherCandidatos(
  pontuados: TrechoPontuado[],
  opcoes: OpcoesDosCandidatos = CANDIDATOS_PADRAO,
): TrechoPontuado[] {
  const duracao = pontuados.reduce((s, t) => s + (t.fim - t.inicio), 0);
  const teto = duracao * Math.min(1, Math.max(0, opcoes.fracaoMaxima));
  const elegiveis = pontuados.filter((t) => !t.provavelDescartavel);
  const ordem = [...elegiveis].sort((a, b) => b.pontuacao - a.pontuacao || a.inicio - b.inicio);

  const escolhidos = new Set<TrechoPontuado>();
  let usado = 0;
  for (const t of ordem) {
    const d = t.fim - t.inicio;
    if (usado + d <= teto + 1e-9) {
      escolhidos.add(t);
      usado += d;
    }
  }
  for (const t of elegiveis) if ((t.picoRelativo ?? 0) >= opcoes.picoQueSempreVai) escolhidos.add(t);
  return pontuados.filter((t) => escolhidos.has(t));
}
