import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Fila de envio (BP-7.07, BP-7.09) sem rede: o banco devolve a mídia criada,
// o envio de cada arquivo fica pendente (não sobe nada) e a versão de
// relatório é controlada pelo teste.
const m = vi.hoisted(() => ({
  inserts: [] as unknown[],
  gerar: vi.fn(),
  preparar: vi.fn(),
  jaEnviadas: [] as string[],
  abortados: [] as unknown[],
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (tabela: string) => ({
      // Versões da mídia que já estão no servidor (BP-7.08).
      select: () => ({
        eq: () => ({
          eq: async () => ({ data: tabela === "edition_media_objects" ? m.jaEnviadas.map((variant) => ({ variant })) : [], error: null }),
        }),
      }),
      insert: (valores: Record<string, unknown>) => {
        m.inserts.push(valores);
        return {
          select: () => ({
            single: async () => ({
              data: { id: `midia-${m.inserts.length}`, organization_id: "11111111-1111-4111-8111-111111111111" },
              error: null,
            }),
          }),
        };
      },
    }),
    functions: {
      invoke: (_nome: string, { body }: { body: { acao: string } }) => {
        if (body.acao === "abortar") m.abortados.push(body);
        return new Promise(() => undefined);
      },
    },
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/versaoDeRelatorio", () => ({ gerarVersaoDeRelatorio: m.gerar }));
vi.mock("@/lib/envioMultipart", async (original) => {
  const real = await original<typeof import("@/lib/envioMultipart")>();
  return {
    ...real,
    // Nada sobe: o primeiro da fila fica "enviando" e os outros, "na_fila".
    // Só para quando o envio é interrompido (pausa, cancelar, ceder a vez).
    enviarArquivo: (o: { sinal?: AbortSignal }) =>
      new Promise((_, falhar) => o.sinal?.addEventListener("abort", () => falhar(new real.EnvioCancelado()))),
  };
});
vi.mock("@/lib/processamentoNoNavegador", async (original) => ({
  ...(await original<typeof import("@/lib/processamentoNoNavegador")>()),
  prepararVideo: m.preparar,
  apagarVersaoGuardada: async () => undefined,
  limparVersoesAntigas: async () => undefined,
}));

import { EnvioDeMidiaProvider, useEnvioDeMidia } from "./useEnvioDeMidia";
import { ERRO_DO_PREPARO } from "@/lib/processamentoNoNavegador";
import { chaveDosEnvios, serializarEnvios, type EnvioSalvo } from "@/lib/enviosSalvos";
import { chaveDosPreparos, serializarPreparos, type PreparoSalvo } from "@/lib/preparosSalvos";

const EDICAO = "22222222-2222-4222-8222-222222222222";
const MIDIA = "33333333-3333-4333-8333-333333333333";

function armazenamento() {
  const dados = new Map<string, string>();
  return {
    getItem: (k: string) => dados.get(k) ?? null,
    setItem: (k: string, v: string) => void dados.set(k, v),
    removeItem: (k: string) => void dados.delete(k),
    clear: () => dados.clear(),
  };
}

function montar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <EnvioDeMidiaProvider>{children}</EnvioDeMidiaProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useEnvioDeMidia(), { wrapper });
}

const foto = (nome = "capa.jpg") => new File([new Uint8Array(3_000)], nome, { type: "image/jpeg", lastModified: 9 });
const relatorioGerado = () => new File([new Uint8Array(300)], "capa.webp", { type: "image/webp" });

const video = (nome = "jogo.mp4") => new File([new Uint8Array(5_000)], nome, { type: "video/mp4", lastModified: 4 });
const gerado = (nome: string, tipo: string, tamanho: number) => new File([new Uint8Array(tamanho)], nome, { type: tipo });
const preparado = () => ({
  analise: gerado("jogo.analise.mp4", "video/mp4", 500),
  miniatura: gerado("jogo.miniatura.jpg", "image/jpeg", 40),
  sinais: gerado("jogo.sinais.json", "application/json", 20),
});

/** Promessa que o teste resolve quando quiser. */
function adiada<T>() {
  let resolver!: (v: T) => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<T>((ok, falha) => {
    resolver = ok;
    rejeitar = falha;
  });
  return { promessa, resolver, rejeitar };
}

beforeEach(() => {
  m.inserts.length = 0;
  m.jaEnviadas = [];
  m.abortados.length = 0;
  m.preparar.mockReset();
  m.gerar.mockReset();
  vi.stubGlobal("localStorage", armazenamento());
});

describe("useEnvioDeMidia", () => {
  it("arquivo do acervo: sobe só o original, sem versão gerada nem preparo (BP-7.21)", async () => {
    const { result } = montar();
    const pdf = new File([new Uint8Array(50)], "manual-da-marca.pdf", { type: "application/pdf" });
    const psd = new File([new Uint8Array(80)], "logo.psd", { type: "image/vnd.adobe.photoshop" });
    let r!: Awaited<ReturnType<typeof result.current.adicionar>>;
    await act(async () => {
      r = await result.current.adicionar([pdf, psd], { propertyId: EDICAO, folderId: null }, new Set([pdf, psd]));
    });
    expect(r).toMatchObject({ adicionados: 2, recusados: [] });
    expect(m.inserts.map((i) => (i as { kind: string }).kind)).toEqual(["arquivo", "arquivo"]);
    expect(m.gerar).not.toHaveBeenCalled();
    expect(result.current.preparos).toEqual([]);
    expect(result.current.envios.map((e) => `${e.nome}:${e.variante}`)).toEqual([
      "manual-da-marca.pdf:original",
      "logo.psd:original",
    ]);
  });

  it("recusa formato que o material não aceita", async () => {
    const { result } = montar();
    let r!: Awaited<ReturnType<typeof result.current.adicionar>>;
    await act(async () => {
      r = await result.current.adicionar([new File([new Uint8Array(5)], "setup.exe", { type: "application/x-msdownload" })], {
        propertyId: EDICAO,
        folderId: null,
      });
    });
    expect(r.recusados).toEqual([{ nome: "setup.exe", motivo: "Formato que o material não aceita." }]);
    expect(m.inserts).toHaveLength(0);
  });

  it("foto: a versão de relatório entra na fila e sobe antes do original", async () => {
    m.gerar.mockResolvedValue(relatorioGerado());
    const { result } = montar();
    const video = new File([new Uint8Array(10)], "jogo.mp4", { type: "video/mp4" });
    let r!: Awaited<ReturnType<typeof result.current.adicionar>>;
    await act(async () => {
      r = await result.current.adicionar([foto(), video], { propertyId: EDICAO, folderId: null });
    });
    expect(r).toMatchObject({ adicionados: 2, retomados: 0, recusados: [], semVersaoDeRelatorio: 0 });
    // Uma mídia por arquivo escolhido: a versão de relatório não cria mídia.
    expect(m.inserts).toHaveLength(2);
    expect(m.gerar).toHaveBeenCalledTimes(1);

    const porVariante = result.current.envios.map((e) => `${e.nome}:${e.variante}`);
    expect(porVariante).toEqual(["capa.jpg:relatorio", "capa.jpg:original", "jogo.mp4:original"]);
    const [rel, orig] = result.current.envios;
    expect(rel.mediaId).toBe(orig.mediaId);
    expect(rel).toMatchObject({ mime: "image/webp", tamanho: 300 });
    await waitFor(() => expect(result.current.envios.find((e) => e.status === "enviando")?.variante).toBe("relatorio"));
  });

  it("foto que o navegador não abre sobe só com o original", async () => {
    m.gerar.mockResolvedValue(null);
    const { result } = montar();
    let r!: Awaited<ReturnType<typeof result.current.adicionar>>;
    await act(async () => {
      r = await result.current.adicionar([foto("IMG_1.CR3")], { propertyId: EDICAO, folderId: null });
    });
    expect(r.semVersaoDeRelatorio).toBe(1);
    expect(result.current.envios.map((e) => e.variante)).toEqual(["original"]);
  });

  it("depois de recarregar, escolher o original retoma as duas versões sem criar mídia nova", async () => {
    const arquivo = foto();
    const base: EnvioSalvo = {
      id: "orig",
      organizationId: "11111111-1111-4111-8111-111111111111",
      propertyId: EDICAO,
      mediaId: MIDIA,
      objetoId: "44444444-4444-4444-8444-444444444444",
      parteBytes: 64 * 1024 * 1024,
      variante: "original",
      mime: "image/jpeg",
      nome: "capa.jpg",
      tamanho: arquivo.size,
      impressao: "capa.jpg::3000::9",
      status: "enviando",
      enviados: 100,
      erro: null,
    };
    const relatorio: EnvioSalvo = {
      ...base,
      id: "rel",
      variante: "relatorio",
      mime: "image/webp",
      tamanho: 250,
      impressao: "capa.jpg::3000::9::relatorio",
      objetoId: "55555555-5555-4555-8555-555555555555",
    };
    localStorage.setItem(chaveDosEnvios("u1"), serializarEnvios([relatorio, base]));
    m.gerar.mockResolvedValue(relatorioGerado());

    const { result } = montar();
    await waitFor(() => expect(result.current.envios).toHaveLength(2));
    expect(result.current.envios.every((e) => e.status === "interrompido" && e.arquivo === null)).toBe(true);

    let r!: Awaited<ReturnType<typeof result.current.adicionar>>;
    await act(async () => {
      r = await result.current.adicionar([arquivo], { propertyId: EDICAO, folderId: null });
    });
    expect(r).toMatchObject({ adicionados: 0, retomados: 1 });
    expect(m.inserts).toHaveLength(0);
    const orig = result.current.envios.find((e) => e.id === "orig")!;
    const rel = result.current.envios.find((e) => e.id === "rel")!;
    // O original retoma o envio de onde estava; a versão de relatório é refeita e começa de novo.
    expect(orig).toMatchObject({ arquivo, objetoId: base.objetoId });
    expect(rel).toMatchObject({ objetoId: null, parteBytes: null, enviados: 0, tamanho: 300, mime: "image/webp" });
    expect(rel.arquivo?.name).toBe("capa.webp");
  });

  it("outro arquivo com o mesmo nome não retoma o envio interrompido", async () => {
    const salvo: EnvioSalvo = {
      id: "orig",
      organizationId: "11111111-1111-4111-8111-111111111111",
      propertyId: EDICAO,
      mediaId: MIDIA,
      objetoId: null,
      parteBytes: null,
      variante: "original",
      mime: "image/jpeg",
      nome: "capa.jpg",
      tamanho: 3_000,
      impressao: "capa.jpg::3000::9",
      status: "enviando",
      enviados: 0,
      erro: null,
    };
    localStorage.setItem(chaveDosEnvios("u1"), serializarEnvios([salvo]));
    m.gerar.mockResolvedValue(null);
    const { result } = montar();
    await waitFor(() => expect(result.current.envios).toHaveLength(1));
    const editado = new File([new Uint8Array(3_000)], "capa.jpg", { type: "image/jpeg", lastModified: 10 });
    await act(async () => {
      await result.current.adicionar([editado], { propertyId: EDICAO, folderId: null });
    });
    expect(m.inserts).toHaveLength(1);
    expect(result.current.envios.find((e) => e.id === "orig")?.arquivo).toBeNull();
  });
});

describe("useEnvioDeMidia: processamento nesta máquina (BP-7.08)", () => {
  it("vídeo escolhido para processar aqui: o original sobe e, no fim do preparo, as versões passam na frente", async () => {
    const pronto = adiada<ReturnType<typeof preparado>>();
    m.preparar.mockReturnValue(pronto.promessa);
    const { result } = montar();
    const arquivo = video();
    await act(async () => {
      await result.current.adicionar([arquivo], { propertyId: EDICAO, folderId: null }, new Set([arquivo]));
    });
    expect(m.inserts).toHaveLength(1);
    await waitFor(() => expect(result.current.preparos[0]?.status).toBe("preparando"));
    expect(m.preparar).toHaveBeenCalledWith(arquivo, expect.objectContaining({ chave: "midia-1" }));
    await waitFor(() => expect(result.current.envios[0]?.status).toBe("enviando"));
    expect(result.current.emAndamento).toBe(true);

    await act(async () => pronto.resolver(preparado()));
    await waitFor(() => expect(result.current.preparos).toHaveLength(0));
    const porVariante = Object.fromEntries(result.current.envios.map((e) => [e.variante, e]));
    expect(Object.keys(porVariante).sort()).toEqual(["analise", "miniatura", "original", "sinais"]);
    expect(porVariante.analise).toMatchObject({ mediaId: "midia-1", mime: "video/mp4", tamanho: 500, impressao: "jogo.mp4::5000::4::analise" });
    expect(porVariante.sinais).toMatchObject({ mime: "application/json" });
    // O original cede a vez e volta para a fila; a versão de análise sobe primeiro.
    await waitFor(() => expect(result.current.envios.find((e) => e.status === "enviando")?.variante).toBe("analise"));
    expect(result.current.envios.find((e) => e.variante === "original")?.status).toBe("na_fila");
  });

  it("não manda de novo a versão que já está no servidor", async () => {
    m.jaEnviadas = ["analise"];
    m.preparar.mockResolvedValue(preparado());
    const { result } = montar();
    const arquivo = video();
    await act(async () => {
      await result.current.adicionar([arquivo], { propertyId: EDICAO, folderId: null }, new Set([arquivo]));
    });
    await waitFor(() => expect(result.current.preparos).toHaveLength(0));
    expect(result.current.envios.map((e) => e.variante).sort()).toEqual(["miniatura", "original", "sinais"]);
  });

  it("vídeo fora da lista de processar sobe só com o original", async () => {
    const { result } = montar();
    await act(async () => {
      await result.current.adicionar([video()], { propertyId: EDICAO, folderId: null }, new Set());
    });
    expect(result.current.preparos).toHaveLength(0);
    expect(m.preparar).not.toHaveBeenCalled();
  });

  it("preparo que falha avisa e deixa o processamento para o servidor; o original segue", async () => {
    m.preparar.mockRejectedValue(new Error("codec"));
    const { result } = montar();
    const arquivo = video();
    await act(async () => {
      await result.current.adicionar([arquivo], { propertyId: EDICAO, folderId: null }, new Set([arquivo]));
    });
    await waitFor(() => expect(result.current.preparos[0]).toMatchObject({ status: "erro", erro: ERRO_DO_PREPARO }));
    expect(result.current.envios.map((e) => `${e.variante}:${e.status}`)).toEqual(["original:enviando"]);
  });

  it("cancelar o preparo para o processamento e tira da lista", async () => {
    m.preparar.mockImplementation(
      (_a: File, o: { sinal: AbortSignal }) =>
        new Promise((_, falhar) => o.sinal.addEventListener("abort", async () => falhar(new (await import("@/lib/processamentoNoNavegador")).PreparoCancelado()))),
    );
    const { result } = montar();
    const arquivo = video();
    await act(async () => {
      await result.current.adicionar([arquivo], { propertyId: EDICAO, folderId: null }, new Set([arquivo]));
    });
    await waitFor(() => expect(result.current.preparos[0]?.status).toBe("preparando"));
    act(() => result.current.cancelarPreparo(result.current.preparos[0].id));
    await waitFor(() => expect(result.current.preparos).toHaveLength(0));
    expect(result.current.envios[0]?.variante).toBe("original");
  });

  it("depois de recarregar, escolher o vídeo refaz o preparo e descarta as versões que não terminaram", async () => {
    const arquivo = video();
    const original: EnvioSalvo = {
      id: "orig",
      organizationId: "11111111-1111-4111-8111-111111111111",
      propertyId: EDICAO,
      mediaId: MIDIA,
      objetoId: null,
      parteBytes: null,
      variante: "original",
      mime: "video/mp4",
      nome: "jogo.mp4",
      tamanho: arquivo.size,
      impressao: "jogo.mp4::5000::4",
      status: "concluido",
      enviados: arquivo.size,
      erro: null,
    };
    const analise: EnvioSalvo = {
      ...original,
      id: "ana",
      variante: "analise",
      tamanho: 500,
      impressao: "jogo.mp4::5000::4::analise",
      objetoId: "55555555-5555-4555-8555-555555555555",
      status: "enviando",
      enviados: 100,
    };
    // O original já tinha subido (envio concluído não volta depois de recarregar).
    localStorage.setItem(chaveDosEnvios("u1"), serializarEnvios([original, analise]));
    m.preparar.mockReturnValue(new Promise(() => undefined));

    const { result } = montar();
    await waitFor(() => expect(result.current.envios.map((e) => e.id)).toEqual(["ana"]));
    let r!: Awaited<ReturnType<typeof result.current.adicionar>>;
    await act(async () => {
      r = await result.current.adicionar([arquivo], { propertyId: EDICAO, folderId: null });
    });
    expect(r).toMatchObject({ adicionados: 0, retomados: 1 });
    expect(m.inserts).toHaveLength(0);
    expect(result.current.envios).toHaveLength(0);
    expect(m.abortados).toEqual([{ acao: "abortar", objeto_id: analise.objetoId }]);
    await waitFor(() => expect(result.current.preparos[0]).toMatchObject({ mediaId: MIDIA, status: "preparando" }));
  });

  it("preparo interrompido pelo recarregamento volta com o mesmo arquivo", async () => {
    const salvo: PreparoSalvo = {
      id: "p1",
      organizationId: "11111111-1111-4111-8111-111111111111",
      propertyId: EDICAO,
      mediaId: MIDIA,
      nome: "jogo.mp4",
      impressao: "jogo.mp4::5000::4",
      status: "preparando",
      progresso: 0.5,
      erro: null,
    };
    localStorage.setItem(chaveDosPreparos("u1"), serializarPreparos([salvo]));
    m.preparar.mockReturnValue(new Promise(() => undefined));
    const { result } = montar();
    await waitFor(() => expect(result.current.preparos[0]).toMatchObject({ status: "interrompido", arquivo: null }));
    expect(result.current.emAndamento).toBe(false);

    const arquivo = video();
    await act(async () => {
      await result.current.adicionar([arquivo], { propertyId: EDICAO, folderId: null });
    });
    await waitFor(() => expect(result.current.preparos[0]).toMatchObject({ id: "p1", status: "preparando" }));
    expect(m.preparar).toHaveBeenCalledWith(arquivo, expect.objectContaining({ chave: MIDIA }));
    expect(m.inserts).toHaveLength(0);
  });
});
