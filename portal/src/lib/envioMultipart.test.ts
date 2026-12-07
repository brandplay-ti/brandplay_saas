import { describe, expect, it, vi } from "vitest";
import {
  ACEITE_DE_ARQUIVOS,
  ErroDeParte,
  EnvioCancelado,
  MAX_PARTES,
  PARTE_MINIMA,
  PARTE_PADRAO,
  enviarArquivo,
  erroNoNomeDoArquivo,
  fatiar,
  impressaoBase,
  impressaoDaVariante,
  impressaoDoArquivo,
  mensagemDaSelecao,
  mimeAceito,
  SUFIXO_DO_RELATORIO,
  tamanhoDaParte,
  tipoDaMidia,
  type ApiDeEnvio,
  type EnviarParte,
  type ParteNoServidor,
} from "./envioMultipart";

const MiB = 1024 * 1024;

/** Armazenamento falso: guarda as partes recebidas e as chamadas à API. */
function armazenamentoFalso(opcoes: { jaNoServidor?: ParteNoServidor[] } = {}) {
  const chamadas: string[] = [];
  const recebidas = new Map<number, number>();
  const api: ApiDeEnvio = {
    iniciar: vi.fn(async () => {
      chamadas.push("iniciar");
      return { objetoId: "obj-1" };
    }),
    assinarPartes: vi.fn(async (_id: string, partes: number[]) => {
      chamadas.push(`assinar:${partes.join(",")}`);
      return partes.map((numero) => ({ numero, url: `https://r2.test/parte/${numero}` }));
    }),
    listarPartes: vi.fn(async () => {
      chamadas.push("listar");
      return opcoes.jaNoServidor ?? [];
    }),
    concluir: vi.fn(async (_id: string, partes: Array<{ numero: number; etag: string }>) => {
      chamadas.push(`concluir:${partes.map((p) => `${p.numero}=${p.etag}`).join(",")}`);
      return { tamanhoBytes: [...recebidas.values()].reduce((a, b) => a + b, 0) };
    }),
    abortar: vi.fn(async () => {
      chamadas.push("abortar");
    }),
  };
  const enviarParte: EnviarParte = vi.fn(async (url, corpo, aoProgredir) => {
    const numero = Number(url.split("/").pop());
    aoProgredir(corpo.size);
    recebidas.set(numero, corpo.size);
    return `"etag-${numero}"`;
  });
  return { api, enviarParte, chamadas, recebidas };
}

const arquivoDe = (bytes: number) => new Blob([new Uint8Array(bytes)]);
const semEspera = async () => undefined;

describe("tamanhoDaParte e fatiar", () => {
  it("usa 64 MiB por padrão e cresce para caber em 10.000 partes", () => {
    expect(tamanhoDaParte(1_000)).toBe(PARTE_PADRAO);
    expect(tamanhoDaParte(60 * 1024 * MiB)).toBe(PARTE_PADRAO);
    const enorme = 1024 * 1024 * MiB; // 1 TiB
    const parte = tamanhoDaParte(enorme);
    expect(Math.ceil(enorme / parte)).toBeLessThanOrEqual(MAX_PARTES);
    expect(parte % MiB).toBe(0);
  });

  it("nunca fica abaixo do mínimo do S3", () => {
    expect(tamanhoDaParte(10, 1)).toBe(PARTE_MINIMA);
  });

  it("numera as partes a partir de 1 e a última leva o resto", () => {
    expect(fatiar(25, 10)).toEqual([
      { numero: 1, inicio: 0, fim: 10 },
      { numero: 2, inicio: 10, fim: 20 },
      { numero: 3, inicio: 20, fim: 25 },
    ]);
    expect(fatiar(0, 10)).toEqual([{ numero: 1, inicio: 0, fim: 0 }]);
  });
});

