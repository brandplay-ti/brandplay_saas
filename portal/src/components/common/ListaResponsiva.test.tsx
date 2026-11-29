import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Pencil, Trash2 } from "lucide-react";

let celular = false;
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => celular }));

import { ListaResponsiva, type ColunaDaLista } from "./ListaResponsiva";

type Linha = {
  id: string;
  titulo: string;
  marca: string;
  tipo: string;
  status: string;
  bloqueada?: boolean;
};

const ITENS: Linha[] = [
  { id: "1", titulo: "Placa de LED", marca: "Marca Azul", tipo: "LED", status: "Pendente" },
  {
    id: "2",
    titulo: "Post nas redes",
    marca: "Marca Verde",
    tipo: "Post",
    status: "Aprovada",
    bloqueada: true,
  },
];

const COLUNAS: ColunaDaLista<Linha>[] = [
  { id: "titulo", cabecalho: "Entrega", papel: "titulo", celula: (l) => l.titulo },
  {
    id: "marca",
    cabecalho: "Marca",
    rotulo: "Marca",
    celula: (l) => l.marca,
    celulaNoCartao: (l) => `${l.marca} · ${l.tipo}`,
  },
  { id: "tipo", cabecalho: "Tipo", papel: "oculta", celula: (l) => l.tipo },
  { id: "status", cabecalho: "Status", papel: "status", celula: (l) => l.status },
];

function tela() {
  const abrir = vi.fn();
  const editar = vi.fn();
  const excluir = vi.fn();
  render(
    <ListaResponsiva
      itens={ITENS}
      colunas={COLUNAS}
      chave={(l) => l.id}
      onAbrir={abrir}
      nomeDoItem="entrega"
      acoes={[
        { rotulo: "Editar", icone: Pencil, onSelect: editar },
        {
          rotulo: "Excluir",
          icone: Trash2,
          onSelect: excluir,
          destrutiva: true,
          visivel: (l) => !l.bloqueada,
        },
      ]}
    />,
  );
  return { abrir, editar, excluir };
}

describe("ListaResponsiva no desktop", () => {
  beforeEach(() => {
    celular = false;
  });

  it("monta a tabela com todas as colunas e a de ações", () => {
    tela();
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Entrega",
      "Marca",
      "Tipo",
      "Status",
      "Ações",
    ]);
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });

  it("clique na linha abre e o botão de ação não abre a linha", () => {
    const { abrir, editar } = tela();
    fireEvent.click(screen.getByText("Placa de LED"));
    expect(abrir).toHaveBeenCalledWith(ITENS[0]);
    abrir.mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: "Editar entrega" })[0]);
    expect(editar).toHaveBeenCalledWith(ITENS[0]);
    expect(abrir).not.toHaveBeenCalled();
  });

  it("ação escondida para a linha não aparece", () => {
    tela();
    expect(screen.getAllByRole("button", { name: "Excluir entrega" })).toHaveLength(1);
  });
});

describe("ListaResponsiva no celular", () => {
  beforeEach(() => {
    celular = true;
  });

  it("um cartão por linha, sem tabela, com título, status e metadado", () => {
    tela();
    expect(screen.queryByRole("table")).toBeNull();
    const cartoes = screen.getAllByRole("listitem");
    expect(cartoes).toHaveLength(2);
    const primeiro = within(cartoes[0]);
    expect(primeiro.getByText("Placa de LED")).toBeInTheDocument();
    expect(primeiro.getByText("Pendente")).toBeInTheDocument();
    expect(primeiro.getByText("Marca Azul · LED")).toBeInTheDocument();
    // Coluna oculta não vira metadado.
    expect(primeiro.queryByText(/^LED$/)).toBeNull();
  });

  it("o cartão inteiro abre o item, pelo toque e pelo teclado", () => {
    const { abrir } = tela();
    const area = within(screen.getAllByRole("listitem")[0]).getByRole("button", {
      name: /Placa de LED/,
    });
    fireEvent.click(area);
    fireEvent.keyDown(area, { key: "Enter" });
    expect(abrir).toHaveBeenCalledTimes(2);
  });

  it("as ações ficam no menu ⋮ com as mesmas regras da tabela", async () => {
    tela();
    const segundo = within(screen.getAllByRole("listitem")[1]);
    const menu = segundo.getByRole("button", { name: "Ações de entrega" });
    // O DropdownMenu do Radix abre pelo teclado no jsdom (o pointerdown dele exige pointerType).
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Editar" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Excluir" })).toBeNull();
  });
});
