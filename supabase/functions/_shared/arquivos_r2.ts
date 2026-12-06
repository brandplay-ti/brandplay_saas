// Regras puras da Edge Function `arquivos-r2` (BP-54.10, 0056, ADR-0017):
// áreas, limites por área e validação do pedido. Sem rede nem banco, para os
// testes do `_shared` cobrirem. O XML do multipart e as partes são os da `midia-r2`.

import { lerPartesConcluidas, lerPartesParaAssinar, PedidoInvalido, type ParteEnviada } from "./midia_r2.ts";

/** Área do arquivo e tabela dona (a mesma lista do `check` da 0056). */
export const AREAS = [
  "contratos",
  "propostas",
  "patrocinadores",
  "oportunidades",
  "entregas",
  "checklist",
  "brandtrack",
  "marca",
] as const;
export type Area = (typeof AREAS)[number];

const MB = 1_000_000;

/**
 * Tamanho máximo e tipos aceitos por área. Os tamanhos seguem os limites dos
 * buckets do Supabase Storage (0007, 0020), em base decimal como o R2 cobra.
 * `tipos`: prefixos de MIME aceitos; vazio aceita qualquer tipo válido.
 */
export const REGRAS_DA_AREA: Record<Area, { maxBytes: number; tipos: readonly string[] }> = {
  contratos: { maxBytes: 50 * MB, tipos: [] },
  propostas: { maxBytes: 50 * MB, tipos: [] },
  patrocinadores: { maxBytes: 20 * MB, tipos: [] },
  oportunidades: { maxBytes: 20 * MB, tipos: [] },
  entregas: { maxBytes: 20 * MB, tipos: [] },
  checklist: { maxBytes: 20 * MB, tipos: ["image/"] },
  brandtrack: { maxBytes: 500 * MB, tipos: ["image/", "video/"] },
  marca: { maxBytes: 5 * MB, tipos: ["image/"] },
};

