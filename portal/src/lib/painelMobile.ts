/**
 * Ordem dos widgets do painel no celular (MOB-10, plano-versao-mobile.md).
 *
 * No celular os widgets descem para uma coluna, e o que pede ação vem
 * primeiro: entregas atrasadas e próximas ações sobem para logo depois do guia
 * de primeiros passos e dos KPIs. Só reordena: o que o usuário escondeu em
 * "Personalizar" continua escondido, e os demais mantêm a ordem que ele
 * escolheu. A ordem salva (`user_dashboard_preferences`) não muda.
 */

/** Ficam no topo, na ordem em que o usuário os deixou. */
const TOPO = ["primeirosPassos", "kpis"];
/** Sobem para logo depois do topo, nesta ordem. */
const PRIORIDADE_NO_CELULAR = ["overdueDeliveries", "nextActions"];

export function ordemNoCelular<T extends { id: string }>(widgets: T[]): T[] {
  const topo = widgets.filter((w) => TOPO.includes(w.id));
  const prioridade = PRIORIDADE_NO_CELULAR.flatMap((id) => widgets.filter((w) => w.id === id));
  const resto = widgets.filter((w) => !TOPO.includes(w.id) && !PRIORIDADE_NO_CELULAR.includes(w.id));
  return [...topo, ...prioridade, ...resto];
}
