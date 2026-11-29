import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ListPlus, Phone } from "lucide-react";
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs";

let celular = true;
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => celular }));

import { BarraDeAcoes } from "./BarraDeAcoes";
import { AbasRolaveis } from "./AbasRolaveis";

describe("BarraDeAcoes", () => {
  beforeEach(() => {
    celular = true;
  });

  it("no celular, mostra links e botões e marca o rodapé fixo", () => {
    const tarefa = vi.fn();
    render(
      <BarraDeAcoes
        acoes={[
          { rotulo: "Ligar", icone: Phone, href: "tel:+5511987654321" },
          { rotulo: "Tarefa", icone: ListPlus, onClick: tarefa, principal: true },
        ]}
      />,
    );
    const barra = screen.getByRole("navigation", { name: "Ações rápidas" });
    expect(barra).toHaveAttribute("data-rodape-fixo");
    expect(screen.getByRole("link", { name: "Ligar" })).toHaveAttribute("href", "tel:+5511987654321");
    fireEvent.click(screen.getByRole("button", { name: "Tarefa" }));
    expect(tarefa).toHaveBeenCalled();
  });

  it("link externo (WhatsApp) abre em outra aba", () => {
    render(<BarraDeAcoes acoes={[{ rotulo: "WhatsApp", icone: Phone, href: "https://wa.me/5511987654321" }]} />);
    expect(screen.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("target", "_blank");
  });

  it("no desktop não renderiza", () => {
    celular = false;
    render(<BarraDeAcoes acoes={[{ rotulo: "Ligar", icone: Phone, href: "tel:+551199999999" }]} />);
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("AbasRolaveis", () => {
  it("funciona como TabsList: troca a aba ativa", () => {
    render(
      <Tabs defaultValue="a">
        <AbasRolaveis>
          <TabsTrigger value="a">Resumo</TabsTrigger>
          <TabsTrigger value="b">Contatos</TabsTrigger>
        </AbasRolaveis>
        <TabsContent value="a">conteúdo A</TabsContent>
        <TabsContent value="b">conteúdo B</TabsContent>
      </Tabs>,
    );
    const lista = screen.getByRole("tablist");
    expect(lista.className).toContain("max-md:overflow-x-auto");
    expect(lista.className).toContain("md:flex-wrap");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Contatos" }), { button: 0 });
    expect(screen.getByRole("tab", { name: "Contatos" })).toHaveAttribute("data-state", "active");
    expect(screen.getByText("conteúdo B")).toBeInTheDocument();
  });
});
