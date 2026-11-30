import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { assinarFotosDoR2, juntarFotos, lerFotosDoR2, type FotoDaPagina } from "./fotos_do_relatorio.ts";
import type { ConfigS3 } from "./s3.ts";

const PREFIXO = [
  "a6000000-0000-4000-8000-000000000001",
  "96000000-0000-4000-8000-000000000001",
  "96000000-0000-4000-8000-000000000001",
  "e6100000-0000-4000-8000-000000000001",
].join("/");

const cfg: ConfigS3 = {
  endpoint: "http://minio:9000",
  endpointPublico: "https://conta.r2.cloudflarestorage.com",
  regiao: "auto",
  bucket: "brandplay-midia",
  accessKeyId: "AKIDTESTE",
  secretAccessKey: "segredo-de-teste",
};

const foto = (id: string, doPatrocinador: boolean): FotoDaPagina => ({
  id,
  legenda: null,
  momento_id: null,
  etiquetas: [],
  capa: false,
  do_patrocinador: doPatrocinador,
  url: `https://x/${id}`,
  miniatura: `https://x/${id}`,
});

Deno.test("lerFotosDoR2: aceita só a versão relatorio no caminho do banco", () => {
  const lidas = lerFotosDoR2([
    { id: "1", chave: `${PREFIXO}/relatorio`, legenda: "Abertura", momento_id: null, etiquetas: ["Torcida", 3], capa: true, do_patrocinador: true },
    { id: "2", chave: `${PREFIXO}/original` },
    { id: "3", chave: "../outra-org/relatorio" },
    { id: "4", chave: `x/${PREFIXO}/relatorio` },
    { chave: `${PREFIXO}/relatorio` },
    null,
  ]);
  assertEquals(lidas, [
    {
      id: "1",
      chave: `${PREFIXO}/relatorio`,
      legenda: "Abertura",
      momento_id: null,
      etiquetas: ["Torcida"],
      // Foto do R2 nunca é a capa do projeto: a capa é da galeria.
      capa: false,
      do_patrocinador: true,
    },
  ]);
  assertEquals(lerFotosDoR2(null), []);
  assertEquals(lerFotosDoR2({ id: "1" }), []);
});

Deno.test("assinarFotosDoR2: URL de GET pelo endpoint público, por uma hora, sem a chave na resposta", async () => {
  const [assinada] = await assinarFotosDoR2(
    cfg,
    lerFotosDoR2([{ id: "1", chave: `${PREFIXO}/relatorio`, etiquetas: [], do_patrocinador: false }]),
    new Date("2026-11-29T12:00:00Z"),
  );
  const url = new URL(assinada.url);
  assertEquals(url.origin, "https://conta.r2.cloudflarestorage.com");
  assertEquals(url.pathname, `/brandplay-midia/${PREFIXO}/relatorio`);
  assertEquals(url.searchParams.get("X-Amz-Expires"), "3600");
  assert(url.searchParams.get("X-Amz-Signature"));
  assertEquals(assinada.miniatura, assinada.url);
  assertEquals("chave" in assinada, false);
  assert(!assinada.url.includes("segredo-de-teste"));
});

Deno.test("juntarFotos: as do patrocinador na frente, cada origem na sua ordem", () => {
  const galeria = [foto("g1", false), foto("g2", true)];
  const r2 = [foto("r1", true), foto("r2", false)];
  assertEquals(
    juntarFotos(galeria, r2).map((f) => f.id),
    ["g2", "r1", "g1", "r2"],
  );
  assertEquals(juntarFotos([], []), []);
});
