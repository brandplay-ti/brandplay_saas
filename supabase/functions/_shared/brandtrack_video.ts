// BrandTrack nos vídeos da edição (BP-7.15): regras puras da
// `brandtrack-detect-image`, separadas para teste sem rede nem banco.

import type { EscopoDaCredencial } from "./ai/tipos.ts";

/** Quanto tempo de vídeo um quadro representa (padrão do BrandTrack antigo: 2 s). */
export const DURACAO_PADRAO_DO_QUADRO = 2;
export const DURACAO_MINIMA_DO_QUADRO = 0.5;
export const DURACAO_MAXIMA_DO_QUADRO = 30;

/**
 * Duração que o quadro representa, vinda do navegador: entrada não confiável
 * (RNF5), presa à faixa. Sem valor, o padrão de antes.
 */
export function duracaoDoQuadro(valor: unknown): number {
  const n = Number(valor);
  if (valor === undefined || valor === null || !Number.isFinite(n) || n <= 0) return DURACAO_PADRAO_DO_QUADRO;
  return Math.round(Math.min(DURACAO_MAXIMA_DO_QUADRO, Math.max(DURACAO_MINIMA_DO_QUADRO, n)) * 1000) / 1000;
}

/** Quadros que uma análise pode pedir de uma vez na estimativa (90 min a cada 2 s). */
export const QUADROS_MAXIMOS_NA_ESTIMATIVA = 5_000;

export function quadrosDaEstimativa(valor: unknown): number {
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n) || n < 1) return 0;
  return Math.min(QUADROS_MAXIMOS_NA_ESTIMATIVA, n);
}

/** Chave que a análise vai usar, como a tela mostra (RF14). */
export function chaveDaAnalise(escopo: EscopoDaCredencial): "organizacao" | "plataforma" {
  return escopo === "exclusiva" ? "organizacao" : "plataforma";
}

/** Linhas usadas na média: as últimas chamadas que deram certo e têm custo. */
export const AMOSTRA_DE_CUSTO = 50;

/**
 * Custo médio por quadro, em reais, das últimas chamadas da organização.
 * Sem histórico (ou sem permissão para ver o consumo, que é de owner/admin),
 * `null`: a tela mostra só a quantidade de quadros.
 */
export function custoMedioPorQuadro(linhas: Array<{ estimated_cost_brl: number | string | null }>): number | null {
  const custos = linhas
    .map((l) => (l.estimated_cost_brl === null ? NaN : Number(l.estimated_cost_brl)))
    .filter((c) => Number.isFinite(c) && c >= 0);
  if (custos.length === 0) return null;
  return custos.reduce((a, b) => a + b, 0) / custos.length;
}
