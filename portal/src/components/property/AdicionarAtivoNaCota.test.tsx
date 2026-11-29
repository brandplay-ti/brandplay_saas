import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const criarAtivo = vi.fn();
const alocarAtivo = vi.fn();
const catalogo = [
  { id: "a1", name: "Placa de LED", category: "Placa", unit_value: 0, quantity: 1 },
  { id: "a2", name: "Camisa frente", category: "Camisa", unit_value: 0, quantity: 1 },
];

vi.mock("@/hooks/useCadastroDeAtivo", () => ({
  chaveDoCatalogoDeAtivos: (orgId: string | null) => ["catalogo-de-ativos", orgId],
  useCadastroDeAtivo: () => ({ criarAtivo, alocarAtivo }),
  useCatalogoDeAtivos: (habilitado: boolean) => ({
    data: habilitado ? catalogo : undefined,
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@/hooks/useOrganization", () => ({ useOrganization: () => ({ orgId: "org-1" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AdicionarAtivoNaCota } from "./AdicionarAtivoNaCota";

function renderizar(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  criarAtivo.mockReset();
  alocarAtivo.mockReset();
});

describe("AdicionarAtivoNaCota", () => {
  it("mostra só os ativos do catálogo fora do projeto e inclui o escolhido", async () => {
    alocarAtivo.mockResolvedValue(undefined);
    const onAdicionado = vi.fn();
    renderizar(
      <AdicionarAtivoNaCota propertyId="p1" alocados={[{ id: "a2", category: "Camisa" }]} onAdicionado={onAdicionado} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /do catálogo/i }));
    expect(screen.queryByText("Camisa frente")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Incluir Placa de LED" }));

    await waitFor(() => expect(onAdicionado).toHaveBeenCalledWith("a1"));
    expect(alocarAtivo).toHaveBeenCalledWith("a1", "p1");
  });

  it("cria o ativo no projeto com Enter, sem enviar o formulário da cota", async () => {
    criarAtivo.mockResolvedValue({ ativo: { id: "novo" }, erroDeAlocacao: null });
    const onAdicionado = vi.fn();
    const enviarCota = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    renderizar(
      <form onSubmit={enviarCota}>
        <AdicionarAtivoNaCota propertyId="p1" alocados={[]} onAdicionado={onAdicionado} />
      </form>,
    );

    fireEvent.click(screen.getByRole("button", { name: /novo ativo/i }));
    const nome = screen.getByLabelText("Nome *");
    fireEvent.change(nome, { target: { value: "Totem" } });
    fireEvent.keyDown(nome, { key: "Enter" });

    await waitFor(() => expect(onAdicionado).toHaveBeenCalledWith("novo"));
    expect(criarAtivo).toHaveBeenCalledWith(expect.objectContaining({ name: "Totem", quantity: 1, unit_value: 0 }), "p1");
    expect(enviarCota).not.toHaveBeenCalled();
  });

  it("não marca na cota quando o ativo é criado mas a alocação falha", async () => {
    criarAtivo.mockResolvedValue({ ativo: { id: "novo" }, erroDeAlocacao: { message: "recusado" } });
    const onAdicionado = vi.fn();
    renderizar(<AdicionarAtivoNaCota propertyId="p1" alocados={[]} onAdicionado={onAdicionado} />);

    fireEvent.click(screen.getByRole("button", { name: /novo ativo/i }));
    fireEvent.change(screen.getByLabelText("Nome *"), { target: { value: "Totem" } });
    fireEvent.click(screen.getByRole("button", { name: /criar e incluir/i }));

    await waitFor(() => expect(criarAtivo).toHaveBeenCalled());
    expect(onAdicionado).not.toHaveBeenCalled();
  });
});
