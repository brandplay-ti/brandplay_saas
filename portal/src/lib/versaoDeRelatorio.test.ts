import { afterEach, describe, expect, it, vi } from "vitest";
import { LADO_MAIOR, dimensoesDoRelatorio, gerarVersaoDeRelatorio, nomeDaVersaoDeRelatorio } from "./versaoDeRelatorio";

describe("dimensoesDoRelatorio", () => {
  it("reduz até 1600 px no lado maior, mantendo a proporção", () => {
    expect(dimensoesDoRelatorio(6000, 4000)).toEqual({ largura: 1600, altura: 1067 });
    expect(dimensoesDoRelatorio(3024, 4032)).toEqual({ largura: 1200, altura: 1600 });
  });

  it("nunca amplia foto pequena", () => {
    expect(dimensoesDoRelatorio(800, 600)).toEqual({ largura: 800, altura: 600 });
    expect(dimensoesDoRelatorio(LADO_MAIOR, 10)).toEqual({ largura: LADO_MAIOR, altura: 10 });
  });

  it("recusa imagem sem dimensões", () => {
    expect(() => dimensoesDoRelatorio(0, 100)).toThrow();
  });
});

describe("nomeDaVersaoDeRelatorio", () => {
  it("troca a extensão pela do formato gerado", () => {
    expect(nomeDaVersaoDeRelatorio("IMG_0001.HEIC", "image/webp")).toBe("IMG_0001.webp");
    expect(nomeDaVersaoDeRelatorio("capa.final.jpeg", "image/jpeg")).toBe("capa.final.jpg");
    expect(nomeDaVersaoDeRelatorio("sem-extensao", "image/webp")).toBe("sem-extensao.webp");
  });
});

describe("gerarVersaoDeRelatorio", () => {
  afterEach(() => vi.unstubAllGlobals());

  const fotoDe = () => new Blob([new Uint8Array(10)], { type: "image/jpeg" });

  function stubar(opcoes: { webp: boolean; largura?: number; altura?: number }) {
    const fechar = vi.fn();
    const desenhar = vi.fn();
    const criar = vi.fn(async () => ({ width: opcoes.largura ?? 4000, height: opcoes.altura ?? 3000, close: fechar }));
    const telas: Array<{ largura: number; altura: number }> = [];
    class TelaFalsa {
      constructor(readonly width: number, readonly height: number) {
        telas.push({ largura: width, altura: height });
      }
      getContext() {
        return { drawImage: desenhar };
      }
      async convertToBlob({ type }: { type: string }) {
        // Navegador sem WebP devolve PNG, como o canvas de verdade.
        const real = type === "image/webp" && !opcoes.webp ? "image/png" : type;
        return new Blob([new Uint8Array(5)], { type: real });
      }
    }
    vi.stubGlobal("createImageBitmap", criar);
    vi.stubGlobal("OffscreenCanvas", TelaFalsa);
    return { criar, desenhar, fechar, telas };
  }

  it("gera WebP reduzido, com a orientação do EXIF, e libera a imagem", async () => {
    const s = stubar({ webp: true });
    const gerada = await gerarVersaoDeRelatorio(fotoDe(), "gol.jpg");
    expect(gerada).not.toBeNull();
    expect(gerada!.type).toBe("image/webp");
    expect(gerada!.name).toBe("gol.webp");
    expect(s.criar).toHaveBeenCalledWith(expect.any(Blob), { imageOrientation: "from-image" });
    expect(s.telas).toEqual([{ largura: 1600, altura: 1200 }]);
    expect(s.desenhar).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
    expect(s.fechar).toHaveBeenCalled();
  });

  it("cai para JPEG quando o navegador não exporta WebP", async () => {
    stubar({ webp: false });
    const gerada = await gerarVersaoDeRelatorio(fotoDe(), "gol.png");
    expect(gerada?.type).toBe("image/jpeg");
    expect(gerada?.name).toBe("gol.jpg");
  });

  it("devolve null quando o navegador não abre o formato (HEIC, RAW)", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new DOMException("The source image could not be decoded.", "InvalidStateError");
      }),
    );
    expect(await gerarVersaoDeRelatorio(fotoDe(), "IMG_0001.CR3")).toBeNull();
  });
});
