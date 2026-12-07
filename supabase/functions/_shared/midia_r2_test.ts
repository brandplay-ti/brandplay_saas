import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  erroNoXml,
  lerPartes,
  lerPedido,
  lerUploadId,
  mimeDoObjeto,
  normalizarEtag,
  PedidoInvalido,
  statusDaMidiaAposEnvio,
  tetoDaVariante,
  xmlDeConclusao,
} from "./midia_r2.ts";

Deno.test("status depois do envio: foto fica pronta com original e relatório, em qualquer ordem", () => {
  const foto = (status: string) => ({ kind: "foto", status });
  // Relatório subiu primeiro: ainda não há original, nada muda.
  assertEquals(statusDaMidiaAposEnvio(foto("enviando"), new Set(["relatorio"])), null);
  // Original sem relatório (formato que o navegador não abre): só enviado.
  assertEquals(statusDaMidiaAposEnvio(foto("enviando"), new Set(["original"])), "enviado");
  assertEquals(statusDaMidiaAposEnvio(foto("enviando"), new Set(["relatorio", "original"])), "pronto");
  assertEquals(statusDaMidiaAposEnvio(foto("enviado"), new Set(["original", "relatorio"])), "pronto");
  assertEquals(statusDaMidiaAposEnvio(foto("pronto"), new Set(["original", "relatorio"])), null);
});

Deno.test("status depois do envio: vídeo para em enviado, sem voltar de um status posterior", () => {
  const video = (status: string) => ({ kind: "video", status });
  assertEquals(statusDaMidiaAposEnvio(video("enviando"), new Set(["original"])), "enviado");
  assertEquals(statusDaMidiaAposEnvio(video("erro"), new Set(["original"])), "enviado");
  // Relatório não é variante de vídeo: não promove para pronto.
  assertEquals(statusDaMidiaAposEnvio(video("enviando"), new Set(["original", "relatorio"])), "enviado");
  // Só a análise, sem os sinais, ainda não basta.
  assertEquals(statusDaMidiaAposEnvio(video("enviando"), new Set(["original", "analise"])), "enviado");
  // Processamento no servidor (BP-7.10) já passou deste ponto: o envio de outra variante não mexe.
  assertEquals(statusDaMidiaAposEnvio(video("processando"), new Set(["original", "analise", "sinais"])), null);
  assertEquals(statusDaMidiaAposEnvio(video("pronto"), new Set(["original"])), null);
});

Deno.test("status depois do envio: vídeo processado no navegador fica pronto, em qualquer ordem (BP-7.08)", () => {
  const video = (status: string) => ({ kind: "video", status });
  // Análise e sinais sobem antes do original: sem original, nada muda.
  assertEquals(statusDaMidiaAposEnvio(video("enviando"), new Set(["analise", "sinais", "miniatura"])), null);
  assertEquals(statusDaMidiaAposEnvio(video("enviando"), new Set(["analise", "sinais", "original"])), "pronto");
  // Original já tinha subido: os sinais chegam depois e completam.
  assertEquals(statusDaMidiaAposEnvio(video("enviado"), new Set(["original", "analise", "sinais"])), "pronto");
  assertEquals(statusDaMidiaAposEnvio(video("pronto"), new Set(["original", "analise", "sinais"])), null);
});

Deno.test("status depois do envio: arquivo do acervo fica pronto só com o original (BP-7.21)", () => {
  const arquivo = (status: string) => ({ kind: "arquivo", status });
  assertEquals(statusDaMidiaAposEnvio(arquivo("enviando"), new Set(["original"])), "pronto");
  assertEquals(statusDaMidiaAposEnvio(arquivo("erro"), new Set(["original"])), "pronto");
  assertEquals(statusDaMidiaAposEnvio(arquivo("enviando"), new Set<string>()), null);
  assertEquals(statusDaMidiaAposEnvio(arquivo("pronto"), new Set(["original"])), null);
});

Deno.test("teto da versão gerada: só o original fica sem teto (RNF5)", () => {
  assertEquals(tetoDaVariante("original"), null);
  assertEquals(tetoDaVariante("sinais"), 5 * 1024 * 1024);
  assertEquals(tetoDaVariante("miniatura"), 2 * 1024 * 1024);
  assertEquals(tetoDaVariante("relatorio"), 20 * 1024 * 1024);
  assertEquals(tetoDaVariante("analise"), 4 * 1024 * 1024 * 1024);
});

Deno.test("sinais: só JSON", () => {
  assertEquals(mimeDoObjeto("sinais", null, "application/json"), "application/json");
  assertThrows(() => mimeDoObjeto("sinais", null, "text/plain"), PedidoInvalido);
});

const MIDIA = "e4000000-0000-4000-8000-000000000001";
const OBJETO = "0b000000-0000-4000-8000-000000000001";

Deno.test("iniciar: só mídia, variante e tipo; nada de organização ou caminho", () => {
  const pedido = lerPedido({
    acao: "iniciar",
    media_id: MIDIA.toUpperCase(),
    variante: "analise",
    mime: "video/mp4",
    organization_id: "b4000000-0000-4000-8000-000000000002",
    object_key: "outra-org/x",
  });
  assertEquals(pedido, { acao: "iniciar", mediaId: MIDIA, variante: "analise", mime: "video/mp4" });
  assertThrows(() => lerPedido({ acao: "iniciar", media_id: "x", variante: "original" }), PedidoInvalido);
  assertThrows(() => lerPedido({ acao: "iniciar", media_id: MIDIA, variante: "corte-9x16" }), PedidoInvalido);
  assertThrows(() => lerPedido({ acao: "iniciar", media_id: MIDIA, variante: "original", mime: "text/html<script>" }), PedidoInvalido);
});

