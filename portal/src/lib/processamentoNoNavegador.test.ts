import { describe, expect, it } from "vitest";
import { nomeGerado, progressoGeral, tamanhoDaAnalise } from "./processamentoNoNavegador";

describe("tamanhoDaAnalise", () => {
  it("vídeo deitado: altura em 480", () => {
    expect(tamanhoDaAnalise(1920, 1080)).toEqual({ height: 480 });
    expect(tamanhoDaAnalise(1080, 1080)).toEqual({ height: 480 });
  });

  it("vídeo em pé (celular): largura em 480, para não sair 270×480", () => {
    expect(tamanhoDaAnalise(2160, 3840)).toEqual({ width: 480 });
  });
});

describe("progressoGeral", () => {
  it("cada etapa ocupa a sua faixa da barra", () => {
    expect(progressoGeral("versao_de_analise", 0)).toBe(0);
    expect(progressoGeral("versao_de_analise", 1)).toBe(0.75);
    expect(progressoGeral("audio", 1)).toBe(1);
    expect(progressoGeral("cenas", 2)).toBeCloseTo(0.92);
  });
});

describe("nomeGerado", () => {
  it("troca a extensão pelo sufixo da versão", () => {
    expect(nomeGerado("IMG_5958.mov", "analise", "mp4")).toBe("IMG_5958.analise.mp4");
    expect(nomeGerado("sem-extensao", "sinais", "json")).toBe("sem-extensao.sinais.json");
  });
});
