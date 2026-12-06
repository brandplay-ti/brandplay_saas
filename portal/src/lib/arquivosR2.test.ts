import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
const createSignedUrl = vi.fn();
const remove = vi.fn();
const getPublicUrl = vi.fn((caminho: string) => ({ data: { publicUrl: `https://publica/${caminho}` } }));
const storageFrom = vi.fn(() => ({ createSignedUrl, remove, getPublicUrl }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    storage: { from: (...a: unknown[]) => storageFrom(...(a as [])) },
  },
}));

import {
  apagarArquivoAntigo,
  descartarArquivo,
  ehArquivoR2,
  enviarArquivoR2,
  enviarFotoR2,
  FormatoDeFotoNaoSuportado,
  referenciaR2,
  urlDoArquivo,
  urlsDosArquivos,
} from "./arquivosR2";

const ID = "f5000000-0000-4000-8000-000000000001";
const OUTRO = "f5000000-0000-4000-8000-000000000002";
const DONO = "c5000000-0000-4000-8000-000000000001";

const acoes = () => invoke.mock.calls.map((c) => (c[1] as { body: { acao: string } }).body.acao);

beforeEach(() => {
  invoke.mockReset();
  createSignedUrl.mockReset();
  remove.mockReset();
  storageFrom.mockClear();
});

describe("referência", () => {
  it("só r2:<uuid> é arquivo no R2", () => {
    expect(ehArquivoR2(referenciaR2(ID))).toBe(true);
    expect(ehArquivoR2("org/patrocinador/arquivo.pdf")).toBe(false);
    expect(ehArquivoR2("r2:qualquer")).toBe(false);
    expect(ehArquivoR2(null)).toBe(false);
  });
});

describe("enviarArquivoR2", () => {
  it("cria na área e no dono, envia as partes, conclui e devolve a referência", async () => {
    invoke.mockImplementation(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.acao === "criar") return { data: { arquivo_id: ID }, error: null };
      if (body.acao === "assinar_partes") {
        return { data: { partes: (body.partes as number[]).map((numero) => ({ numero, url: `https://r2/${numero}` })) }, error: null };
      }
      if (body.acao === "concluir") return { data: { tamanho_bytes: 3 }, error: null };
      return { data: {}, error: null };
    });
    const enviarParte = vi.fn(async () => '"etag"');
    const arquivo = new File(["abc"], "contrato.pdf", { type: "application/pdf" });

    const ref = await enviarArquivoR2({ area: "contratos", recursoId: DONO, arquivo, enviarParte });

    expect(ref).toBe(`r2:${ID}`);
    expect(acoes()).toEqual(["criar", "assinar_partes", "concluir"]);
    expect(invoke.mock.calls[0]).toEqual([
      "arquivos-r2",
      { body: { acao: "criar", area: "contratos", recurso_id: DONO, nome: "contrato.pdf", mime: "application/pdf", tamanho: 3 } },
    ]);
    expect(enviarParte).toHaveBeenCalledTimes(1);
  });

  it("falha depois de criar: descarta o arquivo no servidor e repassa o erro", async () => {
    invoke.mockImplementation(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.acao === "criar") return { data: { arquivo_id: ID }, error: null };
      if (body.acao === "assinar_partes") return { data: { partes: [{ numero: 1, url: "https://r2/1" }] }, error: null };
      return { data: {}, error: null };
    });
    const enviarParte = vi.fn(async () => {
      throw new Error("rede caiu");
    });

    await expect(
      enviarArquivoR2({
        area: "entregas",
        recursoId: DONO,
        arquivo: new Blob(["x"], { type: "image/jpeg" }),
        nome: "foto.jpg",
        enviarParte,
        esperar: async () => undefined,
      }),
    ).rejects.toThrow();
    expect(acoes()).toContain("excluir");
  });
});

describe("leitura", () => {
  it("R2 pela arquivos-r2; caminho antigo pelo Storage do bucket", async () => {
    invoke.mockResolvedValue({ data: { url: "https://r2/ler" }, error: null });
    createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://storage/ler" }, error: null });

    expect(await urlDoArquivo({ bucket: "contracts", caminho: `r2:${ID}`, baixar: "x.pdf" })).toBe("https://r2/ler");
    expect(invoke).toHaveBeenCalledWith("arquivos-r2", { body: { acao: "ler", arquivo_id: ID, baixar: true } });

    expect(await urlDoArquivo({ bucket: "contracts", caminho: "u/c.pdf", validade: 60 })).toBe("https://storage/ler");
    expect(storageFrom).toHaveBeenCalledWith("contracts");
    expect(createSignedUrl).toHaveBeenCalledWith("u/c.pdf", 60, undefined);
  });

  it("em lote: uma chamada para os do R2, na ordem pedida, null onde não veio", async () => {
    invoke.mockResolvedValue({ data: { urls: { [ID]: "https://r2/1" } }, error: null });
    createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://storage/2" }, error: null });

    const urls = await urlsDosArquivos("delivery-evidence", [`r2:${ID}`, "org/e/2.jpg", `r2:${OUTRO}`, `r2:${ID}`]);

    expect(urls).toEqual(["https://r2/1", "https://storage/2", null, "https://r2/1"]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("arquivos-r2", { body: { acao: "ler_varios", arquivo_ids: [ID, OUTRO] } });
  });
});

describe("exclusão", () => {
  it("descartar: R2 pela função, antigo pelo Storage", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    remove.mockResolvedValue({ data: [], error: null });

    await descartarArquivo("sponsor-documents", `r2:${ID}`);
    await descartarArquivo("sponsor-documents", "org/sp/a.pdf");
    await descartarArquivo("sponsor-documents", null);

    expect(invoke).toHaveBeenCalledWith("arquivos-r2", { body: { acao: "excluir", arquivo_id: ID } });
    expect(remove).toHaveBeenCalledWith(["org/sp/a.pdf"]);
  });

  it("apagar o antigo não toca no do R2: o banco apaga com a linha (0059)", async () => {
    remove.mockResolvedValue({ data: [], error: null });

    await apagarArquivoAntigo("contracts", `r2:${ID}`);
    await apagarArquivoAntigo("contracts", "u/c.pdf");

    expect(invoke).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(["u/c.pdf"]);
  });
});

