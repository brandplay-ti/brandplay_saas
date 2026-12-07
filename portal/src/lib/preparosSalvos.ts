// Vídeos esperando ou em preparo nesta máquina (BP-7.08), guardados no
// navegador para retomar depois de recarregar (RNF1). Como nos envios
// (`enviosSalvos.ts`), o arquivo não fica: a pessoa escolhe de novo e o
// preparo recomeça. O que já subiu continua no servidor.

export type StatusDoPreparo = "na_fila" | "preparando" | "interrompido" | "erro";

export type PreparoSalvo = {
  id: string;
  organizationId: string;
  propertyId: string;
  mediaId: string;
  nome: string;
  /** Impressão do original (`impressaoDoArquivo`), para reconhecer o mesmo arquivo. */
  impressao: string;
  status: StatusDoPreparo;
  /** 0 a 1. */
  progresso: number;
  erro: string | null;
};

export const chaveDosPreparos = (userId: string) => `brandplay:preparos-video:${userId}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS: readonly StatusDoPreparo[] = ["na_fila", "preparando", "interrompido", "erro"];

function lerUm(v: unknown): PreparoSalvo | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  const texto = (x: unknown) => (typeof x === "string" && x.length > 0 ? x : null);
  const [id, organizationId, propertyId, mediaId, nome, impressao] = [p.id, p.organizationId, p.propertyId, p.mediaId, p.nome, p.impressao].map(texto);
  const status = texto(p.status) as StatusDoPreparo | null;
  if (!id || !nome || !impressao || !status || !STATUS.includes(status)) return null;
  if (![organizationId, propertyId, mediaId].every((x) => x && UUID.test(x))) return null;
  return {
    id,
    organizationId: organizationId!,
    propertyId: propertyId!,
    mediaId: mediaId!,
    nome,
    impressao,
    // Recarregou: o arquivo ficou para trás. O erro continua erro, para a pessoa ver o motivo.
    status: status === "erro" ? "erro" : "interrompido",
    progresso: 0,
    erro: status === "erro" ? texto(p.erro) : null,
  };
}

export function lerPreparosSalvos(bruto: string | null): PreparoSalvo[] {
  if (!bruto) return [];
  try {
    const lista = JSON.parse(bruto);
    return Array.isArray(lista) ? lista.map(lerUm).filter((p): p is PreparoSalvo => p !== null) : [];
  } catch {
    return [];
  }
}

export function serializarPreparos(preparos: PreparoSalvo[]): string {
  return JSON.stringify(preparos);
}
