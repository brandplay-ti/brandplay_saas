import { describe, expect, it } from "vitest";
import { ordemNoCelular } from "./painelMobile";

const ids = (lista: { id: string }[]) => lista.map((w) => w.id);
const w = (...lista: string[]) => lista.map((id) => ({ id }));

describe("ordemNoCelular", () => {
  it("sobe atrasos e próximas ações para depois do guia e dos KPIs", () => {
    const padrao = w("primeirosPassos", "kpis", "modules", "aiActions", "nextActions", "cashflow", "overdueDeliveries");
    expect(ids(ordemNoCelular(padrao))).toEqual([
      "primeirosPassos",
      "kpis",
      "overdueDeliveries",
      "nextActions",
      "modules",
      "aiActions",
      "cashflow",
    ]);
  });

  it("mantém a ordem que o usuário escolheu para o resto", () => {
    const personalizado = w("cashflow", "kpis", "funnel", "modules");
    expect(ids(ordemNoCelular(personalizado))).toEqual(["kpis", "cashflow", "funnel", "modules"]);
  });

  it("não traz de volta o que o usuário escondeu", () => {
    // A página passa só os visíveis: sem "overdueDeliveries", ele não aparece.
    expect(ids(ordemNoCelular(w("kpis", "funnel", "nextActions")))).toEqual(["kpis", "nextActions", "funnel"]);
  });

  it("não perde nem duplica widget", () => {
    const todos = w("kpis", "overdueDeliveries", "nextActions", "funnel");
    const resultado = ordemNoCelular(todos);
    expect(resultado).toHaveLength(todos.length);
    expect(new Set(ids(resultado)).size).toBe(todos.length);
  });
});