const MIME = /^[a-z]+\/[a-z0-9.+-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Caracteres de controle (C0, DEL e C1), recusados no nome do arquivo.
// deno-lint-ignore no-control-regex
const CONTROLE = /[\u0000-\u001f\u007f-\u009f]/;

/** Validade da URL de leitura de um arquivo (segundos). */
export const VALIDADE_LEITURA_ARQUIVO = 60 * 60;

/** Teto de arquivos por `ler_varios` (lista de anexos das entregas). */
export const MAX_LEITURA_EM_LOTE = 100;

export type PedidoArquivo =
  | { acao: "criar"; area: Area; recursoId: string; nome: string; mime: string; tamanho: number }
  | { acao: "assinar_partes"; arquivoId: string; partes: number[] }
  | { acao: "listar_partes"; arquivoId: string }
  | { acao: "concluir"; arquivoId: string; partes: ParteEnviada[] }
  | { acao: "abortar"; arquivoId: string }
  | { acao: "ler"; arquivoId: string; baixar: boolean }
  | { acao: "ler_varios"; arquivoIds: string[] }
  | { acao: "excluir"; arquivoId: string };

/** Mesmo erro da `midia-r2`: a função responde 400 com a mensagem. */
export { PedidoInvalido };
const PedidoDeArquivoInvalido = PedidoInvalido;

function uuid(valor: unknown, campo: string): string {
  if (typeof valor !== "string" || !UUID.test(valor)) throw new PedidoDeArquivoInvalido(`${campo} inválido.`);
  return valor.toLowerCase();
}

export function ehArea(valor: unknown): valor is Area {
  return typeof valor === "string" && (AREAS as readonly string[]).includes(valor);
}

/** Tipo aceito na área. Sem tipo informado, binário genérico (se a área aceitar). */
export function mimeDaArea(area: Area, mime: unknown): string {
  const valor = mime === undefined || mime === null || mime === "" ? "application/octet-stream" : mime;
  if (typeof valor !== "string" || !MIME.test(valor)) throw new PedidoDeArquivoInvalido("Tipo de arquivo inválido.");
  const { tipos } = REGRAS_DA_AREA[area];
  if (tipos.length > 0 && !tipos.some((t) => valor.startsWith(t))) {
    throw new PedidoDeArquivoInvalido(`Tipo de arquivo não aceito aqui (${tipos.map((t) => `${t}*`).join(" ou ")}).`);
  }
  return valor;
}

/** O tamanho real (lido no R2) cabe na área? */
export function cabeNaArea(area: Area, bytes: number): boolean {
  return Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= REGRAS_DA_AREA[area].maxBytes;
}

function nomeDoArquivo(valor: unknown): string {
  if (typeof valor !== "string") throw new PedidoDeArquivoInvalido("Nome do arquivo inválido.");
  const nome = valor.trim();
  if (nome.length < 1 || nome.length > 255 || CONTROLE.test(nome)) {
    throw new PedidoDeArquivoInvalido("Nome do arquivo inválido.");
  }
  return nome;
}

/**
 * Lê e valida o corpo da requisição. Nunca aceita organização, caminho nem
 * tamanho real: as ações seguintes à criação só levam o id do arquivo, e a
 * área e o dono vêm da linha no banco.
 */
export function lerPedidoDeArquivo(corpo: unknown): PedidoArquivo {
  if (!corpo || typeof corpo !== "object") throw new PedidoDeArquivoInvalido("Corpo inválido.");
  const c = corpo as Record<string, unknown>;
  switch (c.acao) {
    case "criar": {
      if (!ehArea(c.area)) throw new PedidoDeArquivoInvalido("Área inválida.");
      const tamanho = c.tamanho;
      if (typeof tamanho !== "number" || !Number.isSafeInteger(tamanho) || tamanho < 0) {
        throw new PedidoDeArquivoInvalido("Tamanho inválido.");
      }
      if (!cabeNaArea(c.area, tamanho)) {
        throw new PedidoDeArquivoInvalido(`Arquivo acima do limite de ${REGRAS_DA_AREA[c.area].maxBytes / MB} MB.`);
      }
      return {
        acao: "criar",
        area: c.area,
        recursoId: uuid(c.recurso_id, "recurso_id"),
        nome: nomeDoArquivo(c.nome),
        mime: mimeDaArea(c.area, c.mime),
        tamanho,
      };
    }
    case "assinar_partes":
      return { acao: "assinar_partes", arquivoId: uuid(c.arquivo_id, "arquivo_id"), partes: lerPartesParaAssinar(c.partes) };
    case "listar_partes":
      return { acao: "listar_partes", arquivoId: uuid(c.arquivo_id, "arquivo_id") };
    case "concluir":
      return { acao: "concluir", arquivoId: uuid(c.arquivo_id, "arquivo_id"), partes: lerPartesConcluidas(c.partes) };
    case "abortar":
      return { acao: "abortar", arquivoId: uuid(c.arquivo_id, "arquivo_id") };
    case "ler":
      if (c.baixar !== undefined && typeof c.baixar !== "boolean") throw new PedidoDeArquivoInvalido("baixar inválido.");
      return { acao: "ler", arquivoId: uuid(c.arquivo_id, "arquivo_id"), baixar: c.baixar === true };
    case "ler_varios": {
      const ids = c.arquivo_ids;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_LEITURA_EM_LOTE) {
        throw new PedidoDeArquivoInvalido(`arquivo_ids deve ter de 1 a ${MAX_LEITURA_EM_LOTE} ids.`);
      }
      return { acao: "ler_varios", arquivoIds: [...new Set(ids.map((id) => uuid(id, "arquivo_ids")))] };
    }
    case "excluir":
      return { acao: "excluir", arquivoId: uuid(c.arquivo_id, "arquivo_id") };
    default:
      throw new PedidoDeArquivoInvalido("Ação inválida.");
  }
}

/**
 * Id do arquivo quando a coluna de caminho aponta para o R2 (`r2:<uuid>`,
 * 0059); `null` para o caminho antigo do Supabase Storage.
 */
export function idDeArquivoR2(caminho: unknown): string | null {
  if (typeof caminho !== "string" || !caminho.startsWith("r2:")) return null;
  const id = caminho.slice(3);
  return UUID.test(id) ? id.toLowerCase() : null;
}
