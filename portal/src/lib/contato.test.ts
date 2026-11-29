import { describe, expect, it } from "vitest";
import { linksDeContato, telefoneInternacional } from "./contato";

describe("telefoneInternacional", () => {
  it("celular brasileiro com DDD ganha o 55", () => {
    expect(telefoneInternacional("(11) 98765-4321")).toBe("5511987654321");
  });

  it("fixo com DDD e zero na frente", () => {
    expect(telefoneInternacional("011 3456-7890")).toBe("551134567890");
  });

  it("com + fica com o DDI informado", () => {
    expect(telefoneInternacional("+1 (415) 555-0100")).toBe("14155550100");
    expect(telefoneInternacional("+55 21 99999-0000")).toBe("5521999990000");
  });

  it("vazio ou curto demais não vira número", () => {
    expect(telefoneInternacional("")).toBeNull();
    expect(telefoneInternacional(null)).toBeNull();
    expect(telefoneInternacional("ramal 12")).toBeNull();
  });
});

describe("linksDeContato", () => {
  it("monta tel:, wa.me e mailto: do contato", () => {
    expect(linksDeContato({ phone: "(11) 98765-4321", email: "ana@marca.com.br" })).toEqual({
      ligar: "tel:+5511987654321",
      whatsapp: "https://wa.me/5511987654321",
      email: "mailto:ana@marca.com.br",
    });
  });

  it("só gera o que existe", () => {
    expect(linksDeContato({ phone: null, email: "ana@marca.com.br" })).toEqual({
      ligar: null,
      whatsapp: null,
      email: "mailto:ana@marca.com.br",
    });
    expect(linksDeContato({ phone: "", email: "não tem" })).toEqual({ ligar: null, whatsapp: null, email: null });
    expect(linksDeContato(null)).toEqual({ ligar: null, whatsapp: null, email: null });
  });
});
