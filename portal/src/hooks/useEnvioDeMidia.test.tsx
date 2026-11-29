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
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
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
    functions: { invoke: () => new Promise(() => undefined) },
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/versaoDeRelatorio", () => ({ gerarVersaoDeRelatorio: m.gerar }));
vi.mock("@/lib/envioMultipart", async (original) => ({
  ...(await original<typeof import("@/lib/envioMultipart")>()),
  // Nada sobe: o primeiro da fila fica "enviando" e os outros, "na_fila".
  enviarArquivo: () => new Promise(() => undefined),
}));

import { EnvioDeMidiaProvider, useEnvioDeMidia } from "./useEnvioDeMidia";
import { chaveDosEnvios, serializarEnvios, type EnvioSalvo } from "@/lib/enviosSalvos";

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

beforeEach(() => {
  m.inserts.length = 0;
  m.gerar.mockReset();
  vi.stubGlobal("localStorage", armazenamento());
});

describe("useEnvioDeMidia", () => {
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
