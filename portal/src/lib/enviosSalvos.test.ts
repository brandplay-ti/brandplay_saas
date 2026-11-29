import { describe, expect, it } from "vitest";
import { chaveDosEnvios, lerEnviosSalvos, serializarEnvios, type EnvioSalvo } from "./enviosSalvos";

const UUID_ORG = "11111111-1111-4111-8111-111111111111";
const UUID_EDICAO = "22222222-2222-4222-8222-222222222222";
const UUID_MIDIA = "33333333-3333-4333-8333-333333333333";
const UUID_OBJETO = "44444444-4444-4444-8444-444444444444";

const envio = (mudanca: Partial<EnvioSalvo> = {}): EnvioSalvo => ({
  id: "e1",
  organizationId: UUID_ORG,
  propertyId: UUID_EDICAO,
  mediaId: UUID_MIDIA,
  objetoId: UUID_OBJETO,
  parteBytes: 64 * 1024 * 1024,
  variante: "original",
  mime: "video/mp4",
  nome: "gol.mp4",
  tamanho: 1_000,
  impressao: "gol.mp4::1000::1",
  status: "enviando",
  enviados: 400,
  erro: null,
  ...mudanca,
});

describe("enviosSalvos", () => {
  it("a chave é por usuário", () => {
    expect(chaveDosEnvios("u1")).toBe("brandplay:envios-midia:u1");
  });

  it("ida e volta: volta como interrompido, sem erro, com o progresso", () => {
    const lidos = lerEnviosSalvos(serializarEnvios([envio({ erro: "falhou" })]));
    expect(lidos).toHaveLength(1);
    expect(lidos[0]).toMatchObject({ id: "e1", status: "interrompido", erro: null, enviados: 400, objetoId: UUID_OBJETO });
  });

  it("não guarda o que já foi concluído", () => {
    expect(lerEnviosSalvos(serializarEnvios([envio({ status: "concluido" })]))).toEqual([]);
  });

  it("aceita envio que ainda não começou no servidor", () => {
    const [lido] = lerEnviosSalvos(serializarEnvios([envio({ objetoId: null, parteBytes: null, status: "na_fila" })]));
    expect(lido).toMatchObject({ objetoId: null, parteBytes: null, status: "interrompido" });
  });

  it("descarta conteúdo corrompido ou adulterado sem quebrar", () => {
    expect(lerEnviosSalvos(null)).toEqual([]);
    expect(lerEnviosSalvos("não é json")).toEqual([]);
    expect(lerEnviosSalvos('{"a":1}')).toEqual([]);
    const ruins = [
      { ...envio(), mediaId: "nao-e-uuid" },
      { ...envio(), organizationId: "x'); drop table" },
      { ...envio(), tamanho: -1 },
      { ...envio(), parteBytes: 0 },
      { ...envio(), status: "inventado" },
      { ...envio(), nome: 42 },
    ];
    expect(lerEnviosSalvos(JSON.stringify([...ruins, envio({ id: "bom" })])).map((e) => e.id)).toEqual(["bom"]);
  });

  it("progresso salvo nunca passa do tamanho do arquivo", () => {
    const [lido] = lerEnviosSalvos(JSON.stringify([{ ...envio(), enviados: 9_999 }]));
    expect(lido.enviados).toBe(1_000);
  });
});