describe("enviarArquivo", () => {
  it("inicia, assina, envia todas as partes e conclui na ordem", async () => {
    const a = armazenamentoFalso();
    const aoIniciar = vi.fn();
    const progresso: number[] = [];
    const r = await enviarArquivo({
      arquivo: arquivoDe(25),
      mediaId: "m1",
      variante: "original",
      mime: "video/mp4",
      api: a.api,
      enviarParte: a.enviarParte,
      parteBytes: 10,
      paralelo: 2,
      esperar: semEspera,
      aoIniciar,
      aoProgresso: (enviados) => progresso.push(enviados),
    });
    expect(r).toEqual({ objetoId: "obj-1", tamanhoBytes: 25 });
    expect(a.api.iniciar).toHaveBeenCalledWith({ mediaId: "m1", variante: "original", mime: "video/mp4" });
    expect(aoIniciar).toHaveBeenCalledWith({ objetoId: "obj-1", parteBytes: 10 });
    expect(a.chamadas.at(-1)).toBe('concluir:1="etag-1",2="etag-2",3="etag-3"');
    expect(progresso.at(-1)).toBe(25);
    expect(a.api.listarPartes).not.toHaveBeenCalled();
  });

  it("na retomada pula o iniciar e só manda as partes que faltam", async () => {
    const a = armazenamentoFalso({
      jaNoServidor: [
        { numero: 1, etag: '"antiga-1"', tamanho: 10 },
        // Tamanho errado: a parte é refeita.
        { numero: 2, etag: '"antiga-2"', tamanho: 3 },
      ],
    });
    await enviarArquivo({
      arquivo: arquivoDe(25),
      mediaId: "m1",
      variante: "original",
      mime: null,
      api: a.api,
      enviarParte: a.enviarParte,
      objetoId: "obj-velho",
      parteBytes: 10,
      esperar: semEspera,
    });
    expect(a.api.iniciar).not.toHaveBeenCalled();
    expect(a.api.listarPartes).toHaveBeenCalledWith("obj-velho");
    expect([...a.recebidas.keys()].sort()).toEqual([2, 3]);
    expect(a.chamadas.at(-1)).toBe('concluir:1="antiga-1",2="etag-2",3="etag-3"');
  });

  it("assina de novo quando a URL venceu (403) e tenta outra vez", async () => {
    const a = armazenamentoFalso();
    let primeira = true;
    const enviarParte: EnviarParte = async (url, corpo, aoProgredir, sinal) => {
      if (url.endsWith("/2") && primeira) {
        primeira = false;
        throw new ErroDeParte(403, "Expirou");
      }
      return a.enviarParte(url, corpo, aoProgredir, sinal);
    };
    await enviarArquivo({
      arquivo: arquivoDe(25),
      mediaId: "m1",
      variante: "original",
      mime: null,
      api: a.api,
      enviarParte,
      parteBytes: 10,
      paralelo: 1,
      esperar: semEspera,
    });
    expect(a.chamadas).toContain("assinar:2");
    expect(a.recebidas.get(2)).toBe(10);
  });

  it("desiste depois das tentativas, para as outras partes e não conclui nem aborta", async () => {
    const a = armazenamentoFalso();
    const esperar = vi.fn(semEspera);
    const enviarParte: EnviarParte = async (url, corpo, aoProgredir, sinal) => {
      if (url.endsWith("/1")) throw new ErroDeParte(500, "Falhou");
      return a.enviarParte(url, corpo, aoProgredir, sinal);
    };
    await expect(
      enviarArquivo({
        arquivo: arquivoDe(25),
        mediaId: "m1",
        variante: "original",
        mime: null,
        api: a.api,
        enviarParte,
        parteBytes: 10,
        paralelo: 1,
        tentativas: 3,
        esperar,
      }),
    ).rejects.toThrow("Falhou");
    expect(esperar).toHaveBeenCalledTimes(2);
    expect(a.api.concluir).not.toHaveBeenCalled();
    // Continua retomável: o motor nunca aborta sozinho.
    expect(a.api.abortar).not.toHaveBeenCalled();
  });

  it("pausado pelo sinal para com EnvioCancelado, sem concluir nem abortar", async () => {
    const a = armazenamentoFalso();
    const controle = new AbortController();
    const enviarParte: EnviarParte = async (url, corpo, aoProgredir, sinal) => {
      const etag = await a.enviarParte(url, corpo, aoProgredir, sinal);
      controle.abort();
      return etag;
    };
    await expect(
      enviarArquivo({
        arquivo: arquivoDe(25),
        mediaId: "m1",
        variante: "original",
        mime: null,
        api: a.api,
        enviarParte,
        parteBytes: 10,
        paralelo: 1,
        sinal: controle.signal,
        esperar: semEspera,
      }),
    ).rejects.toBeInstanceOf(EnvioCancelado);
    expect(a.api.concluir).not.toHaveBeenCalled();
    expect(a.api.abortar).not.toHaveBeenCalled();
  });

  it("já pausado antes de começar não chama a API", async () => {
    const a = armazenamentoFalso();
    const controle = new AbortController();
    controle.abort();
    await expect(
      enviarArquivo({
        arquivo: arquivoDe(5),
        mediaId: "m1",
        variante: "original",
        mime: null,
        api: a.api,
        enviarParte: a.enviarParte,
        sinal: controle.signal,
      }),
    ).rejects.toBeInstanceOf(EnvioCancelado);
    expect(a.chamadas).toEqual([]);
  });
});

