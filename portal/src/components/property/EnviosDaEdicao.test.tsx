import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Envio, Preparo, ResultadoDaSelecao } from "@/hooks/useEnvioDeMidia";
import type { ResultadoDoTeste } from "@/lib/testeDeCapacidade";

const fila = vi.hoisted(() => ({
  envios: [] as Envio[],
  preparos: [] as Preparo[],
  adicionar: vi.fn(async (): Promise<ResultadoDaSelecao> => ({ adicionados: 1, retomados: 0, recusados: [] })),
  pausar: vi.fn(),
  continuar: vi.fn(),
  cancelar: vi.fn(async () => undefined),
  remover: vi.fn(),
  cancelarPreparo: vi.fn(),
  emAndamento: false,
}));

vi.mock("@/hooks/useEnvioDeMidia", () => ({ useEnvioDeMidia: () => fila }));
const capacidade = vi.hoisted(() => ({ porNome: new Map<string, Partial<ResultadoDoTeste>>() }));
vi.mock("@/lib/bancadaDeVideo", async (original) => ({
  ...(await original<typeof import("@/lib/bancadaDeVideo")>()),
  infoDaMaquina: async () => ({ navegador: "Teste", nucleos: 8, memoriaGb: 8, cotaDeDiscoBytes: null, webcodecs: true }),
}));
vi.mock("@/lib/testeDeCapacidade", async (original) => ({
  ...(await original<typeof import("@/lib/testeDeCapacidade")>()),
  testarVideo: async (arquivo: File): Promise<ResultadoDoTeste> => ({
    info: {
      nome: arquivo.name,
      tamanhoBytes: arquivo.size,
      conteiner: "MP4",
      duracaoSegundos: 60,
      video: { codec: "avc", codecCompleto: null, largura: 1920, altura: 1080, quadrosPorSegundo: 30, taxaBitsVideo: null, hdr: false },
      audio: null,
      decodificavel: true,
      aceleradoPorHardware: null,
    },
    fator: 2,
    destino: { onde: "navegador" },
    segundosEstimados: 600,
    limitePorVezBytes: 10 * 1024 ** 3,
    reaproveitado: false,
    ...capacidade.porNome.get(arquivo.name),
  }),
}));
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

const preparo = (mudanca: Partial<Preparo> = {}): Preparo => ({
  id: "p1",
  organizationId: "11111111-1111-4111-8111-111111111111",
  propertyId: EDICAO,
  mediaId: "33333333-3333-4333-8333-333333333333",
  nome: "gol.mp4",
  impressao: "gol.mp4::2000::7",
  status: "preparando",
  progresso: 0.4,
  erro: null,
  arquivo: new File([new Uint8Array(2_000)], "gol.mp4", { type: "video/mp4", lastModified: 7 }),
  etapa: "versao_de_analise",
  ...mudanca,
});

beforeEach(() => {
  vi.clearAllMocks();
  fila.envios = [];
  fila.preparos = [];
  capacidade.porNome.clear();
});

describe("mensagemDaSelecao", () => {
  it("resume adicionados, retomados e recusados", () => {
    expect(mensagemDaSelecao({ adicionados: 2, retomados: 1, recusados: [{ nome: "a.exe", motivo: "Formato que o material não aceita." }] })).toEqual({
      tipo: "sucesso",
      texto: "2 arquivos na fila. 1 envio retomado. 1 recusado (a.exe: Formato que o material não aceita.).",
    });
    expect(mensagemDaSelecao({ adicionados: 0, retomados: 0, recusados: [{ nome: "a.pdf", motivo: "x" }] })?.tipo).toBe("erro");
    expect(mensagemDaSelecao({ adicionados: 0, retomados: 0, recusados: [] })).toBeNull();
  });
});

