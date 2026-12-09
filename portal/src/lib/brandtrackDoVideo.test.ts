import { describe, expect, it } from "vitest";
import {
  exposicaoPorMarca,
  formatarTempoEmTela,
  indiceParaRetomar,
  planejarQuadros,
  trocasDosSinais,
  type DeteccaoDoVideo,
} from "./brandtrackDoVideo";

describe("planejarQuadros", () => {
  it("um quadro a cada 10 s, cada um valendo até o próximo", () => {
    expect(planejarQuadros(25)).toEqual([
      { t: 0, duracao: 10 },
      { t: 10, duracao: 10 },
      { t: 20, duracao: 5 },
    ]);
  });

  it("acrescenta um quadro logo depois de cada troca de cena", () => {
    const plano = planejarQuadros(30, [14]);
    expect(plano.map((q) => q.t)).toEqual([0, 10, 14.5, 20]);
    expect(plano.map((q) => q.duracao)).toEqual([10, 4.5, 5.5, 10]);
  });

  it("troca colada num quadro regular não gera outro quadro", () => {
    expect(planejarQuadros(30, [9, 19.8]).map((q) => q.t)).toEqual([0, 9.5, 20]);
  });

  it("a soma das durações cobre o vídeo inteiro", () => {
    const plano = planejarQuadros(613.4, [3, 47.2, 47.9, 300, 612.95]);
    const soma = plano.reduce((s, q) => s + q.duracao, 0);
    expect(soma).toBeCloseTo(613.4, 2);
  });

  it("sem duração, nenhum quadro; troca fora do vídeo é ignorada", () => {
    expect(planejarQuadros(0)).toEqual([]);
    expect(planejarQuadros(Number.NaN)).toEqual([]);
    expect(planejarQuadros(5, [-1, 40]).map((q) => q.t)).toEqual([0]);
  });
});

describe("indiceParaRetomar", () => {
  const plano = planejarQuadros(40);
  it("começa do zero sem análise anterior", () => {
    expect(indiceParaRetomar(plano, null)).toBe(0);
    expect(indiceParaRetomar(plano, 0)).toBe(0);
  });
  it("retoma no primeiro quadro que não terminou", () => {
    expect(indiceParaRetomar(plano, 20)).toBe(2);
    expect(indiceParaRetomar(plano, 25)).toBe(2);
  });
  it("análise completa: nada a retomar", () => {
    expect(indiceParaRetomar(plano, 40)).toBe(plano.length);
  });
});

describe("trocasDosSinais", () => {
  it("lê as trocas da versão 1", () => {
    expect(trocasDosSinais({ versao: 1, cenas: { trocas: [{ t: 3.2, intensidade: 0.9 }, { t: "x" }, { t: 7 }] } })).toEqual([3.2, 7]);
  });
  it("outra versão ou formato estranho: nenhuma troca", () => {
    expect(trocasDosSinais({ versao: 2, cenas: { trocas: [{ t: 1 }] } })).toEqual([]);
    expect(trocasDosSinais(null)).toEqual([]);
    expect(trocasDosSinais({ versao: 1 })).toEqual([]);
  });
});

describe("exposicaoPorMarca", () => {
  const d = (over: Partial<DeteccaoDoVideo>): DeteccaoDoVideo => ({
    brand_name: "Marca A",
    corrected_brand_name: null,
    review_status: "aprovada",
    duration: 10,
    screen_percentage: 10,
    bes_score: 5,
    ...over,
  });

  it("soma tempo e BES, faz a média da tela ponderada pela duração", () => {
    const [a] = exposicaoPorMarca([d({ duration: 10, screen_percentage: 10 }), d({ duration: 5, screen_percentage: 40, review_status: "pendente" })]);
    expect(a).toMatchObject({ marca: "Marca A", tempoEmTela: 15, telaMedia: 20, bes: 10, aparicoes: 2, pendentes: 1 });
  });

  it("ignora rejeitadas e usa o nome corrigido", () => {
    const lista = exposicaoPorMarca([
      d({ review_status: "rejeitada" }),
      d({ brand_name: "Marca X", corrected_brand_name: "Marca B", review_status: "corrigida" }),
    ]);
    expect(lista.map((m) => m.marca)).toEqual(["Marca B"]);
  });

  it("patrocinadores primeiro, depois por BES", () => {
    const lista = exposicaoPorMarca(
      [d({ brand_name: "Alta", bes_score: 50 }), d({ brand_name: "Patro", bes_score: 1 }), d({ brand_name: "Media", bes_score: 20 })],
      ["patro"],
    );
    expect(lista.map((m) => [m.marca, m.patrocinador])).toEqual([
      ["Patro", true],
      ["Alta", false],
      ["Media", false],
    ]);
  });
});

describe("formatarTempoEmTela", () => {
  it("segundos, minutos e horas", () => {
    expect(formatarTempoEmTela(42.5)).toBe("43s");
    expect(formatarTempoEmTela(75)).toBe("1min15s");
    expect(formatarTempoEmTela(120)).toBe("2min");
    expect(formatarTempoEmTela(3725)).toBe("1h02min");
  });
});
