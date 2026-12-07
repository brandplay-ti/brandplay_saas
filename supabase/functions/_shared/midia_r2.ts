// Regras puras da Edge Function `midia-r2` (BP-7.05): validação do pedido,
// variantes aceitas e o XML do upload multipart do S3/R2. Sem rede nem banco,
// para os testes do `_shared` cobrirem.

/**
 * Variantes que o navegador pode enviar hoje (D10, seção 6.4 da BP-7). `sinais`
 * é o JSON da BP-7.08 (trocas de cena e energia do áudio), no mesmo formato que
 * o processamento em GPU (BP-7.10) vai gravar.
 */
export const VARIANTES = ["original", "analise", "miniatura", "relatorio", "sinais"] as const;
export type Variante = (typeof VARIANTES)[number];

/**
 * Tipos aceitos por variante. O original é o arquivo do cliente: vale o
 * `mime_type` gravado na mídia, ou binário genérico. As outras são geradas no
 * navegador e têm formato conhecido.
 */
const MIMES_DA_VARIANTE: Record<Exclude<Variante, "original">, readonly string[]> = {
  analise: ["video/mp4", "video/webm"],
  miniatura: ["image/jpeg", "image/webp"],
  relatorio: ["image/webp", "image/jpeg"],
  sinais: ["application/json"],
};

const MB = 1024 * 1024;

/**
 * Teto do tamanho real (HEAD no R2) de cada versão gerada no navegador (RNF5).
 * O navegador pode ser adulterado: o servidor confere ao concluir e recusa o
 * que passa do teto. A versão de análise é 480p em taxa baixa (~1 Mbps, menos
 * de 1 GB em 2 h); o teto deixa folga. O original não tem teto aqui: o limite
 * dele é o do plano (0065).
 */
const TETO_DA_VARIANTE: Record<Exclude<Variante, "original">, number> = {
  analise: 4 * 1024 * MB,
  miniatura: 2 * MB,
  relatorio: 20 * MB,
  sinais: 5 * MB,
};

/** Teto em bytes da variante, ou `null` quando não há (o original). */
export function tetoDaVariante(v: Variante): number | null {
  return v === "original" ? null : TETO_DA_VARIANTE[v];
}

/**
 * Status da mídia depois que uma variante termina de subir (BP-7.09, 7.08). O
 * original sobe: `enviado`. Foto com original e versão de relatório no R2:
 * `pronto`, porque a foto não tem outro processamento. Vídeo com original,
 * versão de análise e sinais: `pronto` para a análise (BP-7.12); sem elas
 * (processamento no servidor, BP-7.10), segue `enviado`. `null`: não muda
 * nada (status que já passou deste ponto, ou variante que não conclui sozinha).
 */
export function statusDaMidiaAposEnvio(
  midia: { kind: string; status: string },
  variantesEnviadas: ReadonlySet<string>,
): "enviado" | "pronto" | null {
  if (!variantesEnviadas.has("original")) return null;
  // Arquivo do acervo (BP-7.21): não tem versão gerada; o original basta.
  const completa = midia.kind === "arquivo"
    ? true
    : midia.kind === "foto"
    ? variantesEnviadas.has("relatorio")
    : midia.kind === "video" && variantesEnviadas.has("analise") && variantesEnviadas.has("sinais");
  if (completa) {
    return ["aguardando_envio", "enviando", "enviado", "erro"].includes(midia.status) ? "pronto" : null;
  }
  return ["aguardando_envio", "enviando", "erro"].includes(midia.status) ? "enviado" : null;
}

