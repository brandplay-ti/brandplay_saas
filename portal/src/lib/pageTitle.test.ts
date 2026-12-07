import { describe, expect, it } from "vitest";
import { TITULO_PADRAO, tituloDaPagina } from "./pageTitle";

describe("tituloDaPagina", () => {
  it("landing usa o título do index.html", () => {
    expect(tituloDaPagina("/")).toBe(TITULO_PADRAO);
  });

  it("acrescenta a marca no fim", () => {
    expect(tituloDaPagina("/dashboard/pipeline")).toBe("Pipeline · Brandplay");
    expect(tituloDaPagina("/auth")).toBe("Entrar · Brandplay");
  });

  it("aceita barra no fim", () => {
    expect(tituloDaPagina("/dashboard/contratos/")).toBe("Contratos · Brandplay");
  });

  it("distingue lista e detalhe", () => {
    expect(tituloDaPagina("/dashboard/propriedades")).toBe("Projetos · Brandplay");
    expect(tituloDaPagina("/dashboard/propriedades/abc-123")).toBe("Projeto · Brandplay");
    expect(tituloDaPagina("/dashboard/brandtrack/marcas")).toBe("Análise por patrocinador · BrandTrack · Brandplay");
    expect(tituloDaPagina("/dashboard/brandtrack/marcas/nike")).toBe("Patrocinador · BrandTrack · Brandplay");
    expect(tituloDaPagina("/dashboard/brandtrack/marcas-esperadas")).toBe("Marcas esperadas · BrandTrack · Brandplay");
  });

  it("dá título às telas de armazenamento do admin", () => {
    expect(tituloDaPagina("/admin/armazenamento")).toBe("Armazenamento · Admin da plataforma · Brandplay");
    expect(tituloDaPagina("/admin/armazenamento/abc-123")).toBe(
      "Armazenamento do cliente · Admin da plataforma · Brandplay",
    );
  });

  it("deixa o media kit público definir o próprio título", () => {
    expect(tituloDaPagina("/p/clube-x")).toBeNull();
  });

  it("rota desconhecida vira página não encontrada", () => {
    expect(tituloDaPagina("/nao-existe")).toBe("Página não encontrada · Brandplay");
    expect(tituloDaPagina("/dashboard/nao-existe")).toBe("Página não encontrada · Brandplay");
  });
});
