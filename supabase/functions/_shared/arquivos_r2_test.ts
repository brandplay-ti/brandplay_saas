import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  AREAS,
  cabeNaArea,
  idDeArquivoR2,
  inicioDaJanela,
  lerPedidoDeArquivo,
  mimeDaArea,
  PedidoInvalido,
  REGRAS_DA_AREA,
  VALIDADE_DA_JANELA,
  validadeRestante,
} from "./arquivos_r2.ts";

const RECURSO = "c5000000-0000-4000-8000-000000000001";
const ARQUIVO = "f5000000-0000-4000-8000-000000000001";

Deno.test("áreas: a lista bate com o check da 0062 e toda área tem regra", () => {
  assertEquals([...AREAS].sort(), [
    "ativos",
    "brandtrack",
    "brandtrack_marcas",
    "checklist",
    "contratos",
    "entregas",
    "marca",
    "oportunidades",
    "patrocinadores",
    "projetos",
    "propostas",
  ]);
  for (const area of AREAS) assertEquals(REGRAS_DA_AREA[area].maxBytes > 0, true);
});

Deno.test("áreas: iguais às do check stored_files_area_check da migration 0062", async () => {
  const sql = await Deno.readTextFile(new URL("../../migrations/0062_arquivos_publicos_no_r2.sql", import.meta.url));
  const check = sql.match(/stored_files_area_check check \(\s*area in \(([^)]*)\)/);
  const doBanco = [...(check?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  assertEquals(doBanco, [...AREAS].sort());
});

Deno.test("criar: lê área, dono, nome, tipo e tamanho; ignora organização e caminho", () => {
  const pedido = lerPedidoDeArquivo({
    acao: "criar",
    area: "contratos",
    recurso_id: RECURSO.toUpperCase(),
    nome: "  Contrato assinado.pdf ",
    mime: "application/pdf",
    tamanho: 1234,
    organization_id: "outra",
    object_key: "outra/coisa",
  });
  assertEquals(pedido, {
    acao: "criar",
    area: "contratos",
    recursoId: RECURSO,
    nome: "Contrato assinado.pdf",
    mime: "application/pdf",
    tamanho: 1234,
  });
});

Deno.test("criar: sem tipo vira binário genérico onde a área aceita qualquer tipo", () => {
  const pedido = lerPedidoDeArquivo({ acao: "criar", area: "propostas", recurso_id: RECURSO, nome: "x", tamanho: 0 });
  assertEquals(pedido.acao === "criar" && pedido.mime, "application/octet-stream");
});

Deno.test("criar: recusa área, dono, nome e tamanho inválidos", () => {
  const base = { acao: "criar", area: "contratos", recurso_id: RECURSO, nome: "a.pdf", tamanho: 10 };
  for (const corpo of [
    { ...base, area: "fotos" },
    { ...base, recurso_id: "../x" },
    { ...base, nome: "" },
    { ...base, nome: "a".repeat(256) },
    { ...base, nome: "a\u0000b.pdf" },
    { ...base, nome: "a\nb.pdf" },
    { ...base, tamanho: -1 },
    { ...base, tamanho: 1.5 },
    { ...base, tamanho: "10" },
    { ...base, tamanho: 50_000_001 },
    { ...base, mime: "text html" },
  ]) {
    assertThrows(() => lerPedidoDeArquivo(corpo), PedidoInvalido);
  }
});

Deno.test("tipo por área: marca e checklist só imagem; brandtrack imagem ou vídeo", () => {
  assertEquals(mimeDaArea("marca", "image/png"), "image/png");
  assertThrows(() => mimeDaArea("marca", "application/pdf"), PedidoInvalido);
  assertThrows(() => mimeDaArea("marca", undefined), PedidoInvalido);
  assertEquals(mimeDaArea("checklist", "image/jpeg"), "image/jpeg");
  assertThrows(() => mimeDaArea("checklist", "video/mp4"), PedidoInvalido);
  assertEquals(mimeDaArea("brandtrack", "video/mp4"), "video/mp4");
  assertThrows(() => mimeDaArea("brandtrack", "text/html"), PedidoInvalido);
  assertEquals(mimeDaArea("contratos", "text/html"), "text/html");
});

Deno.test("limite por área: vale o tamanho real, em base decimal", () => {
  assertEquals(cabeNaArea("marca", 5_000_000), true);
  assertEquals(cabeNaArea("marca", 5_000_001), false);
  assertEquals(cabeNaArea("brandtrack", 500_000_000), true);
  assertEquals(cabeNaArea("contratos", -1), false);
  assertEquals(cabeNaArea("contratos", Number.NaN), false);
});

Deno.test("demais ações: só o id do arquivo, partes validadas como na midia-r2", () => {
  assertEquals(lerPedidoDeArquivo({ acao: "ler", arquivo_id: ARQUIVO }), { acao: "ler", arquivoId: ARQUIVO, baixar: false, versao: null });
  assertEquals(lerPedidoDeArquivo({ acao: "ler", arquivo_id: ARQUIVO, baixar: true }), { acao: "ler", arquivoId: ARQUIVO, baixar: true, versao: null });
  assertEquals(lerPedidoDeArquivo({ acao: "excluir", arquivo_id: ARQUIVO }), { acao: "excluir", arquivoId: ARQUIVO });
  assertEquals(lerPedidoDeArquivo({ acao: "abortar", arquivo_id: ARQUIVO }), { acao: "abortar", arquivoId: ARQUIVO });
  assertEquals(lerPedidoDeArquivo({ acao: "assinar_partes", arquivo_id: ARQUIVO, partes: [2, 1, 2] }), {
    acao: "assinar_partes",
    arquivoId: ARQUIVO,
    partes: [1, 2],
  });
  assertEquals(
    lerPedidoDeArquivo({ acao: "concluir", arquivo_id: ARQUIVO, partes: [{ numero: 1, etag: '"ABC"' }] }),
    { acao: "concluir", arquivoId: ARQUIVO, partes: [{ numero: 1, etag: '"abc"' }] },
  );
  assertThrows(() => lerPedidoDeArquivo({ acao: "ler", arquivo_id: "x" }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ acao: "ler", arquivo_id: ARQUIVO, baixar: "sim" }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ acao: "assinar_partes", arquivo_id: ARQUIVO, partes: [] }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ acao: "concluir", arquivo_id: ARQUIVO, partes: [{ numero: 1, etag: "x" }] }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ acao: "apagar_tudo" }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo(null), PedidoInvalido);
});

