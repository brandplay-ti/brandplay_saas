// Regras da limpeza dos objetos órfãos no R2 (BP-7.20, 0053). Sem rede nem
// banco: a Edge Function `limpar-r2-orfaos` busca a fila, chama o R2 e usa
// estas funções para decidir o que fazer com cada item.

import { AREAS } from "./arquivos_r2.ts";

/** Itens por chamada. O job roda uma vez por dia; o que sobrar fica para o dia seguinte. */
export const LOTE = 200;
/** Depois disso o item para de ser tentado e fica com o último erro para o operador. */
export const MAX_TENTATIVAS = 5;

export type ItemDaFila = {
  id: string;
  object_key: string;
  upload_id: string | null;
  attempts: number;
};

/**
 * Compara o token recebido com o do banco sem atalho no primeiro byte
 * diferente. Token vazio nunca confere.
 */
export function tokenConfere(recebido: string | null, esperado: string | null): boolean {
  if (!recebido || !esperado) return false;
  const a = new TextEncoder().encode(recebido);
  const b = new TextEncoder().encode(esperado);
  let diferenca = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diferenca |= (a[i] ?? 0) ^ b[i];
  return diferenca === 0;
}

/** `Authorization: Bearer <token>` → token, ou null. */
export function lerBearer(cabecalho: string | null): string | null {
  const m = cabecalho?.match(/^Bearer\s+(\S+)$/);
  return m ? m[1] : null;
}

/**
 * Chave de objeto que esta limpeza pode apagar, identificadores em
 * minúsculas:
 *   - mídia da edição, gatilho da 0049: `<org>/<projeto>/<edicao>/<midia>/<variante>`;
 *   - demais arquivos, gatilho da 0056: `<org>/<area>/<dono>/<arquivo>`, e
 *     `<org>/marca/<arquivo>` na marca.
 * Qualquer outra coisa na fila é recusada, para um erro de gravação não virar
 * remoção em massa.
 */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const CHAVE_DA_MIDIA = new RegExp(`^${UUID}/${UUID}/${UUID}/${UUID}/[a-z0-9][a-z0-9-]{0,62}$`);
const AREAS_COM_DONO = AREAS.filter((a) => a !== "marca").join("|");
const CHAVE_DE_ARQUIVO = new RegExp(`^${UUID}/((${AREAS_COM_DONO})/${UUID}|marca)/${UUID}$`);

export function chaveValida(chave: string): boolean {
  return CHAVE_DA_MIDIA.test(chave) || CHAVE_DE_ARQUIVO.test(chave);
}

/**
 * DELETE no R2: 204 (apagou) e 404 (já não existia) contam como feito.
 * O `AbortMultipartUpload` de um envio que o R2 já descartou também volta 404.
 */
export function remocaoConcluida(status: number): boolean {
  return status === 204 || status === 200 || status === 404;
}

export type Decisao =
  | { acao: "cancelar"; motivo: string }
  | { acao: "recusar"; motivo: string }
  | { acao: "apagar" };

/**
 * O que fazer com um item vencido:
 *   - a chave voltou a existir no banco (restore) → cancelar;
 *   - chave fora do formato → recusar (fica com erro, sem chamar o R2);
 *   - senão → apagar no R2.
 */
export function decidir(item: ItemDaFila, chaveAindaNoBanco: boolean): Decisao {
  if (chaveAindaNoBanco) return { acao: "cancelar", motivo: "a chave voltou a existir no banco" };
  if (!chaveValida(item.object_key)) return { acao: "recusar", motivo: "chave fora do formato da 0049 e da 0056" };
  return { acao: "apagar" };
}

/** Mensagem curta para `last_error`, sem URL assinada nem corpo da resposta. */
export function erroDaRemocao(etapa: "abortar" | "apagar", status: number): string {
  return `${etapa}: R2 respondeu ${status}`;
}