describe("BotaoEnviarMaterial", () => {
  const escolher = (arquivos: File[]) =>
    fireEvent.change(screen.getByLabelText("Escolher arquivos para enviar"), { target: { files: arquivos } });

  it("sem vídeo, põe os arquivos na fila direto, na pasta aberta", async () => {
    render(<BotaoEnviarMaterial propertyId={EDICAO} pastaId="pasta-1" />);
    const arquivos = [new File(["y"], "capa.jpg", { type: "image/jpeg" })];
    escolher(arquivos);
    await waitFor(() => expect(fila.adicionar).toHaveBeenCalledWith(arquivos, { propertyId: EDICAO, folderId: "pasta-1" }));
    expect(toast.success).toHaveBeenCalledWith("1 arquivo na fila.");
  });

  it("com vídeo, testa antes e processa aqui só o que esta máquina dá conta (BP-7.06)", async () => {
    capacidade.porNome.set("ruim.mov", { destino: { onde: "plano_b", motivo: "formato" }, segundosEstimados: null });
    render(<BotaoEnviarMaterial propertyId={EDICAO} pastaId="pasta-1" />);
    const gol = new File(["x"], "gol.mp4", { type: "video/mp4" });
    const ruim = new File(["z"], "ruim.mov", { type: "video/quicktime" });
    const capa = new File(["y"], "capa.jpg", { type: "image/jpeg" });
    escolher([gol, capa, ruim]);

    const dialogo = await screen.findByRole("dialog");
    expect(fila.adicionar).not.toHaveBeenCalled();
    expect(await within(dialogo).findByText(/Processa nesta máquina, cerca de 10 min 0 s/)).toBeInTheDocument();
    expect(await within(dialogo).findByText("Processa no servidor")).toBeInTheDocument();
    expect(within(dialogo).getByText("O navegador não decodifica este formato.")).toBeInTheDocument();
    expect(within(dialogo).getAllByText(/H\.264 · 1080p · 1 min 0 s/)).toHaveLength(2);

    fireEvent.click(within(dialogo).getByRole("button", { name: "Enviar 3 arquivos" }));
    await waitFor(() =>
      expect(fila.adicionar).toHaveBeenCalledWith([gol, capa, ruim], { propertyId: EDICAO, folderId: "pasta-1" }, new Set([gol])),
    );
  });

  it("o que passa das 2 horas fica para o próximo envio, e desmarcar abre espaço (RF13)", async () => {
    capacidade.porNome.set("a.mp4", { segundosEstimados: 5_000 });
    capacidade.porNome.set("b.mp4", { segundosEstimados: 5_000 });
    render(<BotaoEnviarMaterial propertyId={EDICAO} pastaId={null} />);
    const a = new File(["a"], "a.mp4", { type: "video/mp4" });
    const b = new File(["b"], "b.mp4", { type: "video/mp4" });
    escolher([a, b]);

    const dialogo = await screen.findByRole("dialog");
    expect(await within(dialogo).findByText("Fica para o próximo envio")).toBeInTheDocument();
    expect(within(dialogo).getByText(/1 vídeo passaria das 2 horas/)).toBeInTheDocument();

    fireEvent.click(within(dialogo).getByRole("checkbox", { name: "Enviar a.mp4 agora" }));
    expect(within(dialogo).getByText("Não vai neste envio")).toBeInTheDocument();
    fireEvent.click(within(dialogo).getByRole("button", { name: "Enviar 1 arquivo" }));
    await waitFor(() => expect(fila.adicionar).toHaveBeenCalledWith([b], { propertyId: EDICAO, folderId: null }, new Set([b])));
  });

  it("cancelar o teste não põe nada na fila", async () => {
    render(<BotaoEnviarMaterial propertyId={EDICAO} pastaId={null} />);
    escolher([new File(["x"], "gol.mp4", { type: "video/mp4" })]);
    const dialogo = await screen.findByRole("dialog");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(fila.adicionar).not.toHaveBeenCalled();
  });

  it("aceita só vídeo e foto no seletor", () => {
    render(<BotaoEnviarMaterial propertyId={EDICAO} pastaId={null} />);
    expect(screen.getByLabelText("Escolher arquivos para enviar")).toHaveAttribute("accept", expect.stringContaining("video/*"));
  });
});

describe("ListaDeEnvios: processamento nesta máquina (BP-7.08)", () => {
  it("mostra a etapa e o progresso, e para só depois de confirmar", async () => {
    fila.preparos = [preparo()];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    expect(screen.getByText("Gerando a versão de análise")).toBeInTheDocument();
    expect(screen.getByText("Processando")).toBeInTheDocument();
    expect(screen.getByText("40%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Parar o processamento de gol.mp4" }));
    const dialogo = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Parar processamento" }));
    await waitFor(() => expect(fila.cancelarPreparo).toHaveBeenCalledWith("p1"));
  });

  it("erro avisa que o servidor processa e sai da lista sem confirmação", () => {
    fila.preparos = [preparo({ status: "erro", etapa: null, erro: "Não foi possível processar este vídeo nesta máquina." })];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    expect(screen.getByText("Vai para o servidor")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tirar gol.mp4 (processamento) da lista" }));
    expect(fila.cancelarPreparo).toHaveBeenCalledWith("p1");
  });

  it("depois de recarregar, retoma escolhendo o mesmo vídeo", async () => {
    fila.preparos = [preparo({ status: "interrompido", arquivo: null, etapa: null, progresso: 0 })];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    const mesmo = new File([new Uint8Array(2_000)], "gol.mp4", { type: "video/mp4", lastModified: 7 });
    fireEvent.change(screen.getByLabelText("Escolher de novo o arquivo gol.mp4 (processamento)"), { target: { files: [mesmo] } });
    await waitFor(() => expect(fila.adicionar).toHaveBeenCalledWith([mesmo], { propertyId: EDICAO, folderId: null }));
  });

  it("versões geradas do vídeo têm rótulo próprio", () => {
    fila.envios = [envio({ id: "a", variante: "analise", impressao: "gol.mp4::2000::7::analise" })];
    render(<ListaDeEnvios propertyId={EDICAO} podeEditar />, { wrapper: comConfirm });
    expect(screen.getByText("versão de análise")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pausar o envio de gol.mp4 (versão de análise)" })).toBeInTheDocument();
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