Deno.test("assinar_partes: lote de 1 a 100, números de 1 a 10.000, sem repetição", () => {
  assertEquals(lerPedido({ acao: "assinar_partes", objeto_id: OBJETO, partes: [3, 1, 3, 2] }), {
    acao: "assinar_partes",
    objetoId: OBJETO,
    partes: [1, 2, 3],
  });
  for (const partes of [[], [0], [10_001], [1.5], ["1"], Array.from({ length: 101 }, (_, i) => i + 1)]) {
    assertThrows(() => lerPedido({ acao: "assinar_partes", objeto_id: OBJETO, partes }), PedidoInvalido);
  }
});

Deno.test("concluir: ETag normalizado, partes em ordem e sem repetição", () => {
  const pedido = lerPedido({
    acao: "concluir",
    objeto_id: OBJETO,
    partes: [
      { numero: 2, etag: "\"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB\"" },
      { numero: 1, etag: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    ],
  });
  assertEquals(pedido, {
    acao: "concluir",
    objetoId: OBJETO,
    partes: [
      { numero: 1, etag: "\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"" },
      { numero: 2, etag: "\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\"" },
    ],
  });
  assertThrows(
    () => lerPedido({ acao: "concluir", objeto_id: OBJETO, partes: [{ numero: 1, etag: "aa" }, { numero: 1, etag: "bb" }] }),
    PedidoInvalido,
  );
  assertThrows(() => lerPedido({ acao: "concluir", objeto_id: OBJETO, partes: [{ numero: 1, etag: "<x>" }] }), PedidoInvalido);
});

Deno.test("ler: baixar opcional e booleano", () => {
  assertEquals(lerPedido({ acao: "ler", media_id: MIDIA, variante: "original" }), {
    acao: "ler",
    mediaId: MIDIA,
    variante: "original",
    baixar: false,
  });
  assertEquals((lerPedido({ acao: "ler", media_id: MIDIA, variante: "original", baixar: true }) as { baixar: boolean }).baixar, true);
  assertThrows(() => lerPedido({ acao: "ler", media_id: MIDIA, variante: "original", baixar: "sim" }), PedidoInvalido);
  assertThrows(() => lerPedido({ acao: "apagar", media_id: MIDIA }), PedidoInvalido);
  assertThrows(() => lerPedido(null), PedidoInvalido);
});

Deno.test("tipo do objeto: original segue a mídia, demais só da lista", () => {
  assertEquals(mimeDoObjeto("original", "video/quicktime", null), "video/quicktime");
  assertEquals(mimeDoObjeto("original", null, null), "application/octet-stream");
  assertEquals(mimeDoObjeto("original", "lixo", null), "application/octet-stream");
  assertEquals(mimeDoObjeto("analise", null, "video/mp4"), "video/mp4");
  assertEquals(mimeDoObjeto("relatorio", null, "image/webp"), "image/webp");
  assertThrows(() => mimeDoObjeto("analise", null, "video/quicktime"), PedidoInvalido);
  assertThrows(() => mimeDoObjeto("miniatura", null, null), PedidoInvalido);
});

Deno.test("ETag: aspas, hexadecimal e sufixo de multipart", () => {
  assertEquals(normalizarEtag("ABCDEF0123456789abcdef0123456789"), "\"abcdef0123456789abcdef0123456789\"");
  assertEquals(normalizarEtag("\"abcdef0123456789abcdef0123456789-12\""), "\"abcdef0123456789abcdef0123456789-12\"");
  assertEquals(normalizarEtag("xyz"), null);
  assertEquals(normalizarEtag(42), null);
});

Deno.test("XML do multipart: conclusão, UploadId, erro em 200 e página do ListParts", () => {
  assertEquals(
    xmlDeConclusao([{ numero: 1, etag: "\"aa\"" }, { numero: 2, etag: "\"bb\"" }]),
    "<CompleteMultipartUpload xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">" +
      "<Part><PartNumber>1</PartNumber><ETag>&quot;aa&quot;</ETag></Part>" +
      "<Part><PartNumber>2</PartNumber><ETag>&quot;bb&quot;</ETag></Part>" +
      "</CompleteMultipartUpload>",
  );
  assertEquals(
    lerUploadId("<InitiateMultipartUploadResult><Bucket>b</Bucket><Key>k</Key><UploadId>abc&amp;123</UploadId></InitiateMultipartUploadResult>"),
    "abc&123",
  );
  assertEquals(lerUploadId("<Error><Code>AccessDenied</Code></Error>"), null);
  assertEquals(erroNoXml("<Error><Code>InvalidPart</Code><Message>x</Message></Error>"), "InvalidPart");
  assertEquals(erroNoXml("<CompleteMultipartUploadResult><ETag>&quot;x-2&quot;</ETag></CompleteMultipartUploadResult>"), null);

  const pagina = lerPartes(
    "<ListPartsResult><IsTruncated>true</IsTruncated><NextPartNumberMarker>2</NextPartNumberMarker>" +
      "<Part><PartNumber>1</PartNumber><ETag>&quot;aa&quot;</ETag><Size>5242880</Size></Part>" +
      "<Part><PartNumber>2</PartNumber><ETag>\"bb\"</ETag><Size>100</Size></Part>" +
      "</ListPartsResult>",
  );
  assertEquals(pagina, {
    partes: [
      { numero: 1, etag: "\"aa\"", tamanho: 5242880 },
      { numero: 2, etag: "\"bb\"", tamanho: 100 },
    ],
    proximoMarcador: 2,
  });
  assertEquals(lerPartes("<ListPartsResult><IsTruncated>false</IsTruncated></ListPartsResult>").proximoMarcador, null);
});
