import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { gravarPdfNoR2, nomeDoPdf, type Buscar } from "./pdf_no_r2.ts";
import type { ConfigS3 } from "./s3.ts";

const CFG: ConfigS3 = {
  endpoint: "http://minio:9000",
  endpointPublico: "http://localhost:9010",
  regiao: "us-east-1",
  bucket: "brandplay-midia-dev",
  accessKeyId: "AKID",
  secretAccessKey: "SEGREDO",
};

const CHAVE = "org/propostas/p1/f1";

function registroFalso() {
  const eventos: string[] = [];
  return {
    eventos,
    registro: {
      criar: () => {
        eventos.push("criar");
        return Promise.resolve({ id: "f1", object_key: CHAVE });
      },
      concluir: (id: string, tamanho: number) => {
        eventos.push(`concluir:${id}:${tamanho}`);
        return Promise.resolve();
      },
      descartar: (id: string) => {
        eventos.push(`descartar:${id}`);
        return Promise.resolve();
      },
    },
  };
}

Deno.test("grava o PDF com PUT na chave do banco e registra o tamanho do HEAD", async () => {
  const { eventos, registro } = registroFalso();
  const chamadas: Array<{ metodo: string; url: string; tipo?: string }> = [];
  const falso: Buscar = (url, init) => {
    const metodo = init.method;
    chamadas.push({ metodo, url, tipo: init.headers?.["Content-Type"] });
    return Promise.resolve(
      metodo === "HEAD"
        ? new Response(null, { status: 200, headers: { "content-length": "1234" } })
        : new Response(null, { status: 200 }),
    );
  };

  const id = await gravarPdfNoR2({ cfg: CFG, bytes: new Uint8Array([1, 2, 3]), registro, fetch: falso });

  assertEquals(id, "f1");
  assertEquals(eventos, ["criar", "concluir:f1:1234"]);
  assertEquals(chamadas.map((c) => c.metodo), ["PUT", "HEAD"]);
  assert(chamadas[0].url.startsWith(`http://minio:9000/brandplay-midia-dev/${CHAVE}?`));
  assertEquals(chamadas[0].tipo, "application/pdf");
});

Deno.test("PUT recusado: descarta o registro e repassa o erro", async () => {
  const { eventos, registro } = registroFalso();
  const falso: Buscar = () => Promise.resolve(new Response("nao", { status: 403 }));

  await assertRejects(() => gravarPdfNoR2({ cfg: CFG, bytes: new Uint8Array([1]), registro, fetch: falso }));
  assertEquals(eventos, ["criar", "descartar:f1"]);
});

Deno.test("HEAD sem tamanho: descarta em vez de registrar tamanho inventado", async () => {
  const { eventos, registro } = registroFalso();
  const falso: Buscar = (_url, init) =>
    Promise.resolve(init.method === "HEAD" ? new Response(null, { status: 404 }) : new Response(null, { status: 200 }));

  await assertRejects(() => gravarPdfNoR2({ cfg: CFG, bytes: new Uint8Array([1]), registro, fetch: falso }));
  assertEquals(eventos, ["criar", "descartar:f1"]);
});

Deno.test("outro tipo de arquivo vai com o próprio Content-Type", async () => {
  const { registro } = registroFalso();
  const tipos: Array<string | undefined> = [];
  const falso: Buscar = (_url, init) => {
    tipos.push(init.headers?.["Content-Type"]);
    return Promise.resolve(new Response(null, { status: 200, headers: { "content-length": "9" } }));
  };
  await gravarPdfNoR2({ cfg: CFG, bytes: new Uint8Array([1]), registro, mime: "image/jpeg", fetch: falso });
  assertEquals(tipos[0], "image/jpeg");
});

Deno.test("nome do PDF com a data", () => {
  assertEquals(nomeDoPdf("proposta", new Date("2026-12-06T15:00:00Z")), "proposta-2026-12-06.pdf");
  assertEquals(nomeDoPdf("contrato", new Date("2026-01-02T00:00:00Z")), "contrato-2026-01-02.pdf");
});
