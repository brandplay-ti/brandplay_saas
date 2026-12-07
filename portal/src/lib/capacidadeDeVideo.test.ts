import { describe, expect, it } from "vitest";
import { destinoDoArquivo, fatorDeVelocidade, formatarDuracao, limitePorVez, planejarEnvio, tempoEstimado } from "./capacidadeDeVideo";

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

describe("planejarEnvio (BP-7.06, RF13)", () => {
  const navegador = { onde: "navegador" } as const;
  const servidor = { onde: "plano_b", motivo: "formato" } as const;

  it("entra na ordem dada enquanto cabe nas 2 horas", () => {
    const plano = planejarEnvio([
      { chave: "a", destino: navegador, segundosEstimados: 3600 },
      { chave: "b", destino: navegador, segundosEstimados: 3000 },
      { chave: "c", destino: navegador, segundosEstimados: 1200 },
    ]);
    expect(plano.agora).toEqual(["a", "b"]);
    expect(plano.proximaVez).toEqual(["c"]);
    expect(plano.segundosAgora).toBe(6600);
  });

  it("um maior que não cabe não impede um menor, mais adiante, de entrar", () => {
    const plano = planejarEnvio(
      [
        { chave: "a", destino: navegador, segundosEstimados: 50 },
        { chave: "b", destino: navegador, segundosEstimados: 60 },
        { chave: "c", destino: navegador, segundosEstimados: 40 },
      ],
      100,
    );
    expect(plano.agora).toEqual(["a", "c"]);
    expect(plano.proximaVez).toEqual(["b"]);
  });

  it("os do servidor sobem agora e não gastam o tempo da máquina", () => {
    const plano = planejarEnvio(
      [
        { chave: "a", destino: servidor, segundosEstimados: null },
        { chave: "b", destino: navegador, segundosEstimados: 100 },
        { chave: "c", destino: navegador, segundosEstimados: null },
      ],
      100,
    );
    expect(plano.servidor).toEqual(["a", "c"]);
    expect(plano.agora).toEqual(["b"]);
    expect(plano.proximaVez).toEqual([]);
  });
});

describe("formatarDuracao", () => {
  it("horas, minutos e segundos sem casas", () => {
    expect(formatarDuracao(3_900)).toBe("1 h 5 min");
    expect(formatarDuracao(150.4)).toBe("2 min 30 s");
    expect(formatarDuracao(40)).toBe("40 s");
    expect(formatarDuracao(null)).toBe("—");
  });
});
