import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { GuiaDePrimeirosPassos } from "@/lib/primeirosPassos";

const ORG = "org-1";
const USUARIO = "user-1";

// Telas já dispensadas que o banco devolve, e o que o portal gravou.
let dispensadas: { data: { page: string }[] | null; error: unknown } = { data: [], error: null };
const gravados: unknown[] = [];
const filtros: [string, unknown][] = [];

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const q = {
        select: () => q,
        eq: (coluna: string, valor: unknown) => {
          filtros.push([coluna, valor]);
          return q;
        },
        upsert: (linha: unknown, opcoes: unknown) => {
          gravados.push({ linha, opcoes });
          return Promise.resolve({ error: null });
        },
        then: (ok: (v: unknown) => unknown, falha: (e: unknown) => unknown) =>
          Promise.resolve(dispensadas).then(ok, falha),
      };
      return q;
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: USUARIO } }) }));
vi.mock("@/hooks/useOrganization", () => ({ useOrganization: () => ({ orgId: ORG, clientType: "agencia" }) }));

let guiaDosPassos: GuiaDePrimeirosPassos | null = null;
vi.mock("@/hooks/usePrimeirosPassos", () => ({
  usePrimeirosPassos: () => ({ guia: guiaDosPassos, carregando: false }),
}));

import { PageHeaderComGuia } from "./PageHeaderComGuia";

const passo = (id: "projeto" | "cotas", concluido: boolean, titulo: string) => ({
  id,
  titulo,
  descricao: "",
  url: id === "projeto" ? "/dashboard/propriedades" : "/dashboard/propriedades/p-1?aba=tiers",
  rotuloDaAcao: "",
  opcional: false,
  concluido,
});

const MostraBusca = () => <span data-testid="busca">{useLocation().search}</span>;

function renderizar(url = "/dashboard/propriedades") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/dashboard/propriedades"
            element={
              <>
                <PageHeaderComGuia guia="projetos" title="Projetos esportivos" />
                <MostraBusca />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  dispensadas = { data: [], error: null };
  gravados.length = 0;
  filtros.length = 0;
  guiaDosPassos = null;
});

describe("PageHeaderComGuia", () => {
  it("abre sozinho no primeiro uso e, ao fechar, grava só a tela (dono vem do banco)", async () => {
    renderizar();
    expect(await screen.findByRole("heading", { name: "Como funciona: Projetos" })).toBeTruthy();
    expect(filtros).toEqual([
      ["organization_id", ORG],
      ["user_id", USUARIO],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Entendi" }));
    expect(screen.queryByRole("heading", { name: /Como funciona/ })).toBeNull();
    await waitFor(() => expect(gravados).toHaveLength(1));
    expect(gravados[0]).toMatchObject({
      linha: { organization_id: ORG, page: "projetos" },
      opcoes: { onConflict: "user_id,organization_id,page" },
    });
    expect((gravados[0] as { linha: Record<string, unknown> }).linha).not.toHaveProperty("user_id");
  });

  it("dispensado, fica fechado e reabre pelo botão sem gravar de novo", async () => {
    dispensadas = { data: [{ page: "projetos" }], error: null };
    renderizar();
    const botao = await screen.findByRole("button", { name: /Como funciona esta tela/ });
    expect(screen.queryByRole("heading", { name: /Como funciona:/ })).toBeNull();

    fireEvent.click(botao);
    expect(screen.getByRole("heading", { name: "Como funciona: Projetos" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar guia da tela" }));
    expect(screen.queryByRole("heading", { name: /Como funciona:/ })).toBeNull();
    expect(gravados).toHaveLength(0);
  });

  it("com erro ao ler o banco não abre sozinho", async () => {
    dispensadas = { data: null, error: { message: "falhou" } };
    renderizar();
    expect(await screen.findByRole("button", { name: /Como funciona esta tela/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Como funciona:/ })).toBeNull();
  });

  it("vindo do guia mostra o passo e, concluído, leva ao próximo; fechar tira o ?passo", async () => {
    dispensadas = { data: [{ page: "projetos" }], error: null };
    guiaDosPassos = {
      passos: [passo("projeto", true, "Cadastre seu primeiro projeto"), passo("cotas", false, "Crie as cotas de patrocínio")],
      concluidos: 1,
      total: 2,
      terminado: false,
    };
    renderizar("/dashboard/propriedades?passo=projeto");

    expect(await screen.findByText("Passo 1 de 2: Cadastre seu primeiro projeto")).toBeTruthy();
    const proximo = screen.getByRole("link", { name: /Próximo: Crie as cotas de patrocínio/ });
    expect(proximo.getAttribute("href")).toBe("/dashboard/propriedades/p-1?aba=tiers&passo=cotas");
    expect(screen.getByRole("link", { name: /Voltar ao guia/ }).getAttribute("href")).toBe("/dashboard");

    fireEvent.click(screen.getByRole("button", { name: "Entendi" }));
    expect(screen.getByTestId("busca").textContent).toBe("");
    expect(gravados).toHaveLength(0);
  });

  it("passo pendente explica que se marca sozinho, sem botão de próximo", async () => {
    guiaDosPassos = {
      passos: [passo("projeto", false, "Cadastre seu primeiro projeto"), passo("cotas", false, "Crie as cotas")],
      concluidos: 0,
      total: 2,
      terminado: false,
    };
    renderizar("/dashboard/propriedades?passo=projeto");
    expect(await screen.findByText(/se marca sozinho/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Próximo/ })).toBeNull();
  });
});
