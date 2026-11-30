import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ChavePropriaIa } from "@/lib/chavePropriaIa";

let isAdmin = true;
let chave: { data?: ChavePropriaIa; isLoading: boolean; isError: boolean } = {
  data: { existe: false },
  isLoading: false,
  isError: false,
};
const testar = vi.fn();
const salvar = vi.fn();
const remover = vi.fn();
const confirmar = vi.fn();

vi.mock("@/hooks/useOrganization", () => ({ useOrganization: () => ({ isAdmin }) }));
vi.mock("@/hooks/useConfirm", () => ({ useConfirm: () => confirmar }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useChavePropriaIa", () => ({
  useChavePropriaIa: () => chave,
  useEventosDaChavePropria: () => ({
    data: [
      {
        id: "e1",
        action: "trocada",
        provider: "gemini",
        key_hint: "abcd",
        previous_key_hint: "9999",
        created_at: "2026-11-29T12:00:00Z",
      },
    ],
  }),
  useGestaoDaChavePropria: () => ({
    testar: { mutateAsync: testar, isPending: false },
    salvar: { mutateAsync: salvar, isPending: false },
    remover: { mutateAsync: remover, isPending: false },
  }),
}));

import { ChavePropriaIaCard } from "./ChavePropriaIaCard";

const CHAVE = "sk-teste-0123456789abcd";

beforeEach(() => {
  isAdmin = true;
  chave = { data: { existe: false }, isLoading: false, isError: false };
  testar.mockReset();
  salvar.mockReset();
  remover.mockReset();
  confirmar.mockReset();
});

describe("ChavePropriaIaCard", () => {
  it("membro comum só vê se a organização usa chave própria e de quem", () => {
    isAdmin = false;
    chave = { data: { existe: true, fornecedor: "openai" }, isLoading: false, isError: false };
    render(<ChavePropriaIaCard />);
    expect(screen.getByText(/usa a própria chave de IA \(OpenAI\)/)).toBeTruthy();
    expect(screen.queryByLabelText("Chave de API")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remover chave/ })).toBeNull();
  });

  it("sem chave, owner cadastra: a chave vai para salvar e o campo é de senha", async () => {
    salvar.mockResolvedValue({ existe: true, final_da_chave: "abcd" });
    render(<ChavePropriaIaCard />);

    const campo = screen.getByLabelText("Chave de API") as HTMLInputElement;
    expect(campo.type).toBe("password");
    expect(campo.autocomplete).toBe("new-password");
    const salvarBotao = screen.getByRole("button", { name: "Salvar chave" });
    expect((salvarBotao as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(campo, { target: { value: CHAVE } });
    fireEvent.click(salvarBotao);

    await waitFor(() => expect(salvar).toHaveBeenCalledWith({ fornecedor: "gemini", chave: CHAVE }));
    expect(confirmar).not.toHaveBeenCalled();
    await waitFor(() => expect(campo.value).toBe(""));
  });

  it("testar mostra o final da chave que respondeu", async () => {
    testar.mockResolvedValue({ ok: true, final_da_chave: "abcd" });
    render(<ChavePropriaIaCard />);
    fireEvent.change(screen.getByLabelText("Chave de API"), { target: { value: CHAVE } });
    fireEvent.click(screen.getByRole("button", { name: "Testar conexão" }));
    expect(await screen.findByText(/••••abcd respondeu ao teste/)).toBeTruthy();
  });

  it("com chave em uso mostra estado e final, pede confirmação para trocar e para remover", async () => {
    chave = {
      data: { existe: true, fornecedor: "gemini", final_da_chave: "abcd", estado: "sem_saldo", cadastrada_em: null },
      isLoading: false,
      isError: false,
    };
    confirmar.mockResolvedValue(false);
    render(<ChavePropriaIaCard />);

    expect(screen.getByText("Sem saldo")).toBeTruthy();
    expect(screen.getByText("••••abcd")).toBeTruthy();
    expect(screen.getByText(/no lugar de ••••9999/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Chave de API"), { target: { value: CHAVE } });
    fireEvent.click(screen.getByRole("button", { name: "Trocar chave" }));
    await waitFor(() => expect(confirmar).toHaveBeenCalledTimes(1));
    expect(salvar).not.toHaveBeenCalled();

    confirmar.mockResolvedValue(true);
    remover.mockResolvedValue({ existe: false });
    fireEvent.click(screen.getByRole("button", { name: "Remover chave" }));
    await waitFor(() => expect(remover).toHaveBeenCalledTimes(1));
    expect(confirmar.mock.calls[1][0]).toMatchObject({ destructive: true });
  });

  it("revogada pelo suporte: mostra o aviso e oferece cadastrar outra, sem remover", () => {
    chave = {
      data: { existe: false, fornecedor: "openai", final_da_chave: "1234", estado: "revogada_suporte" },
      isLoading: false,
      isError: false,
    };
    render(<ChavePropriaIaCard />);
    expect(screen.getByText("Revogada pelo suporte")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salvar chave" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remover chave" })).toBeNull();
  });
});
