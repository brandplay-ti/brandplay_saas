import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => true }));

import { PipelineMobile, type OportunidadeNoCelular } from "./PipelineMobile";

type Etapa = "prospect" | "reuniao" | "perdido";
type Opp = OportunidadeNoCelular<Etapa>;

const ETAPAS = [
  { id: "prospect" as const, label: "Prospect", color: "bg-muted" },
  { id: "reuniao" as const, label: "Reunião", color: "bg-info" },
  { id: "perdido" as const, label: "Perdido", color: "bg-destructive" },
];

const opp = (id: string, brand: string, stage: Etapa, value: number): Opp => ({
  id,
  brand,
  stage,
  value,
  property_id: "p1",
  assignee_id: null,
  expected_close_date: "2026-12-29",
});

const POR_ETAPA: Record<Etapa, Opp[]> = {
  prospect: [opp("1", "Marca Azul", "prospect", 150000), opp("2", "Marca Verde", "prospect", 80000)],
  reuniao: [],
  perdido: [],
};
const TOTAIS: Record<Etapa, number> = { prospect: 230000, reuniao: 0, perdido: 0 };

function Tela({ onMover, onAbrir = vi.fn() }: { onMover?: (o: Opp, e: Etapa) => void; onAbrir?: (id: string) => void }) {
  const [etapa, setEtapa] = useState<Etapa>("prospect");
  return (
    <PipelineMobile
      etapas={ETAPAS}
      porEtapa={POR_ETAPA}
      totais={TOTAIS}
      etapa={etapa}
      onEtapa={setEtapa}
      onAbrir={onAbrir}
      onMover={onMover}
      nomeDoProjeto={() => "Copa Sul"}
      nomeDoResponsavel={() => null}
      formatarValor={(v) => `R$ ${v}`}
    />
  );
}

describe("PipelineMobile", () => {
  it("chips mostram quantidade e total, e a etapa escolhida lista os cartões dela", () => {
    render(<Tela onMover={vi.fn()} />);
    const etapas = screen.getByRole("list", { name: "Etapas do funil" });
    const prospect = within(etapas).getByRole("button", { name: /Prospect/ });
    expect(prospect).toHaveAttribute("aria-pressed", "true");
    expect(prospect).toHaveTextContent("2");
    expect(prospect).toHaveTextContent("R$ 230000");
    expect(screen.getByText("Marca Azul")).toBeInTheDocument();

    fireEvent.click(within(etapas).getByRole("button", { name: /Reunião/ }));
    expect(screen.getByText("Nada em Reunião")).toBeInTheDocument();
    expect(screen.queryByText("Marca Azul")).toBeNull();
  });

  it("o cartão abre a oportunidade", () => {
    const abrir = vi.fn();
    render(<Tela onMover={vi.fn()} onAbrir={abrir} />);
    fireEvent.click(screen.getByText("Marca Azul"));
    expect(abrir).toHaveBeenCalledWith("1");
  });

  it("Mover abre a gaveta de etapas e chama o mesmo movimento do arraste", async () => {
    const mover = vi.fn();
    render(<Tela onMover={mover} />);
    fireEvent.click(screen.getByRole("button", { name: "Mover Marca Verde de etapa" }));
    const gaveta = await screen.findByRole("dialog", { name: "Mover para…" });
    expect(within(gaveta).getByRole("button", { name: /Prospect/ })).toBeDisabled();
    fireEvent.click(within(gaveta).getByRole("button", { name: /Perdido/ }));
    expect(mover).toHaveBeenCalledWith(POR_ETAPA.prospect[1], "perdido");
  });

  it("quem só lê o funil não vê Mover", () => {
    render(<Tela />);
    expect(screen.queryByRole("button", { name: /^Mover/ })).toBeNull();
  });
});
