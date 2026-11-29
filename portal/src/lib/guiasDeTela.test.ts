import { describe, expect, it } from "vitest";
import { FORMATO_DO_ID_DA_TELA, TELAS_COM_GUIA, guiaDaTela, painelAberto } from "./guiasDeTela";

describe("guiaDaTela", () => {
  it("toda tela tem título, explicação e por onde começar", () => {
    for (const tela of TELAS_COM_GUIA) {
      for (const tipo of ["agencia", "marca"] as const) {
        const guia = guiaDaTela(tela, tipo);
        expect(guia.titulo, tela).not.toBe("");
        expect(guia.oQueE, tela).not.toBe("");
        expect(guia.comoComecar.length, tela).toBeGreaterThan(0);
      }
    }
  });

  it("a marca tem texto próprio onde a tela muda para ela", () => {
    expect(guiaDaTela("patrocinadores", "marca").titulo).toBe("Marcas");
    expect(guiaDaTela("patrocinadores", "agencia").titulo).toBe("Patrocinadores");
    expect(guiaDaTela("contratos", "marca").oQueE).toMatch(/a pagar/);
  });

  it("sem texto próprio, a marca usa o da agência", () => {
    expect(guiaDaTela("equipe", "marca")).toEqual(guiaDaTela("equipe", "agencia"));
  });

  it("todo id de tela cabe no formato conferido pelo banco (0050)", () => {
    for (const tela of TELAS_COM_GUIA) {
      expect(FORMATO_DO_ID_DA_TELA.test(tela), tela).toBe(true);
      expect(tela.length).toBeLessThanOrEqual(40);
    }
  });
});

describe("painelAberto", () => {
  const base = { pedidoPeloBotao: false, veioDoGuia: false, dispensado: true as boolean | null };

  it("abre sozinho só quando se sabe que não foi dispensado", () => {
    expect(painelAberto({ ...base, dispensado: false })).toBe(true);
    expect(painelAberto({ ...base, dispensado: true })).toBe(false);
    expect(painelAberto({ ...base, dispensado: null })).toBe(false);
  });

  it("abre pelo botão ou vindo do guia, mesmo dispensado ou sem resposta do banco", () => {
    expect(painelAberto({ ...base, pedidoPeloBotao: true })).toBe(true);
    expect(painelAberto({ ...base, veioDoGuia: true, dispensado: null })).toBe(true);
  });
});
