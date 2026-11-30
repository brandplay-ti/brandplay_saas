import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const ORG = "a2000000-0000-4000-8000-000000000001";
const USUARIO = "b3000000-0000-4000-8000-000000000002";
const PROJETO = "c4000000-0000-4000-8000-000000000003";

// Registra cada insert por tabela e devolve a resposta configurada para ela.
const inserts: { tabela: string; linha: Record<string, unknown> }[] = [];
const respostas: Record<string, { data: unknown; error: unknown }> = {};

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (tabela: string) => ({
      insert: (linha: Record<string, unknown>) => {
        inserts.push({ tabela, linha });
        const resposta = respostas[tabela] ?? { data: null, error: null };
        const q = {
          select: () => q,
          single: () => Promise.resolve(resposta),
          then: (ok: (v: unknown) => unknown, falha: (e: unknown) => unknown) => Promise.resolve(resposta).then(ok, falha),
        };
        return q;
      },
    }),
  },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: USUARIO } }) }));
vi.mock("@/hooks/useOrganization", () => ({ useOrganization: () => ({ orgId: ORG }) }));

import { useCadastroDeAtivo } from "./useCadastroDeAtivo";

const NOVO = { name: "  Placa de LED  ", category: "Placa", unit_value: 1500, quantity: 2 };

beforeEach(() => {
  inserts.length = 0;
  for (const k of Object.keys(respostas)) delete respostas[k];
  respostas.assets = { data: { id: "ativo-1", name: "Placa de LED" }, error: null };
});

describe("useCadastroDeAtivo.criarAtivo", () => {
  it("grava com organização e dono da sessão e aloca ao projeto", async () => {
    const { result } = renderHook(() => useCadastroDeAtivo());
    const criado = await result.current.criarAtivo(NOVO, PROJETO);

    expect(criado.erroDeAlocacao).toBeNull();
    expect(inserts).toEqual([
      {
        tabela: "assets",
        linha: expect.objectContaining({
          organization_id: ORG,
          owner_id: USUARIO,
          name: "Placa de LED",
          status: "disponivel",
          is_exclusive: false,
          exclusivity_terms: [],
          exclusive_sponsor_id: null,
        }),
      },
      { tabela: "asset_allocations", linha: { asset_id: "ativo-1", property_id: PROJETO, organization_id: ORG } },
    ]);
  });

  it("sem projeto não aloca", async () => {
    const { result } = renderHook(() => useCadastroDeAtivo());
    await result.current.criarAtivo(NOVO);
    expect(inserts.map((i) => i.tabela)).toEqual(["assets"]);
  });

  it("descarta termos e patrocinador de exclusividade quando o ativo não é exclusivo", async () => {
    const { result } = renderHook(() => useCadastroDeAtivo());
    await result.current.criarAtivo({ ...NOVO, exclusivity_terms: ["x"], exclusive_sponsor_id: "p" });
    expect(inserts[0].linha).toMatchObject({ exclusivity_terms: [], exclusive_sponsor_id: null });
  });

  it("devolve o ativo com o erro quando só a alocação falha", async () => {
    const recusa = { message: "new row violates row-level security policy", code: "42501" };
    respostas.asset_allocations = { data: null, error: recusa };
    const { result } = renderHook(() => useCadastroDeAtivo());
    const criado = await result.current.criarAtivo(NOVO, PROJETO);
    expect(criado.ativo).toMatchObject({ id: "ativo-1" });
    expect(criado.erroDeAlocacao).toBe(recusa);
  });

  it("lança o erro quando o ativo não é criado e nem tenta alocar", async () => {
    const recusa = { message: "permission denied", code: "42501" };
    respostas.assets = { data: null, error: recusa };
    const { result } = renderHook(() => useCadastroDeAtivo());
    await expect(result.current.criarAtivo(NOVO, PROJETO)).rejects.toBe(recusa);
    expect(inserts.map((i) => i.tabela)).toEqual(["assets"]);
  });
});

describe("useCadastroDeAtivo.alocarAtivo", () => {
  it("liga o ativo ao projeto na organização ativa e lança a recusa do banco", async () => {
    const { result } = renderHook(() => useCadastroDeAtivo());
    await result.current.alocarAtivo("ativo-9", PROJETO);
    expect(inserts).toEqual([
      { tabela: "asset_allocations", linha: { asset_id: "ativo-9", property_id: PROJETO, organization_id: ORG } },
    ]);

    const recusa = { message: "duplicate key", code: "23505" };
    respostas.asset_allocations = { data: null, error: recusa };
    await expect(result.current.alocarAtivo("ativo-9", PROJETO)).rejects.toBe(recusa);
  });
});
