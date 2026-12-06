import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  assinarNaJanela,
  carregarIndice,
  chaveValida,
  idsDoR2,
  IndiceDeArquivos,
  lerLinhasDoMediaKit,
  montarMediaKit,
  slugDoMediaKitValido,
  type LeitorDeArquivos,
} from "./arquivos_publicos.ts";
import type { ConfigS3 } from "./s3.ts";

const ORG = "0a000000-0000-4000-8000-000000000001";
const PROJETO = "0b000000-0000-4000-8000-000000000001";
const OUTRO_PROJETO = "0b000000-0000-4000-8000-000000000002";
const FOTO = "0c000000-0000-4000-8000-000000000001";
const MINI = "0c000000-0000-4000-8000-000000000002";
const EXIB = "0c000000-0000-4000-8000-000000000003";
const MIDIA = "0d000000-0000-4000-8000-000000000001";

const chave = (area: string, dono: string, id: string) => `${ORG}/${area}/${dono}/${id}`;

const cfg: ConfigS3 = {
  endpoint: "http://minio:9000",
  endpointPublico: "http://127.0.0.1:9010",
  regiao: "us-east-1",
  bucket: "brandplay",
  accessKeyId: "AKIA",
  secretAccessKey: "segredo",
};

Deno.test("chave: só a montada pelo gatilho da 0056", () => {
  assertEquals(chaveValida(chave("projetos", PROJETO, FOTO)), true);
  assertEquals(chaveValida(`${ORG}/marca/${FOTO}`), true);
  assertEquals(chaveValida(`${ORG}/projetos/${PROJETO}/../${FOTO}`), false);
  assertEquals(chaveValida(`outro/${FOTO}`), false);
  assertEquals(chaveValida(null), false);
});

Deno.test("janela fixa: a mesma URL em qualquer momento da mesma hora, outra na hora seguinte", async () => {
  const k = chave("projetos", PROJETO, EXIB);
  const a = await assinarNaJanela(cfg, k, new Date("2026-12-06T14:01:00Z"));
  const b = await assinarNaJanela(cfg, k, new Date("2026-12-06T14:59:00Z"));
  const c = await assinarNaJanela(cfg, k, new Date("2026-12-06T15:00:00Z"));
  assertEquals(a, b);
  assertEquals(a === c, false);
  assertStringIncludes(a, "X-Amz-Date=20261206T140000Z");
  assertStringIncludes(a, "X-Amz-Expires=7200");
  assertStringIncludes(a, "http://127.0.0.1:9010/brandplay/");
});

Deno.test("media kit: descarta grupo, id e chave fora do formato; não assina caminho r2 cru", () => {
  const linhas = lerLinhasDoMediaKit([
    { grupo: "galeria", item_id: MIDIA, versao: "exibicao", object_key: chave("projetos", PROJETO, EXIB), caminho_antigo: null },
    { grupo: "galeria", item_id: MIDIA, versao: "exibicao", object_key: "../segredo", caminho_antigo: null },
    { grupo: "contrato", item_id: MIDIA, versao: "original", object_key: chave("contratos", PROJETO, FOTO), caminho_antigo: null },
    { grupo: "ativo", item_id: "x", versao: null, object_key: null, caminho_antigo: "u/a/foto.jpg" },
    { grupo: "capa", item_id: PROJETO, versao: null, object_key: null, caminho_antigo: `r2:${FOTO}` },
    { grupo: "patrocinador", item_id: MIDIA, versao: null, object_key: null, caminho_antigo: "u/logo.png" },
    null,
  ]);
  assertEquals(linhas.map((l) => [l.grupo, l.versao, l.caminho_antigo]), [
    ["galeria", "exibicao", null],
    ["patrocinador", null, "u/logo.png"],
  ]);
});

