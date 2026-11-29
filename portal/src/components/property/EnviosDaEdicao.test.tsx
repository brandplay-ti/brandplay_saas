import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Envio, ResultadoDaSelecao } from "@/hooks/useEnvioDeMidia";

const fila = vi.hoisted(() => ({
  envios: [] as Envio[],
  adicionar: vi.fn(async (): Promise<ResultadoDaSelecao> => ({ adicionados: 1, retomados: 0, recusados: [] })),
  pausar: vi.fn(),
  continuar: vi.fn(),
  cancelar: vi.fn(async () => undefined),
  remover: vi.fn(),
  emAndamento: false,
}));

vi.mock("@/hooks/useEnvioDeMidia", () => ({ useEnvioDeMidia: () => fila }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { ConfirmProvider } from "@/hooks/useConfirm";
import { BotaoEnviarMaterial, ListaDeEnvios } from "./EnviosDaEdicao";
import { mensagemDaSelecao } from "@/lib/envioMultipart";

const EDICAO = "22222222-2222-4222-8222-222222222222";
const OUTRA = "55555555-5555-4555-8555-555555555555";

const envio = (mudanca: Partial<Envio> = {}): Envio => ({
  id: "e1",
  organizationId: "11111111-1111-4111-8111-111111111111",
  propertyId: EDICAO,
  mediaId: "33333333-3333-4333-8333-333333333333",
  objetoId: null,
  parteBytes: null,
  variante: "original",
  mime: "video/mp4",
  nome: "gol.mp4",
  tamanho: 2_000,
  impressao: "gol.mp4::2000::7",
  status: "enviando",
  enviados: 500,
  erro: null,
  arquivo: new File([new Uint8Array(2_000)], "gol.mp4", { type: "video/mp4", lastModified: 7 }),
  ...mudanca,
});

const comConfirm = ({ children }: { children: ReactNode }) => <ConfirmProvider>{children}</ConfirmProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  fila.envios = [];
});

describe("mensagemDaSelecao", () => {
  it("resume adicionados, retomados e recusados", () => {
    expect(mensagemDaSelecao({ adicionados: 2, retomados: 1, recusados: [{ nome: "a.pdf", motivo: "Não é vídeo nem foto." }] })).toEqual({
      tipo: "sucesso",
      texto: "2 arquivos na fila. 1 envio retomado. 1 recusado (a.pdf: Não é vídeo nem foto.).",
    });
    expect(mensagemDaSelecao({ adicionados: 0, retomados: 0, recusados: [{ nome: "a.pdf", motivo: "x" }] })?.tipo).toBe("erro");
    expect(mensagemDaSelecao({ adicionados: 0, retomados: 0, recusados: [] })).toBeNull();
  });
});

describe("BotaoEnviarMaterial", () => {
  it("põe os arquivos escolhidos na fila, na pasta aberta", async () => {
    render(<BotaoEnviarMaterial propertyId={EDICAO} pastaId="pasta-1" />);
    const arquivos = [new File(["x"], "gol.mp4", { type: "video/mp4" }), new File(["y"], "capa.jpg", { type: "image/jpeg" })];
    fireEvent.change(screen.getByLabelText("Escolher arquivos para enviar"), { target: { files: arquivos } });
    await waitFor(() => expect(fila.adicionar).toHaveBeenCalledWith(arquivos, { propertyId: EDICAO, folderId: "pasta-1" }));
    expect(toast.success).toHaveBeenCalledWith("1 arquivo na fila.");
  });

  it("aceita só vídeo e foto no seletor", () => {
    render(<BotaoEnviarMaterial propertyId={EDICAO} pastaId={null} />);
    expect(screen.getByLabelText("Escolher arquivos para enviar")).toHaveAttribute("accept", expect.stringContaining("video/*"));
  });
});

