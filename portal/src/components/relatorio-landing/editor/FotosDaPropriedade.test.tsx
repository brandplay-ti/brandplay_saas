import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { FotoDoR2 } from "@/hooks/useRelatorios";

let fotosDoR2: { data?: FotoDoR2[]; isLoading: boolean; isError: boolean } = { data: [], isLoading: false, isError: false };
let urlDaFoto: { data?: string; isError: boolean } = { data: "https://r2/assinada", isError: false };
const salvarDoR2 = vi.fn();
const salvarDaGaleria = vi.fn();

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://galeria/${path}` } }) }) },
  },
}));
// Foto no R2 passa pela arquivos-r2 (0062); aqui as fotos são do bucket antigo.
vi.mock("@/hooks/useUrlsDosArquivos", () => ({ useUrlsDosArquivos: () => new Map<string, string>() }));
vi.mock("@/hooks/useRelatorios", () => ({
  useFotosDaPropriedade: () => ({
    data: [
      {
        id: "g1",
        storage_path: "x/g1.jpg",
        caption: "Da galeria",
        event_id: null,
        sponsor_id: null,
        tags: [],
        contains_minors: false,
      },
    ],
    isLoading: false,
  }),
  useSalvarFoto: () => ({ mutate: salvarDaGaleria }),
  useEnviarFotos: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useFotosDoR2: () => fotosDoR2,
  useSalvarFotoDoR2: () => ({ mutate: salvarDoR2 }),
  useUrlDaFotoDoR2: () => urlDaFoto,
}));

import { FotosDaPropriedade } from "./FotosDaPropriedade";

const fotoDoR2 = (campos: Partial<FotoDoR2> = {}): FotoDoR2 => ({
  id: "r1",
  file_name: "abertura-01.jpg",
  caption: null,
  event_id: null,
  sponsor_id: null,
  tags: [],
  contains_minors: false,
  in_report: false,
  created_at: "2026-11-29T12:00:00Z",
  ...campos,
});

const renderizar = (podeEditar = true) =>
  render(<FotosDaPropriedade propertyId="p1" userId="u1" patrocinadores={[]} momentos={[]} podeEditar={podeEditar} />);

const secaoDoR2 = () => screen.getByRole("region", { name: "Fotos enviadas na mídia da edição" });

beforeEach(() => {
  fotosDoR2 = { data: [fotoDoR2()], isLoading: false, isError: false };
  urlDaFoto = { data: "https://r2/assinada", isError: false };
  salvarDoR2.mockReset();
  salvarDaGaleria.mockReset();
});

describe("FotosDaPropriedade", () => {
  it("mostra a galeria e as fotos da edição em seções separadas", () => {
    renderizar();
    const galeria = screen.getByRole("region", { name: "Galeria do projeto" });
    expect(within(galeria).getByAltText("Da galeria").getAttribute("src")).toBe("https://galeria/x/g1.jpg");
    const r2 = secaoDoR2();
    expect(within(r2).getByAltText("abertura-01.jpg").getAttribute("src")).toBe("https://r2/assinada");
    expect(within(r2).getByText("0 de 1 no relatório.")).toBeTruthy();
    // A galeria não tem a chave "Usar no relatório": toda foto dela entra.
    expect(within(galeria).queryByLabelText("Usar no relatório")).toBeNull();
  });

  it("ligar Usar no relatório grava in_report na foto do R2", () => {
    renderizar();
    fireEvent.click(within(secaoDoR2()).getByLabelText("Usar no relatório"));
    expect(salvarDoR2).toHaveBeenCalledWith({ id: "r1", in_report: true }, expect.anything());
    expect(salvarDaGaleria).not.toHaveBeenCalled();
  });

  it("menores na foto do R2 grava contains_minors nela, não na galeria", () => {
    renderizar();
    fireEvent.click(within(secaoDoR2()).getByLabelText("Contém menores de idade"));
    expect(salvarDoR2).toHaveBeenCalledWith({ id: "r1", contains_minors: true }, expect.anything());
  });

  it("foto marcada com menores mostra o aviso de fora do público", () => {
    fotosDoR2 = { data: [fotoDoR2({ in_report: true, contains_minors: true })], isLoading: false, isError: false };
    renderizar();
    expect(within(secaoDoR2()).getByText("Menores: fora do público")).toBeTruthy();
    expect(within(secaoDoR2()).getByText("1 de 1 no relatório.")).toBeTruthy();
  });

  it("sem permissão de escrita, a curadoria fica só para leitura", () => {
    renderizar(false);
    expect((within(secaoDoR2()).getByLabelText("Usar no relatório") as HTMLButtonElement).disabled).toBe(true);
  });

  it("URL que não carregou mostra o aviso no lugar da imagem", () => {
    urlDaFoto = { data: undefined, isError: true };
    renderizar();
    expect(within(secaoDoR2()).getByText("Não foi possível carregar a foto")).toBeTruthy();
  });

  it("sem foto na mídia da edição explica onde enviar", () => {
    fotosDoR2 = { data: [], isLoading: false, isError: false };
    renderizar();
    expect(within(secaoDoR2()).getByText("Nenhuma foto enviada na mídia desta edição.")).toBeTruthy();
  });
});