describe("enviarFotoR2 (0062)", () => {
  const MINI = "f5000000-0000-4000-8000-00000000000a";
  const EXIB = "f5000000-0000-4000-8000-00000000000b";

  const servidor = (falharVersao = false) =>
    invoke.mockImplementation(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.acao === "criar") return { data: { arquivo_id: ID }, error: null };
      if (body.acao === "criar_versao") {
        if (falharVersao && body.versao === "exibicao") return { data: null, error: new Error("falhou") };
        return { data: { arquivo_id: body.versao === "miniatura" ? MINI : EXIB }, error: null };
      }
      if (body.acao === "assinar_partes") return { data: { partes: [{ numero: 1, url: "https://r2/1" }] }, error: null };
      if (body.acao === "concluir") return { data: { tamanho_bytes: 3 }, error: null };
      return { data: {}, error: null };
    });

  const gerarVersao = vi.fn(async (_foto: Blob, nome: string, lado: number) =>
    new File(["v"], `${nome}-${lado}.webp`, { type: "image/webp" }),
  );
  const enviarParte = vi.fn(async () => '"etag"');
  const foto = new File(["abc"], "torcida.jpg", { type: "image/jpeg" });

  it("envia o original e as versões miniatura (720) e exibição (1.920) dele", async () => {
    servidor();
    const ref = await enviarFotoR2({ area: "projetos", recursoId: DONO, arquivo: foto, enviarParte, gerarVersao });

    expect(ref).toBe(`r2:${ID}`);
    expect(gerarVersao.mock.calls.map((c) => c[2])).toEqual([720, 1920]);
    const versoes = invoke.mock.calls
      .map((c) => (c[1] as { body: Record<string, unknown> }).body)
      .filter((b) => b.acao === "criar_versao");
    expect(versoes).toEqual([
      { acao: "criar_versao", original_id: ID, versao: "miniatura", nome: "torcida.jpg-720.webp", mime: "image/webp", tamanho: 1 },
      { acao: "criar_versao", original_id: ID, versao: "exibicao", nome: "torcida.jpg-1920.webp", mime: "image/webp", tamanho: 1 },
    ]);
  });

  it("formato que o navegador não abre: nada sobe", async () => {
    servidor();
    await expect(
      enviarFotoR2({ area: "ativos", recursoId: DONO, arquivo: foto, enviarParte, gerarVersao: async () => null }),
    ).rejects.toBeInstanceOf(FormatoDeFotoNaoSuportado);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("falha numa versão: descarta o original (as versões saem junto, em cascata)", async () => {
    servidor(true);
    await expect(enviarFotoR2({ area: "projetos", recursoId: DONO, arquivo: foto, enviarParte, gerarVersao })).rejects.toThrow();
    const exclusoes = invoke.mock.calls
      .map((c) => (c[1] as { body: Record<string, unknown> }).body)
      .filter((b) => b.acao === "excluir");
    expect(exclusoes).toContainEqual({ acao: "excluir", arquivo_id: ID });
  });
});

describe("leitura dos arquivos públicos (0062)", () => {
  it("versão vai no pedido do R2; caminho antigo de bucket público abre pela URL pública", async () => {
    invoke.mockResolvedValue({ data: { urls: { [ID]: "https://r2/mini" } }, error: null });
    const urls = await urlsDosArquivos("property-media", [`r2:${ID}`, "u/p/foto.jpg"], undefined, "miniatura");

    expect(urls).toEqual(["https://r2/mini", "https://publica/u/p/foto.jpg"]);
    expect(invoke).toHaveBeenCalledWith("arquivos-r2", { body: { acao: "ler_varios", arquivo_ids: [ID], versao: "miniatura" } });
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("ler um: versão só quando não é download", async () => {
    invoke.mockResolvedValue({ data: { url: "https://r2/x" }, error: null });
    await urlDoArquivo({ bucket: "asset-photos", caminho: `r2:${ID}`, versao: "exibicao" });
    await urlDoArquivo({ bucket: "asset-photos", caminho: `r2:${ID}`, versao: "exibicao", baixar: true });
    expect(invoke.mock.calls.map((c) => (c[1] as { body: unknown }).body)).toEqual([
      { acao: "ler", arquivo_id: ID, baixar: false, versao: "exibicao" },
      { acao: "ler", arquivo_id: ID, baixar: true },
    ]);
  });
});
