import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => true }));

import { FiltrosMobile } from "./FiltrosMobile";

describe("FiltrosMobile", () => {
  it("chips mostram o estado e a contagem e chamam o setter da página", () => {
    const alternar = vi.fn();
    render(
      <FiltrosMobile
        chips={[
          { id: "atrasadas", rotulo: "Atrasadas", ativo: true, contagem: 3, onToggle: alternar },
          { id: "em_producao", rotulo: "Em produção", ativo: false, onToggle: vi.fn() },
        ]}
      />,
    );
    const atrasadas = screen.getByRole("button", { name: "Atrasadas 3" });
    expect(atrasadas).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Em produção" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(atrasadas);
    expect(alternar).toHaveBeenCalledTimes(1);
  });

  it("o botão mostra quantos filtros avançados estão ativos e abre a gaveta", async () => {
    const limpar = vi.fn();
    render(
      <FiltrosMobile
        ativosAvancados={2}
        onLimparAvancados={limpar}
        avancados={
          <label>
            Marca
            <input />
          </label>
        }
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Filtros (2)" }));
    const gaveta = await screen.findByRole("dialog", { name: "Filtros" });
    expect(within(gaveta).getByLabelText("Marca")).toBeInTheDocument();
    fireEvent.click(within(gaveta).getByRole("button", { name: "Limpar" }));
    expect(limpar).toHaveBeenCalled();
  });

  it("sem filtro avançado ativo, o botão diz só Filtros", () => {
    render(<FiltrosMobile avancados={<span />} />);
    expect(screen.getByRole("button", { name: "Filtros" })).toBeInTheDocument();
  });
});