const MIME = /^[a-z]+\/[a-z0-9.+-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validade das URLs (segundos). Curtas para envio; a de leitura cobre um vídeo inteiro tocando. */
export const VALIDADE_ENVIO = 15 * 60;
export const VALIDADE_LEITURA = 60 * 60;
export const VALIDADE_SERVIDOR = 5 * 60;

/** Limites do multipart do S3/R2. */
export const MAX_PARTES = 10_000;
/** Partes assinadas por chamada: o navegador pede em lotes. */
export const PARTES_POR_PEDIDO = 100;

export type PedidoMidia =
  | { acao: "iniciar"; mediaId: string; variante: Variante; mime: string | null }
  | { acao: "assinar_partes"; objetoId: string; partes: number[] }
  | { acao: "listar_partes"; objetoId: string }
  | { acao: "concluir"; objetoId: string; partes: ParteEnviada[] }
  | { acao: "abortar"; objetoId: string }
  | { acao: "ler"; mediaId: string; variante: Variante; baixar: boolean };

export type ParteEnviada = { numero: number; etag: string };

export class PedidoInvalido extends Error {}

const ehNumeroDeParte = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_PARTES;

function uuid(valor: unknown, campo: string): string {
  if (typeof valor !== "string" || !UUID.test(valor)) throw new PedidoInvalido(`${campo} inválido.`);
  return valor.toLowerCase();
}

function variante(valor: unknown): Variante {
  if (typeof valor !== "string" || !(VARIANTES as readonly string[]).includes(valor)) {
    throw new PedidoInvalido("Variante inválida.");
  }
  return valor as Variante;
}

/** ETag como o S3 devolve: entre aspas, hexadecimal (com sufixo `-N` no multipart). */
export function normalizarEtag(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim().replace(/^"|"$/g, "");
  if (!/^[0-9a-fA-F]{1,64}(-\d{1,5})?$/.test(limpo)) return null;
  return `"${limpo.toLowerCase()}"`;
}

/** Números de parte para assinar: 1 a 100 por pedido, sem repetição, em ordem. */
export function lerPartesParaAssinar(partes: unknown): number[] {
  if (!Array.isArray(partes) || partes.length === 0 || partes.length > PARTES_POR_PEDIDO) {
    throw new PedidoInvalido(`Peça de 1 a ${PARTES_POR_PEDIDO} partes por vez.`);
  }
  if (!partes.every(ehNumeroDeParte)) throw new PedidoInvalido(`Número de parte fora de 1 a ${MAX_PARTES}.`);
  return [...new Set(partes)].sort((a, b) => a - b);
}

/** Partes enviadas para concluir o multipart: número e ETag válidos, sem repetição, em ordem. */
export function lerPartesConcluidas(partes: unknown): ParteEnviada[] {
  if (!Array.isArray(partes) || partes.length === 0 || partes.length > MAX_PARTES) {
    throw new PedidoInvalido("Lista de partes inválida.");
  }
  const lidas: ParteEnviada[] = [];
  for (const p of partes) {
    const numero = (p as Record<string, unknown> | null)?.numero;
    const etag = normalizarEtag((p as Record<string, unknown> | null)?.etag);
    if (!ehNumeroDeParte(numero) || !etag) throw new PedidoInvalido("Parte com número ou ETag inválido.");
    lidas.push({ numero, etag });
  }
  lidas.sort((a, b) => a.numero - b.numero);
  for (let i = 1; i < lidas.length; i++) {
    if (lidas[i].numero === lidas[i - 1].numero) throw new PedidoInvalido("Parte repetida.");
  }
  return lidas;
}

/** Lê e valida o corpo da requisição. Nunca aceita organização, caminho nem tamanho. */
export function lerPedido(corpo: unknown): PedidoMidia {
  if (!corpo || typeof corpo !== "object") throw new PedidoInvalido("Corpo inválido.");
  const c = corpo as Record<string, unknown>;
  switch (c.acao) {
    case "iniciar": {
      const mime = c.mime === undefined || c.mime === null ? null : c.mime;
      if (mime !== null && (typeof mime !== "string" || !MIME.test(mime))) throw new PedidoInvalido("Tipo de arquivo inválido.");
      return { acao: "iniciar", mediaId: uuid(c.media_id, "media_id"), variante: variante(c.variante), mime };
    }
    case "assinar_partes":
      return { acao: "assinar_partes", objetoId: uuid(c.objeto_id, "objeto_id"), partes: lerPartesParaAssinar(c.partes) };
    case "listar_partes":
      return { acao: "listar_partes", objetoId: uuid(c.objeto_id, "objeto_id") };
    case "concluir":
      return { acao: "concluir", objetoId: uuid(c.objeto_id, "objeto_id"), partes: lerPartesConcluidas(c.partes) };
    case "abortar":
      return { acao: "abortar", objetoId: uuid(c.objeto_id, "objeto_id") };
    case "ler":
      if (c.baixar !== undefined && typeof c.baixar !== "boolean") throw new PedidoInvalido("baixar inválido.");
      return { acao: "ler", mediaId: uuid(c.media_id, "media_id"), variante: variante(c.variante), baixar: c.baixar === true };
    default:
      throw new PedidoInvalido("Ação inválida.");
  }
}

/**
 * Tipo do objeto que vai para o R2. Original: o da mídia (gravado pelo
 * cliente ao criar a linha) ou binário genérico. Demais variantes: só os da
 * lista, e o pedido precisa dizer qual.
 */
export function mimeDoObjeto(v: Variante, mimeDaMidia: string | null, mimePedido: string | null): string {
  if (v === "original") return mimeDaMidia && MIME.test(mimeDaMidia) ? mimeDaMidia : "application/octet-stream";
  const aceitos = MIMES_DA_VARIANTE[v];
  if (!mimePedido || !aceitos.includes(mimePedido)) {
    throw new PedidoInvalido(`Tipo da variante ${v} deve ser ${aceitos.join(" ou ")}.`);
  }
  return mimePedido;
}

const escaparXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Corpo do CompleteMultipartUpload, com as partes em ordem. */
export function xmlDeConclusao(partes: ParteEnviada[]): string {
  const itens = partes
    .map((p) => `<Part><PartNumber>${p.numero}</PartNumber><ETag>${escaparXml(p.etag)}</ETag></Part>`)
    .join("");
  return `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${itens}</CompleteMultipartUpload>`;
}

function tag(xml: string, nome: string): string | null {
  const m = xml.match(new RegExp(`<${nome}>([\\s\\S]*?)</${nome}>`));
  return m ? m[1] : null;
}

const desescaparXml = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#34;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** UploadId da resposta do CreateMultipartUpload. */
export function lerUploadId(xml: string): string | null {
  const id = tag(xml, "UploadId");
  return id ? desescaparXml(id.trim()) : null;
}

/**
 * O S3 pode responder 200 ao CompleteMultipartUpload com um `<Error>` no
 * corpo. Devolve o código do erro, ou `null` se não houver.
 */
export function erroNoXml(xml: string): string | null {
  if (!/<Error>/.test(xml)) return null;
  return tag(xml, "Code") ?? "Erro";
}

export type PaginaDePartes = {
  partes: Array<{ numero: number; etag: string; tamanho: number }>;
  proximoMarcador: number | null;
};

/** Uma página do ListParts. */
export function lerPartes(xml: string): PaginaDePartes {
  const partes: PaginaDePartes["partes"] = [];
  for (const m of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
    const numero = Number(tag(m[1], "PartNumber"));
    const etag = normalizarEtag(desescaparXml(tag(m[1], "ETag") ?? ""));
    const tamanho = Number(tag(m[1], "Size"));
    if (ehNumeroDeParte(numero) && etag && Number.isFinite(tamanho)) partes.push({ numero, etag, tamanho });
  }
  const truncado = tag(xml, "IsTruncated")?.trim() === "true";
  const marcador = Number(tag(xml, "NextPartNumberMarker"));
  return { partes, proximoMarcador: truncado && Number.isInteger(marcador) && marcador > 0 ? marcador : null };
}