Deno.test("media kit: foto pelas versões, logo pelo original, antigo pela URL pública do bucket do grupo", async () => {
  const linhas = lerLinhasDoMediaKit([
    { grupo: "galeria", item_id: MIDIA, versao: "miniatura", object_key: chave("projetos", PROJETO, MINI), caminho_antigo: null },
    { grupo: "galeria", item_id: MIDIA, versao: "exibicao", object_key: chave("projetos", PROJETO, EXIB), caminho_antigo: null },
    { grupo: "patrocinador", item_id: PROJETO, versao: "original", object_key: chave("patrocinadores", PROJETO, FOTO), caminho_antigo: null },
    { grupo: "ativo", item_id: FOTO, versao: null, object_key: null, caminho_antigo: "u/a/foto.jpg" },
    { grupo: "capa", item_id: PROJETO, versao: null, object_key: null, caminho_antigo: "u/capa.jpg" },
  ]);
  const pagina = await montarMediaKit(
    linhas,
    (k) => Promise.resolve(`assinada:${k.split("/").pop()}`),
    (bucket, caminho) => `publica:${bucket}:${caminho}`,
  );
  assertEquals(pagina, {
    capa: { url: "publica:asset-photos:u/capa.jpg", miniatura: "publica:asset-photos:u/capa.jpg" },
    galeria: { [MIDIA]: { url: `assinada:${EXIB}`, miniatura: `assinada:${MINI}` } },
    ativos: { [FOTO]: { url: "publica:asset-photos:u/a/foto.jpg", miniatura: "publica:asset-photos:u/a/foto.jpg" } },
    patrocinadores: { [PROJETO]: `assinada:${FOTO}` },
  });
});

Deno.test("índice: só original da área e do dono esperados; versões junto", () => {
  const indice = new IndiceDeArquivos([
    { id: FOTO, original_id: null, versao: "original", area: "projetos", resource_id: PROJETO, object_key: chave("projetos", PROJETO, FOTO) },
    { id: MINI, original_id: FOTO, versao: "miniatura", area: "projetos", resource_id: PROJETO, object_key: chave("projetos", PROJETO, MINI) },
    { id: EXIB, original_id: FOTO, versao: "exibicao", area: "projetos", resource_id: PROJETO, object_key: chave("projetos", PROJETO, EXIB) },
  ]);
  assertEquals(indice.chaves(`r2:${FOTO}`, "projetos", PROJETO), {
    original: chave("projetos", PROJETO, FOTO),
    miniatura: chave("projetos", PROJETO, MINI),
    exibicao: chave("projetos", PROJETO, EXIB),
  });
  // Outro dono, outra área, a versão no lugar do original, caminho antigo.
  assertEquals(indice.chaves(`r2:${FOTO}`, "projetos", OUTRO_PROJETO), null);
  assertEquals(indice.chaves(`r2:${FOTO}`, "patrocinadores", PROJETO), null);
  assertEquals(indice.chaves(`r2:${MINI}`, "projetos", PROJETO), null);
  assertEquals(indice.chaves("u/p/foto.jpg", "projetos", PROJETO), null);
  assertEquals(idsDoR2([`r2:${FOTO}`, "u/p/foto.jpg", null, `r2:${FOTO.toUpperCase()}`]), [FOTO]);
});

Deno.test("carregarIndice: filtra pela organização e por enviado, busca originais e versões", async () => {
  const consultas: string[] = [];
  const leitor: LeitorDeArquivos = {
    from: () => ({
      select: () => ({
        in: (coluna, valores) => ({
          eq: (c1, v1) => ({
            eq: (c2, v2) => {
              consultas.push(`${coluna} in ${valores.length} & ${c1}=${v1} & ${c2}=${v2}`);
              return Promise.resolve({ data: [], error: null });
            },
          }),
        }),
      }),
    }),
  };
  await carregarIndice(leitor, ORG, [FOTO]);
  assertEquals(consultas, [
    `id in 1 & organization_id=${ORG} & status=enviado`,
    `original_id in 1 & organization_id=${ORG} & status=enviado`,
  ]);
  assertEquals((await carregarIndice(leitor, ORG, [])).chaves(`r2:${FOTO}`, "projetos", PROJETO), null);
  assertEquals(consultas.length, 2);
});

Deno.test("slug do media kit: minúsculas, dígitos e hífen, até 80", () => {
  assertEquals(slugDoMediaKitValido("copa-sul-2025"), true);
  assertEquals(slugDoMediaKitValido("-copa-"), true);
  assertEquals(slugDoMediaKitValido("---"), false);
  assertEquals(slugDoMediaKitValido("Copa"), false);
  assertEquals(slugDoMediaKitValido("copa/../x"), false);
  assertEquals(slugDoMediaKitValido("a".repeat(81)), false);
  assertEquals(slugDoMediaKitValido(42), false);
});
