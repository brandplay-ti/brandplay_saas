import { describe, expect, it } from "vitest";
import type { InfoDoArquivo } from "./bancadaDeVideo";
import {
  assinaturaDoFormato,
  CHAVE_DAS_MEDICOES,
  CHAVES_ANTIGAS,
  descreverFormato,
  gravarMedicao,
  lerMedicoes,
  VALIDADE_DA_MEDICAO_DIAS,
} from "./testeDeCapacidade";

const info = (extra: Partial<InfoDoArquivo> = {}): InfoDoArquivo => ({
  nome: "IMG_1.MOV",
  tamanhoBytes: 100,
  conteiner: "QuickTime File Format",
  duracaoSegundos: 10,
  video: { codec: "hevc", codecCompleto: "hvc1", largura: 1920, altura: 1080, quadrosPorSegundo: 29.97, taxaBitsVideo: 1, hdr: false },
  audio: null,
  decodificavel: true,
  aceleradoPorHardware: true,
  ...extra,
});

describe("assinatura do formato", () => {
  it("junta contêiner, codec, resolução e quadros por segundo arredondados", () => {
    expect(assinaturaDoFormato(info())).toBe("QuickTime File Format|hevc|1920x1080|30");
  });

  it("arquivo sem vídeo ou que não decodifica não tem assinatura (não se mede)", () => {
    expect(assinaturaDoFormato(info({ video: null }))).toBeNull();
    expect(assinaturaDoFormato(info({ decodificavel: false }))).toBeNull();
  });
});

describe("medições salvas no navegador", () => {
  const agora = new Date("2026-12-06T12:00:00Z");

  it("grava e lê de volta pelo formato", () => {
    const bruto = gravarMedicao(null, "Chrome", "f1", 3.2, agora);
    expect(lerMedicoes(bruto, "Chrome", agora)).toEqual({ f1: 3.2 });
  });

  it("outro navegador começa do zero", () => {
    const bruto = gravarMedicao(null, "Chrome", "f1", 3.2, agora);
    expect(lerMedicoes(bruto, "Firefox", agora)).toEqual({});
    expect(JSON.parse(gravarMedicao(bruto, "Firefox", "f2", 1, agora)).porFormato).toEqual({ f2: expect.any(Object) });
  });

  it("descarta medição vencida, fator inválido e conteúdo corrompido", () => {
    const velho = new Date(agora.getTime() - (VALIDADE_DA_MEDICAO_DIAS + 1) * 86_400_000);
    let bruto = gravarMedicao(null, "Chrome", "velho", 2, velho);
    bruto = gravarMedicao(bruto, "Chrome", "novo", 4, agora);
    bruto = gravarMedicao(bruto, "Chrome", "zero", 0, agora);
    expect(lerMedicoes(bruto, "Chrome", agora)).toEqual({ novo: 4 });
    expect(lerMedicoes("{lixo", "Chrome", agora)).toEqual({});
    expect(gravarMedicao("{lixo", "Chrome", "f", 1, agora)).toContain('"f"');
  });
});

describe("descreverFormato", () => {
  it("codec, altura (também no vídeo em pé) e duração", () => {
    expect(descreverFormato(info({ duracaoSegundos: 150 }))).toBe("HEVC · 1080p · 2 min 30 s");
    const emPe = info({ video: { ...info().video!, codec: "avc", largura: 1080, altura: 1920 } });
    expect(descreverFormato(emPe)).toBe("H.264 · 1080p · 10 s");
  });

  it("arquivo que não abre diz isso", () => {
    expect(descreverFormato(info({ video: null, erroDeLeitura: "x" }))).toBe("Arquivo que o navegador não abre");
  });
});

describe("chave das medições", () => {
  it("a chave nova descarta as medições feitas com o ícone girando (2026-12-08)", () => {
    expect(CHAVE_DAS_MEDICOES).not.toBe("brandplay:capacidade-video");
    expect(CHAVES_ANTIGAS).toContain("brandplay:capacidade-video");
  });
});
