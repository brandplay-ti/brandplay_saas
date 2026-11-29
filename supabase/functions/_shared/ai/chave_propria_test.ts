// Testes das regras da chave de IA própria (BP-7.19), sem rede nem banco.

import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  avisoAosSuperadmins,
  lerPedidoDaChavePropria,
  linhaDoEvento,
  modelosDaChavePropria,
  podeGerirChave,
  respostaDaChaveSalva,
} from "./chave_propria.ts";
import { ErroDeNegocio, type MetadadosCredencial } from "./gestao_de_chave.ts";
import { MODELOS_PADRAO } from "./modelos.ts";

const ORG = "a7000000-0000-4000-8000-000000000001";
const USUARIO = "7a000000-0000-4000-8000-00000000000a";
const CHAVE = "sk-teste-0123456789abcd";

Deno.test("lerPedido — salvar e testar exigem organização, fornecedor e chave", () => {
  assertEquals(lerPedidoDaChavePropria({ acao: "salvar", organization_id: ORG, fornecedor: "gemini", chave: ` ${CHAVE} ` }), {
    acao: "salvar",
    organizationId: ORG,
    fornecedor: "gemini",
    chave: CHAVE,
  });
  assertThrows(() => lerPedidoDaChavePropria({ acao: "testar", organization_id: ORG, fornecedor: "deepseek", chave: CHAVE }), ErroDeNegocio);
  assertThrows(() => lerPedidoDaChavePropria({ acao: "salvar", organization_id: ORG, fornecedor: "openai", chave: "curta" }), ErroDeNegocio);
});

Deno.test("lerPedido — remover só precisa da organização", () => {
  assertEquals(lerPedidoDaChavePropria({ acao: "remover", organization_id: ORG, chave: "ignorada" }), {
    acao: "remover",
    organizationId: ORG,
  });
});

Deno.test("lerPedido — recusa ação desconhecida, organização inválida e corpo vazio", () => {
  assertThrows(() => lerPedidoDaChavePropria({ acao: "definir_padrao", organization_id: ORG }), ErroDeNegocio, "Ação inválida");
  assertThrows(() => lerPedidoDaChavePropria({ acao: "remover", organization_id: "org-1" }), ErroDeNegocio, "organização");
  assertThrows(() => lerPedidoDaChavePropria(null), ErroDeNegocio);
  assertThrows(() => lerPedidoDaChavePropria("texto"), ErroDeNegocio);
});

Deno.test("podeGerirChave — só owner e admin", () => {
  assertEquals(podeGerirChave("owner"), true);
  assertEquals(podeGerirChave("admin"), true);
  for (const papel of ["comercial", "operacional", "financeiro", "", null, undefined]) {
    assertEquals(podeGerirChave(papel), false);
  }
});

Deno.test("modelosDaChavePropria — usa os modelos padrão do fornecedor", () => {
  assertEquals(modelosDaChavePropria("anthropic"), MODELOS_PADRAO.anthropic);
  assertEquals(modelosDaChavePropria("openai").visao, MODELOS_PADRAO.openai.visao);
});

Deno.test("linhaDoEvento — final anterior só na troca, nunca a chave", () => {
  const atual = { provider: "openai" as const, key_hint: "abcd" };
  const linha = linhaDoEvento(ORG, USUARIO, "trocada", atual, { key_hint: "9999" });
  assertEquals(linha, {
    organization_id: ORG,
    actor_id: USUARIO,
    action: "trocada",
    provider: "openai",
    key_hint: "abcd",
    previous_key_hint: "9999",
  });
  assertEquals(linhaDoEvento(ORG, USUARIO, "cadastrada", atual, { key_hint: "9999" }).previous_key_hint, null);
  assertEquals(JSON.stringify(linha).includes(CHAVE), false);
});

Deno.test("avisoAosSuperadmins — diz o que mudou com o final da chave", () => {
  const cadastrada = avisoAosSuperadmins("cadastrada", "Org A", "gemini", "abcd", null);
  assertEquals(cadastrada.title, "Chave de IA própria cadastrada — Org A");
  assertEquals(cadastrada.description.includes("Google Gemini, ••••abcd"), true);

  const trocada = avisoAosSuperadmins("trocada", "Org A", "openai", "abcd", "9999");
  assertEquals(trocada.description.includes("••••9999 saiu de uso"), true);

  const removida = avisoAosSuperadmins("removida", "Org A", "anthropic", "abcd", null);
  assertEquals(removida.description.includes("volta a usar a chave da plataforma"), true);
});

Deno.test("respostaDaChaveSalva — só metadados", () => {
  const meta: MetadadosCredencial = {
    id: "c1",
    organization_id: ORG,
    provider: "gemini",
    model_rapido: "m",
    model_padrao: "m",
    model_visao: null,
    key_hint: "abcd",
    status: "ativa",
    last_validated_at: "2026-11-29T12:00:00Z",
    last_error: null,
  };
  assertEquals(respostaDaChaveSalva(meta), {
    existe: true,
    fornecedor: "gemini",
    final_da_chave: "abcd",
    estado: "ativa",
    validada_em: "2026-11-29T12:00:00Z",
  });
});