describe("ListaDeEnvios", () => {
  it("não aparece sem envios desta edição", () => {
    fila.envios = [envio({ propertyId: OUTRA })];
    const { container } = render(<ListaDeEnvios propertyId={EDICAO} podeEditar />);
    expect(container).toBeEmptyDOMElement();
  });

  it("mostra progresso e pausa o envio em andamento", () => {
    fila.envios = [envio()];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    expect(screen.getByText("gol.mp4")).toBeInTheDocument();
    expect(screen.getByText("Enviando")).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pausar o envio de gol.mp4" }));
    expect(fila.pausar).toHaveBeenCalledWith("e1");
  });

  it("continua o envio pausado e mostra o erro com opção de tentar de novo", () => {
    fila.envios = [envio({ id: "p", status: "pausado" }), envio({ id: "x", nome: "erro.mp4", status: "erro", erro: "Parte recusada (500)." })];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    fireEvent.click(screen.getByRole("button", { name: "Continuar o envio de gol.mp4" }));
    expect(fila.continuar).toHaveBeenCalledWith("p");
    expect(screen.getByText("Parte recusada (500).")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar o envio de erro.mp4" })).toBeInTheDocument();
  });

  it("cancela só depois de confirmar", async () => {
    fila.envios = [envio()];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar o envio de gol.mp4" }));
    const dialogo = await screen.findByRole("alertdialog");
    expect(fila.cancelar).not.toHaveBeenCalled();
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar envio" }));
    await waitFor(() => expect(fila.cancelar).toHaveBeenCalledWith("e1"));
  });

  it("depois de recarregar pede o mesmo arquivo e recusa outro", async () => {
    fila.envios = [envio({ status: "interrompido", arquivo: null })];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    expect(screen.getByText(/Escolha o mesmo arquivo para continuar/)).toBeInTheDocument();
    const entrada = screen.getByLabelText("Escolher de novo o arquivo gol.mp4");

    const outro = new File([new Uint8Array(10)], "gol.mp4", { lastModified: 7 });
    fireEvent.change(entrada, { target: { files: [outro] } });
    expect(toast.error).toHaveBeenCalled();
    expect(fila.adicionar).not.toHaveBeenCalled();

    const mesmo = new File([new Uint8Array(2_000)], "gol.mp4", { type: "video/mp4", lastModified: 7 });
    fireEvent.change(entrada, { target: { files: [mesmo] } });
    await waitFor(() => expect(fila.adicionar).toHaveBeenCalledWith([mesmo], { propertyId: EDICAO, folderId: null }));
  });

  it("versão de relatório tem rótulo próprio e retoma escolhendo o original", async () => {
    fila.envios = [
      envio({
        id: "rel",
        nome: "capa.jpg",
        variante: "relatorio",
        impressao: "capa.jpg::3000::9::relatorio",
        status: "interrompido",
        arquivo: null,
      }),
    ];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    expect(screen.getByText("versão do relatório")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar o envio de capa.jpg (versão do relatório)" })).toBeInTheDocument();
    const original = new File([new Uint8Array(3_000)], "capa.jpg", { type: "image/jpeg", lastModified: 9 });
    fireEvent.change(screen.getByLabelText("Escolher de novo o arquivo capa.jpg (versão do relatório)"), { target: { files: [original] } });
    await waitFor(() => expect(fila.adicionar).toHaveBeenCalledWith([original], { propertyId: EDICAO, folderId: null }));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("tira da lista o que já foi enviado", () => {
    fila.envios = [envio({ id: "ok", status: "concluido", enviados: 2_000 })];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    expect(screen.getByText("Enviado")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpar enviados" }));
    expect(fila.remover).toHaveBeenCalledWith("ok");
  });

  it("sem permissão não mostra as ações", () => {
    fila.envios = [envio()];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar={false} />, { wrapper: comConfirm });
    expect(screen.queryByRole("button", { name: /Pausar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancelar/ })).not.toBeInTheDocument();
  });
});