describe("validações do arquivo", () => {
  it("reconhece vídeo e foto pelo MIME ou pela extensão", () => {
    expect(tipoDaMidia({ name: "gol.mp4", type: "video/mp4" })).toBe("video");
    expect(tipoDaMidia({ name: "A001.MXF", type: "" })).toBe("video");
    expect(tipoDaMidia({ name: "capa.jpg", type: "image/jpeg" })).toBe("foto");
    expect(tipoDaMidia({ name: "IMG_1.CR3", type: "" })).toBe("foto");
    expect(tipoDaMidia({ name: "sem-extensao", type: "" })).toBeNull();
    expect(tipoDaMidia({ name: "programa.exe", type: "application/x-msdownload" })).toBeNull();
  });

  it("reconhece os arquivos fixos do acervo, mesmo com MIME de imagem (BP-7.21)", () => {
    expect(tipoDaMidia({ name: "contrato.pdf", type: "application/pdf" })).toBe("arquivo");
    expect(tipoDaMidia({ name: "sem-extensao", type: "application/pdf" })).toBe("arquivo");
    expect(tipoDaMidia({ name: "Logo.PSD", type: "image/vnd.adobe.photoshop" })).toBe("arquivo");
    expect(tipoDaMidia({ name: "marca.svg", type: "image/svg+xml" })).toBe("arquivo");
    expect(tipoDaMidia({ name: "fonte.otf", type: "" })).toBe("arquivo");
    expect(tipoDaMidia({ name: "apresentacao.pptx", type: "" })).toBe("arquivo");
  });

  it("o accept do seletor cobre as extensões que o envio reconhece", () => {
    expect(ACEITE_DE_ARQUIVOS).toContain("video/*");
    expect(ACEITE_DE_ARQUIVOS).toContain(".mxf");
    expect(ACEITE_DE_ARQUIVOS).toContain(".cr3");
    expect(ACEITE_DE_ARQUIVOS).toContain(".pdf");
    expect(ACEITE_DE_ARQUIVOS).toContain(".psd");
  });

  it("aceita só MIME no formato do banco", () => {
    expect(mimeAceito(" Video/MP4 ")).toBe("video/mp4");
    expect(mimeAceito("")).toBeNull();
    expect(mimeAceito("video")).toBeNull();
  });

  it("recusa nome vazio, longo demais ou com caractere de controle", () => {
    expect(erroNoNomeDoArquivo("gol.mp4")).toBeNull();
    expect(erroNoNomeDoArquivo("")).not.toBeNull();
    expect(erroNoNomeDoArquivo("a".repeat(256))).not.toBeNull();
    expect(erroNoNomeDoArquivo("gol\u0007.mp4")).not.toBeNull();
  });

  it("identifica o mesmo arquivo por nome, tamanho e data", () => {
    expect(impressaoDoArquivo({ name: "gol.mp4", size: 10, lastModified: 5 })).toBe("gol.mp4::10::5");
  });

  it("a versão de relatório aponta para a impressão do original", () => {
    expect(impressaoBase(`capa.jpg::10::5${SUFIXO_DO_RELATORIO}`)).toBe("capa.jpg::10::5");
    expect(impressaoBase("capa.jpg::10::5")).toBe("capa.jpg::10::5");
  });

  it("vale para as versões geradas do vídeo (BP-7.08)", () => {
    for (const v of ["analise", "miniatura", "sinais"] as const) {
      expect(impressaoBase(impressaoDaVariante("gol.mp4::10::5", v))).toBe("gol.mp4::10::5");
    }
    // Um nome com "::" no meio não é sufixo de variante.
    expect(impressaoBase("a::b.mp4::10::5")).toBe("a::b.mp4::10::5");
  });
});

describe("mensagemDaSelecao", () => {
  it("avisa as fotos que subiram sem versão leve", () => {
    expect(mensagemDaSelecao({ adicionados: 2, retomados: 0, recusados: [], semVersaoDeRelatorio: 1 })?.texto).toBe(
      "2 arquivos na fila. 1 foto sem versão leve para o relatório (o navegador não abre esse formato; ela será gerada no servidor).",
    );
  });
});
