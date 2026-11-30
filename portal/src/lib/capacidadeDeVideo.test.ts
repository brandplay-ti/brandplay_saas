import { describe, expect, it } from "vitest";
import { destinoDoArquivo, fatorDeVelocidade, limitePorVez, tempoEstimado } from "./capacidadeDeVideo";

const GB = 1024 ** 3;

describe("fatorDeVelocidade", () => {
  it("é o vídeo processado dividido pelo tempo gasto", () => {
    expect(fatorDeVelocidade(10, 2.5)).toBe(4);
    expect(fatorDeVelocidade(10, 20)).toBe(0.5);
  });
  it("sem dado, é 0", () => {
    expect(fatorDeVelocidade(0, 2)).toBe(0);
    expect(fatorDeVelocidade(10, 0)).toBe(0);
    expect(fatorDeVelocidade(Number.NaN, 2)).toBe(0);
  });
});

describe("limitePorVez", () => {
  it("é taxa do arquivo × fator × 2 horas (D5c)", () => {
    // 10 Mbps = 1.250.000 bytes/s; fator 4; 7.200 s → 36.000.000.000 bytes.
    expect(limitePorVez(1_250_000, 4)).toBe(36_000_000_000);
  });
  it("aceita outro número de horas", () => {
    expect(limitePorVez(1_000, 1, 1)).toBe(3_600_000);
  });
  it("sem velocidade ou sem taxa, é 0", () => {
    expect(limitePorVez(1_250_000, 0)).toBe(0);
    expect(limitePorVez(0, 4)).toBe(0);
  });
});

describe("tempoEstimado", () => {
  it("é a duração dividida pelo fator", () => {
    expect(tempoEstimado(3600, 4)).toBe(900);
  });
  it("sem fator, é null", () => {
    expect(tempoEstimado(3600, 0)).toBeNull();
  });
});

describe("destinoDoArquivo", () => {
  const arquivo = { decodificavel: true, codec: "avc", altura: 1080, tamanhoBytes: 10 * GB };
  const maquina = { memoriaGb: 8, limiteBytes: 40 * GB };

  it("arquivo comum numa máquina medida vai para o navegador", () => {
    expect(destinoDoArquivo(arquivo, maquina)).toEqual({ onde: "navegador" });
  });

  it("formato que o navegador não decodifica vai para o plano B", () => {
    expect(destinoDoArquivo({ ...arquivo, decodificavel: false }, maquina)).toEqual({ onde: "plano_b", motivo: "formato" });
  });

  it("4K ou ProRes com 4 GB de RAM ou menos vai para o plano B", () => {
    const pouca = { ...maquina, memoriaGb: 4 };
    expect(destinoDoArquivo({ ...arquivo, altura: 2160 }, pouca)).toEqual({ onde: "plano_b", motivo: "memoria" });
    expect(destinoDoArquivo({ ...arquivo, codec: "prores" }, pouca)).toEqual({ onde: "plano_b", motivo: "memoria" });
    expect(destinoDoArquivo(arquivo, pouca)).toEqual({ onde: "navegador" });
  });

  it("sem RAM informada (Safari, Firefox), decide a velocidade", () => {
    expect(destinoDoArquivo({ ...arquivo, altura: 2160 }, { ...maquina, memoriaGb: null })).toEqual({ onde: "navegador" });
  });

  it("sem medição de velocidade vai para o plano B", () => {
    expect(destinoDoArquivo(arquivo, { ...maquina, limiteBytes: 0 })).toEqual({ onde: "plano_b", motivo: "sem_medicao" });
  });

  it("arquivo que sozinho passa do limite por vez vai para o plano B", () => {
    expect(destinoDoArquivo({ ...arquivo, tamanhoBytes: 50 * GB }, maquina)).toEqual({ onde: "plano_b", motivo: "tamanho" });
    expect(destinoDoArquivo({ ...arquivo, tamanhoBytes: 40 * GB }, maquina)).toEqual({ onde: "navegador" });
  });
});
