import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DialogoDeCapacidade } from "./TesteDeCapacidade";

// O teste de capacidade nunca termina aqui: a tela fica em "Testando…".
vi.mock("@/lib/testeDeCapacidade", async (original) => ({
  ...(await original<typeof import("@/lib/testeDeCapacidade")>()),
  testarVideo: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock("@/lib/bancadaDeVideo", async (original) => ({
  ...(await original<typeof import("@/lib/bancadaDeVideo")>()),
  infoDaMaquina: vi.fn(async () => ({ navegador: "teste", nucleos: 8, memoriaGb: 8, cotaDeDiscoBytes: null, webcodecs: true })),
}));

describe("DialogoDeCapacidade", () => {
  it("não anima nada enquanto mede (a animação falseia a velocidade, BP-7.06)", async () => {
    const video = new File([new Uint8Array(10)], "jogo.mp4", { type: "video/mp4" });
    render(<DialogoDeCapacidade videos={[video]} outros={0} aoConfirmar={vi.fn()} aoCancelar={vi.fn()} />);

    expect(await screen.findByText("Testando…")).toBeInTheDocument();
    const dialogo = screen.getByRole("dialog", { name: "Teste dos vídeos nesta máquina" });
    expect(dialogo.querySelector(".animate-spin, .animate-pulse, .animate-ping, .animate-bounce")).toBeNull();
  });
});
