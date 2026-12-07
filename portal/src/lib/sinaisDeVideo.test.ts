import { describe, expect, it } from "vitest";
import {
  DetectorDeCena,
  diferencaDeHistograma,
  emDecibeis,
  EnergiaPorJanela,
  histogramaDeLuminancia,
  misturarEmMono,
  momentosDeAmostra,
  montarSinais,
  PISO_DB,
} from "./sinaisDeVideo";

const quadro = (r: number, g: number, b: number, pixels = 16) => {
  const d = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels; i++) d.set([r, g, b, 255], i * 4);
  return d;
};

describe("histograma de luminância", () => {
  it("soma 1 e põe preto e branco nas pontas", () => {
    const preto = histogramaDeLuminancia(quadro(0, 0, 0));
    const branco = histogramaDeLuminancia(quadro(255, 255, 255));
    expect(preto[0]).toBe(1);
    expect(branco[branco.length - 1]).toBe(1);
    expect([...preto].reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });

  it("quadro vazio dá histograma zerado, sem dividir por zero", () => {
    expect([...histogramaDeLuminancia(new Uint8ClampedArray(0))].every((v) => v === 0)).toBe(true);
  });
});

describe("diferença entre histogramas", () => {
  it("vai de 0 (iguais) a 1 (nada em comum)", () => {
    const preto = histogramaDeLuminancia(quadro(0, 0, 0));
    const branco = histogramaDeLuminancia(quadro(255, 255, 255));
    expect(diferencaDeHistograma(preto, preto)).toBe(0);
    expect(diferencaDeHistograma(preto, branco)).toBe(1);
  });

  it("recusa tamanhos diferentes", () => {
    expect(() => diferencaDeHistograma(new Float32Array(2), new Float32Array(3))).toThrow();
  });
});

describe("detector de troca de cena", () => {
  it("marca só a mudança que passa do limiar, com o tempo do quadro novo", () => {
    const d = new DetectorDeCena(0.35);
    const escuro = histogramaDeLuminancia(quadro(20, 20, 20));
    const quaseEscuro = histogramaDeLuminancia(quadro(22, 22, 22));
    const claro = histogramaDeLuminancia(quadro(230, 230, 230));
    d.adicionar(0, escuro);
    d.adicionar(0.5, quaseEscuro);
    d.adicionar(1, claro);
    expect(d.trocas).toEqual([{ t: 1, intensidade: 1 }]);
  });
});

describe("momentos de amostra", () => {
  it("cobre a duração no passo pedido, sem passar do fim", () => {
    expect([...momentosDeAmostra(2, 2)]).toEqual([0, 0.5, 1, 1.5]);
    expect([...momentosDeAmostra(0, 2)]).toEqual([]);
  });
});

describe("energia do áudio por janela", () => {
  it("fecha uma janela a cada segundo, mesmo com blocos de tamanhos variados", () => {
    const e = new EnergiaPorJanela(4, 1);
    e.adicionar(new Float32Array([1, 1, 1]));
    e.adicionar(new Float32Array([1, 0.5, 0.5]));
    e.adicionar(new Float32Array([0.5, 0.5]));
    // Janela 1: quatro amostras de 1 → 0 dBFS. Janela 2: quatro de 0,5 → -6 dBFS.
    expect(e.terminar()).toEqual([0, -6]);
  });

  it("a janela incompleta do fim também conta, e silêncio vira o piso", () => {
    const e = new EnergiaPorJanela(4, 1);
    e.adicionar(new Float32Array([0, 0]));
    expect(e.terminar()).toEqual([PISO_DB]);
  });

  it("recusa taxa de amostragem inválida", () => {
    expect(() => new EnergiaPorJanela(0)).toThrow();
  });
});

describe("mistura em mono e decibéis", () => {
  it("faz a média dos canais", () => {
    expect([...misturarEmMono([new Float32Array([1, 0]), new Float32Array([0, 0])])]).toEqual([0.5, 0]);
    expect(misturarEmMono([])).toHaveLength(0);
  });

  it("converte RMS em dBFS com piso", () => {
    expect(emDecibeis(1)).toBe(0);
    expect(emDecibeis(0)).toBe(PISO_DB);
    expect(emDecibeis(1e-9)).toBe(PISO_DB);
  });
});

describe("JSON dos sinais", () => {
  it("tem versão, origem e o áudio nulo quando não há", () => {
    const s = montarSinais({ duracaoSegundos: 12.34567, trocas: [], energia: null, agora: new Date("2026-12-06T00:00:00Z") });
    expect(s).toMatchObject({ versao: 1, origem: "navegador", duracaoSegundos: 12.346, audio: null, geradoEm: "2026-12-06T00:00:00.000Z" });
    expect(s.cenas.trocas).toEqual([]);
  });
});
