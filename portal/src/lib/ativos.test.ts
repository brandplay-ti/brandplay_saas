import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAVE_DAS_CATEGORIAS_DE_ATIVO,
  ativosParaAlocar,
  categoriasDeAtivo,
  lerCategoriasPersonalizadas,
  problemaDoNovoAtivo,
  type AtivoDoCatalogo,
} from "./ativos";

// O `localStorage` do Node mais novo encobre o do jsdom (como em filtrosSalvos.test).
const armazenado = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => armazenado.get(k) ?? null,
  setItem: (k: string, v: string) => void armazenado.set(k, v),
  removeItem: (k: string) => void armazenado.delete(k),
  clear: () => armazenado.clear(),
});

const ativo = (id: string, name: string, category = "Placa"): AtivoDoCatalogo => ({
  id,
  name,
  category,
  unit_value: 0,
  quantity: 1,
});

describe("categoriasDeAtivo", () => {
  it("junta padrão, personalizadas e usadas, sem repetir e com Outro por último", () => {
    const lista = categoriasDeAtivo(["Backdrop", "Placa"], ["Uniforme", null, undefined, "Backdrop"]);
    expect(lista.at(-1)).toBe("Outro");
    expect(lista).toContain("Backdrop");
    expect(lista).toContain("Uniforme");
    expect(lista.filter((c) => c === "Placa")).toHaveLength(1);
    expect(lista.slice(0, -1)).toEqual([...lista.slice(0, -1)].sort((a, b) => a.localeCompare(b, "pt-BR")));
  });
});

describe("lerCategoriasPersonalizadas", () => {
  beforeEach(() => localStorage.clear());

  it("lê só os textos da lista salva", () => {
    localStorage.setItem(CHAVE_DAS_CATEGORIAS_DE_ATIVO, JSON.stringify(["Backdrop", 3, null, "Totem"]));
    expect(lerCategoriasPersonalizadas()).toEqual(["Backdrop", "Totem"]);
  });

  it("devolve vazio sem nada salvo, com JSON inválido ou com outro tipo", () => {
    expect(lerCategoriasPersonalizadas()).toEqual([]);
    localStorage.setItem(CHAVE_DAS_CATEGORIAS_DE_ATIVO, "{quebrado");
    expect(lerCategoriasPersonalizadas()).toEqual([]);
    localStorage.setItem(CHAVE_DAS_CATEGORIAS_DE_ATIVO, JSON.stringify({ a: 1 }));
    expect(lerCategoriasPersonalizadas()).toEqual([]);
  });
});

describe("ativosParaAlocar", () => {
  const catalogo = [ativo("1", "Placa de LED"), ativo("2", "Camisa frente", "Camisa"), ativo("3", "Ação em quadra", "Ações")];

  it("tira os já alocados e ordena por nome", () => {
    expect(ativosParaAlocar(catalogo, new Set(["2"]), "").map((a) => a.id)).toEqual(["3", "1"]);
  });

  it("busca por nome ou categoria sem acento nem maiúscula", () => {
    expect(ativosParaAlocar(catalogo, new Set(), "acao").map((a) => a.id)).toEqual(["3"]);
    expect(ativosParaAlocar(catalogo, new Set(), "  CAMISA ").map((a) => a.id)).toEqual(["2"]);
    expect(ativosParaAlocar(catalogo, new Set(), "acoes").map((a) => a.id)).toEqual(["3"]);
  });

  it("devolve vazio quando tudo já está no projeto", () => {
    expect(ativosParaAlocar(catalogo, new Set(["1", "2", "3"]), "")).toEqual([]);
  });
});

describe("problemaDoNovoAtivo", () => {
  const valido = { nome: "Placa", categoria: "Placa", valorUnitario: "1500.00", quantidade: "2" };

  it("aceita o cadastro completo e valor vazio como zero", () => {
    expect(problemaDoNovoAtivo(valido)).toBeNull();
    expect(problemaDoNovoAtivo({ ...valido, valorUnitario: "" })).toBeNull();
  });

  it("recusa nome em branco, sem categoria e quantidade menor que 1", () => {
    expect(problemaDoNovoAtivo({ ...valido, nome: "   " })).toMatch(/nome/);
    expect(problemaDoNovoAtivo({ ...valido, categoria: "" })).toMatch(/categoria/);
    expect(problemaDoNovoAtivo({ ...valido, quantidade: "0" })).toMatch(/quantidade/);
    expect(problemaDoNovoAtivo({ ...valido, quantidade: "" })).toMatch(/quantidade/);
  });
});
