import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { erroDeLimite } from "./limite_plano.ts";

Deno.test("erroDeLimite: reconhece o hint do gatilho", () => {
  assertEquals(
    erroDeLimite({ code: "23514", message: "Limite de armazenamento do plano Pro atingido.", hint: "limite_plano:armazenamento", details: "" }),
    { error: "Limite de armazenamento do plano Pro atingido.", hint: "limite_plano:armazenamento", details: null },
  );
  assertEquals(erroDeLimite({ message: "", hint: "limite_plano:usuarios", details: " pro " })?.details, "pro");
  assertEquals(erroDeLimite({ message: "", hint: "limite_plano:usuarios" })?.error, "Limite do plano atingido.");
});

Deno.test("erroDeLimite: outro erro qualquer devolve null", () => {
  assertEquals(erroDeLimite(null), null);
  assertEquals(erroDeLimite("texto"), null);
  assertEquals(erroDeLimite({ code: "23505", message: "duplicada", hint: null }), null);
  assertEquals(erroDeLimite({ message: "x", hint: "outra coisa" }), null);
});
