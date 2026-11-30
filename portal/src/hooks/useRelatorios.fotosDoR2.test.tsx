import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const chamadas: [string, ...unknown[]][] = [];
let linhas: unknown[] = [];
let invocacao: { data: unknown; error: unknown } = { data: { url: "https://r2/assinada" }, error: null };
const invocacoes: { nome: string; body: unknown }[] = [];

/** Encadeamento do PostgREST: registra cada chamada e resolve com `linhas`. */
function consulta() {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order", "update"]) {
    q[m] = (...args: unknown[]) => {
      chamadas.push([m, ...args]);
      return q;
    };
  }
  q.then = (resolver: (v: unknown) => unknown) => Promise.resolve({ data: linhas, error: null }).then(resolver);
  return q;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (tabela: string) => {
      chamadas.push(["from", tabela]);
      return consulta();
    },
    functions: {
      invoke: (nome: string, opcoes: { body: unknown }) => {
        invocacoes.push({ nome, body: opcoes.body });
        return Promise.resolve(invocacao);
      },
    },
  },
}));

import { useFotosDoR2, useSalvarFotoDoR2, useUrlDaFotoDoR2 } from "./useRelatorios";

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const foto = (id: string, objetos: { variant: string; status: string }[]) => ({
  id,
  file_name: `${id}.jpg`,
  caption: null,
  event_id: null,
  sponsor_id: null,
  tags: [],
  contains_minors: false,
  in_report: false,
  created_at: "2026-11-29T12:00:00Z",
  objetos,
});

beforeEach(() => {
  chamadas.length = 0;
  invocacoes.length = 0;
  linhas = [];
  invocacao = { data: { url: "https://r2/assinada" }, error: null };
});

describe("useFotosDoR2", () => {
  it("lê as fotos ativas do projeto e deixa só as que têm a versão relatorio enviada", async () => {
    linhas = [
      foto("pronta", [{ variant: "original", status: "enviado" }, { variant: "relatorio", status: "enviado" }]),
      foto("so-original", [{ variant: "original", status: "enviado" }]),
      foto("enviando", [{ variant: "relatorio", status: "enviando" }]),
    ];
    const { result } = renderHook(() => useFotosDoR2("p1"), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.map((f) => f.id)).toEqual(["pronta"]);
    expect(result.current.data?.[0]).not.toHaveProperty("objetos");
    expect(chamadas).toContainEqual(["from", "edition_media"]);
    expect(chamadas).toContainEqual(["eq", "property_id", "p1"]);
    expect(chamadas).toContainEqual(["eq", "kind", "foto"]);
    expect(chamadas).toContainEqual(["is", "archived_at", null]);
  });
});

describe("useSalvarFotoDoR2", () => {
  it("grava a curadoria na linha da mídia, sem mandar organização", async () => {
    const { result } = renderHook(() => useSalvarFotoDoR2("p1"), { wrapper: wrapper() });
    await act(() => result.current.mutateAsync({ id: "m1", in_report: true, contains_minors: true }));
    expect(chamadas).toContainEqual(["update", { in_report: true, contains_minors: true }]);
    expect(chamadas).toContainEqual(["eq", "id", "m1"]);
  });
});

describe("useUrlDaFotoDoR2", () => {
  it("pede à midia-r2 a URL de leitura da versão relatorio", async () => {
    const { result } = renderHook(() => useUrlDaFotoDoR2("m1"), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data).toBe("https://r2/assinada"));
    expect(invocacoes).toEqual([{ nome: "midia-r2", body: { acao: "ler", media_id: "m1", variante: "relatorio" } }]);
  });

  it("erro da função vira erro com a mensagem dela", async () => {
    invocacao = { data: { error: "Esta versão do arquivo ainda não foi enviada." }, error: new Error("non-2xx") };
    const { result } = renderHook(() => useUrlDaFotoDoR2("m1"), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toMatch(/ainda não foi enviada/);
  });
});
