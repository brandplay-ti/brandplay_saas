import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  erroCurto,
  etagConfere,
  lerPartesDoItem,
  md5,
  MAX_TENTATIVAS,
  mimeValido,
  nomeDaVersao,
  nomeDoArquivo,
  PARTE_BYTES,
  planoDePartes,
  precisaDeVersoes,
  situacaoAposFalha,
  urlDaVersao,
  usaMultipart,
} from "./migracao_storage.ts";

const texto = (s: string) => new TextEncoder().encode(s);

Deno.test("md5: vetores da RFC 1321", () => {
  assertEquals(md5(texto("")), "d41d8cd98f00b204e9800998ecf8427e");
  assertEquals(md5(texto("a")), "0cc175b9c0f1b6a831c399e269772661");
  assertEquals(md5(texto("abc")), "900150983cd24fb0d6963f7d28e17f72");
  assertEquals(md5(texto("message digest")), "f96b697d7cb7938d525a2f31aaf161d0");
  assertEquals(
    md5(texto("12345678901234567890123456789012345678901234567890123456789012345678901234567890")),
    "57edf4a22be3c955ac49da2e2107b67a",
  );
});

Deno.test("md5: bordas de bloco (55, 56, 64 bytes) e bytes altos", () => {
  assertEquals(md5(new Uint8Array(55)), "c9ea3314b91c9fd4e38f9432064fd1f2");
  assertEquals(md5(new Uint8Array(56)), "e3c4dd21a9171fd39d208efa09bf7883");
  assertEquals(md5(new Uint8Array(64)), "3b5d3c7d207e37dceeedd301e35e2e58");
  assertEquals(md5(new Uint8Array([0xff, 0xfe, 0x80])).length, 32);
});

Deno.test("planoDePartes: cobre o arquivo sem sobra nem buraco", () => {
  assertEquals(planoDePartes(0), []);
  assertEquals(planoDePartes(10, 4), [
    { numero: 1, inicio: 0, fim: 3 },
    { numero: 2, inicio: 4, fim: 7 },
    { numero: 3, inicio: 8, fim: 9 },
  ]);
  assertEquals(planoDePartes(8, 4).length, 2);
  const grande = planoDePartes(3 * PARTE_BYTES + 1);
  assertEquals(grande.length, 4);
  assertEquals(grande[3], { numero: 4, inicio: 3 * PARTE_BYTES, fim: 3 * PARTE_BYTES });
  assertThrows(() => planoDePartes(-1));
  assertThrows(() => planoDePartes(1.5));
});

Deno.test("usaMultipart: só acima de uma parte", () => {
  assertEquals(usaMultipart(PARTE_BYTES), false);
  assertEquals(usaMultipart(PARTE_BYTES + 1), true);
});

Deno.test("nomeDoArquivo: último segmento, sem controle, até 255", () => {
  assertEquals(nomeDoArquivo("u/c/contrato-123.pdf"), "contrato-123.pdf");
  assertEquals(nomeDoArquivo("a/b/"), "b");
  assertEquals(nomeDoArquivo("a/\u0007x\ny.png"), "xy.png");
  assertEquals(nomeDoArquivo(""), "arquivo");
  assertEquals(nomeDoArquivo("a/   "), "arquivo");
  assertEquals(nomeDoArquivo("x".repeat(300)).length, 255);
});

Deno.test("mimeValido: aceita o formato do banco, senão binário", () => {
  assertEquals(mimeValido("image/JPEG"), "image/jpeg");
  assertEquals(mimeValido("text/plain; charset=utf-8"), "text/plain");
  assertEquals(mimeValido("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assertEquals(mimeValido(""), "application/octet-stream");
  assertEquals(mimeValido(null), "application/octet-stream");
  assertEquals(mimeValido("imagem"), "application/octet-stream");
});

Deno.test("precisaDeVersoes: foto de projeto e de ativo", () => {
  assertEquals(precisaDeVersoes("projetos", "image/jpeg"), true);
  assertEquals(precisaDeVersoes("ativos", "image/webp"), true);
  assertEquals(precisaDeVersoes("projetos", "video/mp4"), false);
  assertEquals(precisaDeVersoes("projetos", "image/gif"), false);
  assertEquals(precisaDeVersoes("patrocinadores", "image/png"), false);
  assertEquals(precisaDeVersoes(null, "image/png"), false);
});

Deno.test("etagConfere: aspas, maiúsculas e ETag fraco", () => {
  const h = "900150983cd24fb0d6963f7d28e17f72";
  assertEquals(etagConfere(`"${h}"`, h), true);
  assertEquals(etagConfere(h.toUpperCase(), h), true);
  assertEquals(etagConfere(`W/"${h}"`, h), true);
  assertEquals(etagConfere(`"${h}-2"`, h), false);
  assertEquals(etagConfere(null, h), false);
});

Deno.test("situacaoAposFalha e erroCurto", () => {
  assertEquals(situacaoAposFalha(1, false), "pendente");
  assertEquals(situacaoAposFalha(2, true), "copiando");
  assertEquals(situacaoAposFalha(MAX_TENTATIVAS, true), "erro");
  assertEquals(erroCurto(new Error("a\n  b")), "a b");
  assertEquals(erroCurto("x".repeat(900)).length, 500);
  assertEquals(erroCurto(""), "Erro desconhecido");
});

Deno.test("lerPartesDoItem: só partes válidas, em ordem", () => {
  assertEquals(lerPartesDoItem(null), []);
  assertEquals(
    lerPartesDoItem([
      { numero: 2, etag: "b", bytes: 5 },
      { numero: 1, etag: "a", bytes: 8 },
      { numero: 0, etag: "x", bytes: 1 },
      { numero: 3, etag: "", bytes: 1 },
      "lixo",
    ]),
    [{ numero: 1, etag: "a", bytes: 8 }, { numero: 2, etag: "b", bytes: 5 }],
  );
});

Deno.test("urlDaVersao: caminho codificado e caixa do lado maior", () => {
  const url = new URL(urlDaVersao("http://kong:8000/", "property-media", "u/p/foto 1.jpg", "miniatura"));
  assertEquals(url.pathname, "/storage/v1/render/image/authenticated/property-media/u/p/foto%201.jpg");
  assertEquals(url.searchParams.get("width"), "720");
  assertEquals(url.searchParams.get("height"), "720");
  assertEquals(url.searchParams.get("resize"), "contain");
});

Deno.test("nomeDaVersao: extensão do formato gerado", () => {
  assertEquals(nomeDaVersao("miniatura", "u/p/foto.png", "image/webp"), "miniatura-foto.webp");
  assertEquals(nomeDaVersao("exibicao", "u/p/foto", "image/jpeg"), "exibicao-foto.jpg");
  assertEquals(nomeDaVersao("miniatura", "u/p/.png", "image/png"), "miniatura-foto.png");
  assertEquals(nomeDaVersao("exibicao", "u/" + "x".repeat(300) + ".jpg", "image/webp").length <= 255, true);
});
