import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const estado = vi.hoisted(() => ({ celular: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => estado.celular }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1", email: "ana@marca.com" }, loading: false }) }));
vi.mock("@/hooks/useSponsorAccess", () => ({
  useSponsorAccess: () => ({
    accesses: [{ sponsor_id: "s1", sponsor_name: "Marca Azul" }],
    loading: false,
    hasAccess: true,
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut: vi.fn() } } }));
vi.mock("@/components/Logo", () => ({ Logo: () => null }));

import PortalLayout from "./PortalLayout";

function tela(rota = "/portal/contratos") {
  return render(
    <MemoryRouter initialEntries={[rota]}>
      <Routes>
        <Route path="/portal" element={<PortalLayout />}>
          <Route index element={<p>entregas</p>} />
          <Route path="contratos" element={<p>contratos</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("PortalLayout (MOB-17)", () => {
  beforeEach(() => {
    estado.celular = false;
  });

  it("desktop: abas no cabeçalho, sem barra inferior", () => {
    tela();
    expect(screen.queryByRole("navigation", { name: "Navegação do portal" })).toBeNull();
    expect(screen.getByRole("link", { name: "Contratos" })).toBeInTheDocument();
  });

  it("celular: as três abas viram barra inferior, com a página atual marcada", () => {
    estado.celular = true;
    tela();
    const barra = screen.getByRole("navigation", { name: "Navegação do portal" });
    expect(within(barra).getAllByRole("link").map((l) => l.textContent)).toEqual(["Entregas", "Contratos", "Relatórios"]);
    expect(within(barra).getByRole("link", { name: "Contratos" })).toHaveAttribute("aria-current", "page");
    // As abas do cabeçalho saem: cada destino aparece uma vez só.
    expect(screen.getAllByRole("link", { name: "Contratos" })).toHaveLength(1);
  });
});
