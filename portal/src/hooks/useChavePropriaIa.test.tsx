import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const invocacoes: { nome: string; body: Record<string, unknown> }[] = [];
let resposta: { data: unknown; error: unknown } = { data: { ok: true, final_da_chave: "abcd" }, error: null };
const rpcs: [string, unknown][] = [];

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: {
      invoke: (nome: string, opcoes: { body: Record<string, unknown> }) => {
        invocacoes.push({ nome, body: opcoes.body });
        return Promise.resolve(resposta);
      },
    },
    rpc: (nome: string, args: unknown) => {
      rpcs.push([nome, args]);
      return Promise.resolve({ data: { existe: true, fornecedor: "gemini" }, error: null });
    },
  },
}));
vi.mock("@/hooks/useOrganization", () => ({ useOrganization: () => ({ orgId: "org-1" }) }));

import { ErroDaChavePropria, useChavePropriaIa, useGestaoDaChavePropria } from "./useChavePropriaIa";

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  invocacoes.length = 0;
  rpcs.length = 0;
  resposta = { data: { ok: true, final_da_chave: "abcd" }, error: null };
});

describe("useChavePropriaIa", () => {
  it("lê o resumo pela ia_chave_propria da organização ativa", async () => {
    const { result } = renderHook(() => useChavePropriaIa(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(rpcs).toEqual([["ia_chave_propria", { _org_id: "org-1" }]]);
    expect(result.current.data).toEqual({ existe: true, fornecedor: "gemini" });
  });
});

describe("useGestaoDaChavePropria", () => {
  it("testar, salvar e remover chamam a ia-chave-propria com a ação e a organização ativa", async () => {
    const { result } = renderHook(() => useGestaoDaChavePropria(), { wrapper: wrapper() });
    await act(() => result.current.testar.mutateAsync({ fornecedor: "openai", chave: "sk-1234567890ab" }));
    await act(() => result.current.salvar.mutateAsync({ fornecedor: "openai", chave: "sk-1234567890ab" }));
    await act(() => result.current.remover.mutateAsync());
    expect(invocacoes).toEqual([
      { nome: "ia-chave-propria", body: { acao: "testar", organization_id: "org-1", fornecedor: "openai", chave: "sk-1234567890ab" } },
      { nome: "ia-chave-propria", body: { acao: "salvar", organization_id: "org-1", fornecedor: "openai", chave: "sk-1234567890ab" } },
      { nome: "ia-chave-propria", body: { acao: "remover", organization_id: "org-1" } },
    ]);
  });

  it("erro da função vira ErroDaChavePropria com a mensagem e o código dela", async () => {
    resposta = { data: { error: "Só owner ou admin da organização gerencia a chave de IA.", code: "sem_permissao" }, error: null };
    const { result } = renderHook(() => useGestaoDaChavePropria(), { wrapper: wrapper() });
    let erro: unknown;
    await act(async () => {
      try {
        await result.current.remover.mutateAsync();
      } catch (e) {
        erro = e;
      }
    });
    expect(erro).toBeInstanceOf(ErroDaChavePropria);
    expect((erro as ErroDaChavePropria).message).toMatch(/owner ou admin/);
    expect((erro as ErroDaChavePropria).code).toBe("sem_permissao");
  });
});
