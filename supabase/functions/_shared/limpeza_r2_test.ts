import { assert, assertEquals, assertFalse } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chaveValida, decidir, erroDaRemocao, lerBearer, remocaoConcluida, tokenConfere } from "./limpeza_r2.ts";

const CHAVE =
  "b1efd4c9-e43a-41c6-bfc2-64960f8d8956/89297609-a667-4b15-9223-451e7b13bcf1/8f08258d-0075-4d53-8aff-6cd9d0b69e18/844ae3c2-5520-4183-b810-aecc543b34fc/original";
const item = (object_key = CHAVE) => ({ id: "1", object_key, upload_id: null, attempts: 0 });

Deno.test("tokenConfere: só o token igual confere", () => {
  assert(tokenConfere("a".repeat(64), "a".repeat(64)));
  assertFalse(tokenConfere("a".repeat(64), "b".repeat(64)));
  assertFalse(tokenConfere("a".repeat(63), "a".repeat(64)));
  assertFalse(tokenConfere("a".repeat(65), "a".repeat(64)));
  assertFalse(tokenConfere("", ""));
  assertFalse(tokenConfere(null, "a".repeat(64)));
  assertFalse(tokenConfere("a".repeat(64), null));
});

Deno.test("lerBearer: só o formato Bearer <token>", () => {
  assertEquals(lerBearer("Bearer abc123"), "abc123");
  assertEquals(lerBearer("bearer abc123"), null);
  assertEquals(lerBearer("Bearer"), null);
  assertEquals(lerBearer("Bearer a b"), null);
  assertEquals(lerBearer(null), null);
});

Deno.test("chaveValida: só a chave montada pela 0049", () => {
  assert(chaveValida(CHAVE));
  assert(chaveValida(CHAVE.replace(/original$/, "relatorio")));
  assertFalse(chaveValida(""));
  assertFalse(chaveValida("_spike/ola.txt"));
  assertFalse(chaveValida(CHAVE.split("/").slice(0, 4).join("/")), "prefixo da mídia apagaria tudo de uma vez");
  assertFalse(chaveValida(`${CHAVE}/../x`));
  assertFalse(chaveValida(CHAVE.toUpperCase()));
  assertFalse(chaveValida(`/${CHAVE}`));
});

Deno.test("chaveValida: também a chave dos demais arquivos (0056)", () => {
  const [org, dono, arquivo] = CHAVE.split("/");
  assert(chaveValida(`${org}/contratos/${dono}/${arquivo}`));
  assert(chaveValida(`${org}/brandtrack/${dono}/${arquivo}`));
  assert(chaveValida(`${org}/marca/${arquivo}`));
  assertFalse(chaveValida(`${org}/contratos/${dono}`), "prefixo do dono apagaria todos os arquivos dele");
  assertFalse(chaveValida(`${org}/contratos`));
  assertFalse(chaveValida(`${org}/fotos/${dono}/${arquivo}`), "área fora da lista");
  assertFalse(chaveValida(`${org}/marca/${dono}/${arquivo}`), "marca não tem dono no caminho");
  assertFalse(chaveValida(`${org}/contratos/${dono}/${arquivo}/x`));
});

Deno.test("decidir: restore cancela, chave estranha é recusada, o resto apaga", () => {
  assertEquals(decidir(item(), true).acao, "cancelar");
  assertEquals(decidir(item("lixo"), false).acao, "recusar");
  assertEquals(decidir(item("lixo"), true).acao, "cancelar");
  assertEquals(decidir(item(), false), { acao: "apagar" });
});

Deno.test("remocaoConcluida: 204, 200 e 404 contam como feito", () => {
  assert(remocaoConcluida(204));
  assert(remocaoConcluida(200));
  assert(remocaoConcluida(404));
  assertFalse(remocaoConcluida(403));
  assertFalse(remocaoConcluida(500));
});

Deno.test("erroDaRemocao: sem URL nem corpo", () => {
  assertEquals(erroDaRemocao("apagar", 403), "apagar: R2 respondeu 403");
});
