import { describe, expect, it } from "vitest";
import { lerPreparosSalvos, serializarPreparos, type PreparoSalvo } from "./preparosSalvos";

const UUID = "11111111-1111-4111-8111-111111111111";
const base: PreparoSalvo = {
  id: "p1",
  organizationId: UUID,
  propertyId: UUID,
  mediaId: UUID,
  nome: "IMG_1.MOV",
  impressao: "IMG_1.MOV|10|1",
  status: "preparando",
  progresso: 0.4,
  erro: null,
};

describe("preparos salvos no navegador", () => {
  it("volta como interrompido, com o progresso zerado (o preparo recomeça)", () => {
    expect(lerPreparosSalvos(serializarPreparos([base]))).toEqual([{ ...base, status: "interrompido", progresso: 0 }]);
  });

  it("erro continua erro, com a mensagem", () => {
    const [p] = lerPreparosSalvos(serializarPreparos([{ ...base, status: "erro", erro: "codec" }]));
    expect(p).toMatchObject({ status: "erro", erro: "codec" });
  });

  it("descarta corrompido, id que não é UUID e status desconhecido", () => {
    expect(lerPreparosSalvos("{lixo")).toEqual([]);
    expect(lerPreparosSalvos(null)).toEqual([]);
    expect(lerPreparosSalvos(JSON.stringify([{ ...base, mediaId: "x" }]))).toEqual([]);
    expect(lerPreparosSalvos(JSON.stringify([{ ...base, status: "outro" }]))).toEqual([]);
    expect(lerPreparosSalvos(JSON.stringify({}))).toEqual([]);
  });
});
