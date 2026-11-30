import { describe, expect, it } from "vitest";
import { arquivoNaoLido, trechoDeAmostra } from "./bancadaDeVideo";

describe("arquivoNaoLido", () => {
  it("vira resultado sem vídeo e não decodificável, com o motivo", () => {
    const info = arquivoNaoLido(new File(["x"], "camera.mxf"), new Error("Input has an unsupported or unrecognizable format."));
    expect(info).toMatchObject({
      nome: "camera.mxf",
      tamanhoBytes: 1,
      conteiner: "não reconhecido",
      video: null,
      decodificavel: false,
      erroDeLeitura: "Input has an unsupported or unrecognizable format.",
    });
  });
});

describe("trechoDeAmostra", () => {
  it("mede 10 s a partir do meio do arquivo", () => {
    expect(trechoDeAmostra(3600)).toEqual({ inicio: 1800, fim: 1810 });
  });
  it("arquivo curto: o trecho cabe no fim", () => {
    expect(trechoDeAmostra(12)).toEqual({ inicio: 2, fim: 12 });
  });
  it("arquivo menor que a amostra: mede o arquivo inteiro", () => {
    expect(trechoDeAmostra(4)).toEqual({ inicio: 0, fim: 4 });
  });
  it("sem duração, trecho vazio", () => {
    expect(trechoDeAmostra(0)).toEqual({ inicio: 0, fim: 0 });
  });
});
