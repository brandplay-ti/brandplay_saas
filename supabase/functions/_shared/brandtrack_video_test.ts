import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  chaveDaAnalise,
  custoMedioPorQuadro,
  DURACAO_PADRAO_DO_QUADRO,
  duracaoDoQuadro,
  QUADROS_MAXIMOS_NA_ESTIMATIVA,
  quadrosDaEstimativa,
} from "./brandtrack_video.ts";

Deno.test("duração do quadro: padrão sem valor, presa à faixa com valor do navegador (BP-7.15)", () => {
  assertEquals(duracaoDoQuadro(undefined), DURACAO_PADRAO_DO_QUADRO);
  assertEquals(duracaoDoQuadro(null), DURACAO_PADRAO_DO_QUADRO);
  assertEquals(duracaoDoQuadro("abc"), DURACAO_PADRAO_DO_QUADRO);
  assertEquals(duracaoDoQuadro(-3), DURACAO_PADRAO_DO_QUADRO);
  assertEquals(duracaoDoQuadro(10), 10);
  assertEquals(duracaoDoQuadro(0.1), 0.5);
  assertEquals(duracaoDoQuadro(3600), 30);
  assertEquals(duracaoDoQuadro(7.12345), 7.123);
});

Deno.test("quadros da estimativa: inteiro positivo com teto", () => {
  assertEquals(quadrosDaEstimativa(0), 0);
  assertEquals(quadrosDaEstimativa("x"), 0);
  assertEquals(quadrosDaEstimativa(12.6), 13);
  assertEquals(quadrosDaEstimativa(10 ** 9), QUADROS_MAXIMOS_NA_ESTIMATIVA);
});

Deno.test("chave da análise: só a exclusiva é da organização", () => {
  assertEquals(chaveDaAnalise("exclusiva"), "organizacao");
  assertEquals(chaveDaAnalise("padrao"), "plataforma");
  assertEquals(chaveDaAnalise("via_padrao"), "plataforma");
  assertEquals(chaveDaAnalise("semente"), "plataforma");
});

Deno.test("custo médio por quadro ignora linha sem custo; sem histórico, nulo", () => {
  assertEquals(custoMedioPorQuadro([]), null);
  assertEquals(custoMedioPorQuadro([{ estimated_cost_brl: null }]), null);
  assertEquals(custoMedioPorQuadro([{ estimated_cost_brl: "0.002" }, { estimated_cost_brl: 0.004 }, { estimated_cost_brl: null }]), 0.003);
});