Deno.test("ler_varios: ids validados, sem repetição, de 1 a 100", () => {
  const OUTRO = "22222222-2222-4222-8222-222222222222";
  assertEquals(lerPedidoDeArquivo({ acao: "ler_varios", arquivo_ids: [ARQUIVO, OUTRO, ARQUIVO.toUpperCase()] }), {
    acao: "ler_varios",
    arquivoIds: [ARQUIVO, OUTRO],
    versao: null,
  });
  assertThrows(() => lerPedidoDeArquivo({ acao: "ler_varios", arquivo_ids: [] }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ acao: "ler_varios", arquivo_ids: [ARQUIVO, "x"] }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ acao: "ler_varios", arquivo_ids: ARQUIVO }), PedidoInvalido);
  assertThrows(
    () => lerPedidoDeArquivo({ acao: "ler_varios", arquivo_ids: Array.from({ length: 101 }, () => ARQUIVO) }),
    PedidoInvalido,
  );
});

Deno.test("idDeArquivoR2: só r2:<uuid>; caminho antigo do Storage é null", () => {
  assertEquals(idDeArquivoR2(`r2:${ARQUIVO.toUpperCase()}`), ARQUIVO);
  assertEquals(idDeArquivoR2("org/entrega/123.jpg"), null);
  assertEquals(idDeArquivoR2("r2:nao-e-uuid"), null);
  assertEquals(idDeArquivoR2(null), null);
});

const ORIGINAL = "f5000000-0000-4000-8000-0000000000aa";

Deno.test("criar_versao: só miniatura ou exibicao, imagem, até 20 MB; área e dono vêm do original", () => {
  const pedido = lerPedidoDeArquivo({
    acao: "criar_versao",
    original_id: ORIGINAL.toUpperCase(),
    versao: "miniatura",
    nome: "foto.webp",
    mime: "image/webp",
    tamanho: 80_000,
    area: "contratos",
    recurso_id: RECURSO,
  });
  assertEquals(pedido, {
    acao: "criar_versao",
    originalId: ORIGINAL,
    versao: "miniatura",
    nome: "foto.webp",
    mime: "image/webp",
    tamanho: 80_000,
  });
  const base = { acao: "criar_versao", original_id: ORIGINAL, versao: "exibicao", nome: "f.jpg", mime: "image/jpeg", tamanho: 1 };
  assertThrows(() => lerPedidoDeArquivo({ ...base, versao: "original" }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ ...base, versao: undefined }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ ...base, mime: "video/mp4" }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ ...base, tamanho: 20_000_001 }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ ...base, original_id: "x" }), PedidoInvalido);
});

Deno.test("ler e ler_varios: versão opcional, só miniatura ou exibicao", () => {
  assertEquals(lerPedidoDeArquivo({ acao: "ler", arquivo_id: ARQUIVO }), {
    acao: "ler",
    arquivoId: ARQUIVO,
    baixar: false,
    versao: null,
  });
  assertEquals(lerPedidoDeArquivo({ acao: "ler_varios", arquivo_ids: [ARQUIVO], versao: "miniatura" }), {
    acao: "ler_varios",
    arquivoIds: [ARQUIVO],
    versao: "miniatura",
  });
  assertThrows(() => lerPedidoDeArquivo({ acao: "ler", arquivo_id: ARQUIVO, versao: "original" }), PedidoInvalido);
  assertThrows(() => lerPedidoDeArquivo({ acao: "ler_varios", arquivo_ids: [ARQUIVO], versao: 1 }), PedidoInvalido);
});

Deno.test("janela fixa: início da hora UTC, validade de 2 h e pelo menos 1 h restante", () => {
  const agora = new Date("2026-12-06T14:37:12.345Z");
  assertEquals(inicioDaJanela(agora).toISOString(), "2026-12-06T14:00:00.000Z");
  assertEquals(inicioDaJanela(new Date("2026-12-06T14:00:00.000Z")).toISOString(), "2026-12-06T14:00:00.000Z");
  assertEquals(validadeRestante(agora), VALIDADE_DA_JANELA - (37 * 60 + 12));
  assertEquals(validadeRestante(new Date("2026-12-06T14:59:59.999Z")) >= 3600, true);
});

Deno.test("áreas novas: projetos aceita foto e vídeo; ativos e marcas do BrandTrack só imagem", () => {
  assertEquals(mimeDaArea("projetos", "video/mp4"), "video/mp4");
  assertThrows(() => mimeDaArea("ativos", "video/mp4"), PedidoInvalido);
  assertThrows(() => mimeDaArea("brandtrack_marcas", "application/pdf"), PedidoInvalido);
});
