// Corte inteligente: compara o que a IA sugeriu com o que uma pessoa marcou
// (BP-7.11). No spike, o gabarito é a planilha rotulada à mão; depois, a
// mesma conta serve para medir o acerto pela revisão (BP-7.13).
//
// Regras puras, sem rede nem banco.

import { CATEGORIAS, type Categoria } from "./categorias.ts";

export interface TrechoAvaliado {
  id: string;
  inicio: number;
  fim: number;
  /** O que a pessoa marcou; vazio = trecho sem rótulo (fica fora da conta). */
  gabarito: Categoria[];
  /** O que a IA disse; `null` = o trecho não foi ao modelo (filtrado pelos sinais). */
  sugestao: Categoria[] | null;
}

export interface AcertoDaCategoria {
  categoria: Categoria;
  verdadeiros: number;
  falsosPositivos: number;
  falsosNegativos: number;
  /** De tudo que a IA marcou com a categoria, quanto estava certo. Nulo sem nenhuma marca. */
  precisao: number | null;
  /** De tudo que tinha a categoria no gabarito, quanto a IA achou. Nulo sem nenhum no gabarito. */
  cobertura: number | null;
  f1: number | null;
}

export interface Avaliacao {
  trechosRotulados: number;
  /** Segundos rotulados, e quanto deles foi ao modelo. */
  segundosRotulados: number;
  segundosAnalisados: number;
  /** De tudo que não é descartável no gabarito, quantos segundos foram ao modelo. */
  coberturaDoFiltro: number | null;
  /** Trechos relevantes (não descartáveis no gabarito) que o filtro deixou de fora. */
  relevantesFiltrados: string[];
  /** Só nos trechos que foram ao modelo. */
  porCategoria: AcertoDaCategoria[];
  /** Trechos analisados em que a IA acertou exatamente o conjunto de categorias. */
  acertoExato: number | null;
}

const razao = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 1000);

export function avaliar(trechos: TrechoAvaliado[]): Avaliacao {
  const rotulados = trechos.filter((t) => t.gabarito.length > 0);
  const analisados = rotulados.filter((t) => t.sugestao !== null);
  const duracao = (t: TrechoAvaliado) => Math.max(0, t.fim - t.inicio);
  const relevantes = rotulados.filter((t) => !t.gabarito.includes("descartavel"));

  const porCategoria = CATEGORIAS.map((categoria): AcertoDaCategoria => {
    let verdadeiros = 0;
    let falsosPositivos = 0;
    let falsosNegativos = 0;
    for (const t of analisados) {
      const marcou = t.sugestao!.includes(categoria);
      const tinha = t.gabarito.includes(categoria);
      if (marcou && tinha) verdadeiros++;
      else if (marcou) falsosPositivos++;
      else if (tinha) falsosNegativos++;
    }
    const precisao = razao(verdadeiros, verdadeiros + falsosPositivos);
    const cobertura = razao(verdadeiros, verdadeiros + falsosNegativos);
    const f1 = precisao === null || cobertura === null || precisao + cobertura === 0
      ? null
      : Math.round(((2 * precisao * cobertura) / (precisao + cobertura)) * 1000) / 1000;
    return { categoria, verdadeiros, falsosPositivos, falsosNegativos, precisao, cobertura, f1 };
  });

  const igual = (a: Categoria[], b: Categoria[]) => a.length === b.length && a.every((c) => b.includes(c));
  const segundosRelevantes = relevantes.reduce((s, t) => s + duracao(t), 0);
  const segundosRelevantesAnalisados = relevantes.filter((t) => t.sugestao !== null).reduce((s, t) => s + duracao(t), 0);

  return {
    trechosRotulados: rotulados.length,
    segundosRotulados: Math.round(rotulados.reduce((s, t) => s + duracao(t), 0) * 10) / 10,
    segundosAnalisados: Math.round(analisados.reduce((s, t) => s + duracao(t), 0) * 10) / 10,
    coberturaDoFiltro: razao(segundosRelevantesAnalisados, segundosRelevantes),
    relevantesFiltrados: relevantes.filter((t) => t.sugestao === null).map((t) => t.id),
    porCategoria,
    acertoExato: razao(analisados.filter((t) => igual(t.sugestao!, t.gabarito)).length, analisados.length),
  };
}
