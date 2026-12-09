// BrandTrack nos vídeos da edição (BP-7.15): regras puras, sem rede nem
// React. Os quadros saem da versão de análise (480p) no navegador e vão,
// um a um, para a `brandtrack-detect-image`.

/** Um quadro regular a cada tantos segundos (o BrandTrack antigo usava 10 s). */
export const INTERVALO_DOS_QUADROS = 10;
/** Quadro depois de uma troca de cena: um pouco depois, para não pegar a transição. */
export const FOLGA_DEPOIS_DA_TROCA = 0.5;
/** Dois quadros mais perto que isso são o mesmo plano: fica só o primeiro. */
export const DISTANCIA_MINIMA = 2;
/** O mesmo teto da função (`DURACAO_MAXIMA_DO_QUADRO`). */
export const DURACAO_MAXIMA = 30;
const DURACAO_MINIMA = 0.5;

export interface QuadroPlanejado {
  /** Segundo do vídeo em que o quadro é tirado. */
  t: number;
  /** Quanto tempo de vídeo o quadro representa: até o próximo quadro. */
  duracao: number;
}

const arredondar = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Quadros do vídeo: um a cada `INTERVALO_DOS_QUADROS` e um logo depois de cada
 * troca de cena dos sinais (BP-7.08). Cada quadro vale o tempo até o próximo,
 * então o tempo em tela de uma marca é a soma das durações dos quadros em que
 * ela aparece. Suposição registrada em `docs/business/brandtrack-video.md`.
 */
export function planejarQuadros(duracaoSegundos: number, trocas: number[] = []): QuadroPlanejado[] {
  if (!Number.isFinite(duracaoSegundos) || duracaoSegundos <= 0) return [];
  const candidatos: number[] = [];
  for (let t = 0; t < duracaoSegundos; t += INTERVALO_DOS_QUADROS) candidatos.push(t);
  for (const troca of trocas) {
    const t = troca + FOLGA_DEPOIS_DA_TROCA;
    if (Number.isFinite(t) && t > 0 && t < duracaoSegundos) candidatos.push(t);
  }
  candidatos.sort((a, b) => a - b);

  const tempos: number[] = [];
  for (const t of candidatos) {
    if (tempos.length === 0 || t - tempos[tempos.length - 1] >= DISTANCIA_MINIMA) tempos.push(arredondar(t));
  }
  // O último quadro muito perto do fim valeria menos que o mínimo da função.
  while (tempos.length > 1 && duracaoSegundos - tempos[tempos.length - 1] < DURACAO_MINIMA) tempos.pop();

  return tempos.map((t, i) => {
    const fim = i + 1 < tempos.length ? tempos[i + 1] : duracaoSegundos;
    return { t, duracao: arredondar(Math.min(DURACAO_MAXIMA, Math.max(DURACAO_MINIMA, fim - t))) };
  });
}

/**
 * Onde a análise retoma: o primeiro quadro que ainda não terminou. A função
 * grava em `analyzed_until_seconds` o fim do último quadro analisado.
 */
export function indiceParaRetomar(plano: QuadroPlanejado[], analisadoAte: number | null | undefined): number {
  if (!analisadoAte || analisadoAte <= 0) return 0;
  const i = plano.findIndex((q) => q.t + q.duracao > analisadoAte + 0.001);
  return i === -1 ? plano.length : i;
}

/** Trocas de cena do arquivo de sinais (versão 1, BP-7.08), ou nenhuma se ele não servir. */
export function trocasDosSinais(sinais: unknown): number[] {
  const s = sinais as { versao?: unknown; cenas?: { trocas?: unknown } } | null;
  if (!s || s.versao !== 1 || !Array.isArray(s.cenas?.trocas)) return [];
  return (s.cenas.trocas as Array<{ t?: unknown }>)
    .map((troca) => Number(troca?.t))
    .filter((t) => Number.isFinite(t) && t >= 0);
}

export interface DeteccaoDoVideo {
  brand_name: string;
  corrected_brand_name: string | null;
  review_status: string;
  duration: number;
  screen_percentage: number;
  bes_score: number;
}

export interface ExposicaoDaMarca {
  marca: string;
  /** Segundos em tela: soma das durações dos quadros em que a marca aparece. */
  tempoEmTela: number;
  /** % médio da tela enquanto aparece (média ponderada pela duração). */
  telaMedia: number;
  bes: number;
  aparicoes: number;
  /** Aparições ainda sem revisão humana. */
  pendentes: number;
  patrocinador: boolean;
}

/**
 * Exposição por marca na edição (RF10): fora as detecções rejeitadas na
 * revisão, com o nome corrigido quando houver. Mesma regra do painel do
 * BrandTrack. Marca esperada com patrocinador ligado vem marcada.
 */
export function exposicaoPorMarca(deteccoes: DeteccaoDoVideo[], patrocinadores: string[] = []): ExposicaoDaMarca[] {
  const dePatrocinador = new Set(patrocinadores.map((n) => n.trim().toLowerCase()));
  const porMarca = new Map<string, ExposicaoDaMarca & { somaTela: number }>();
  for (const d of deteccoes) {
    if (d.review_status === "rejeitada") continue;
    const marca = (d.corrected_brand_name || d.brand_name).trim();
    if (!marca) continue;
    const chave = marca.toLowerCase();
    const atual = porMarca.get(chave) ?? {
      marca,
      tempoEmTela: 0,
      telaMedia: 0,
      bes: 0,
      aparicoes: 0,
      pendentes: 0,
      patrocinador: dePatrocinador.has(chave),
      somaTela: 0,
    };
    const duracao = Number(d.duration) || 0;
    atual.tempoEmTela += duracao;
    atual.somaTela += (Number(d.screen_percentage) || 0) * duracao;
    atual.bes += Number(d.bes_score) || 0;
    atual.aparicoes += 1;
    if (d.review_status === "pendente") atual.pendentes += 1;
    porMarca.set(chave, atual);
  }
  return [...porMarca.values()]
    .map(({ somaTela, ...m }) => ({
      ...m,
      tempoEmTela: arredondar(m.tempoEmTela),
      telaMedia: m.tempoEmTela > 0 ? Math.round((somaTela / m.tempoEmTela) * 10) / 10 : 0,
      bes: Math.round(m.bes * 10) / 10,
    }))
    .sort((a, b) => Number(b.patrocinador) - Number(a.patrocinador) || b.bes - a.bes || a.marca.localeCompare(b.marca, "pt-BR"));
}

/** `75` → `1min15s`; `42.5` → `43s`. */
export function formatarTempoEmTela(segundos: number): string {
  const total = Math.round(segundos);
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const min = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h${String(min).padStart(2, "0")}min`;
  return s === 0 ? `${min}min` : `${min}min${String(s).padStart(2, "0")}s`;
}
