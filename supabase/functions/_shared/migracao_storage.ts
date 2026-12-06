// Regras da migração dos arquivos do Supabase Storage para o R2 (BP-54.15,
// 0064). Sem rede nem banco: a Edge Function `migrar-storage-r2` lê o
// Storage, grava no R2 e usa estas funções para decidir e conferir.
//
// Conferência: cada pedaço enviado ao R2 tem o MD5 calculado aqui, sobre os
// bytes lidos do Storage, e comparado com o ETag que o R2 devolve (o ETag de
// um PUT simples e de cada parte do multipart é o MD5 do que ele recebeu). No
// fim, o tamanho do objeto no R2 (HEAD) tem de ser o do Storage.

/** Arquivo até este tamanho vai num PUT só; acima, multipart com partes deste tamanho. */
export const PARTE_BYTES = 8 * 1024 * 1024;

/** Depois disso o item para e fica com o último erro para o operador. */
export const MAX_TENTATIVAS = 5;

/**
 * Tempo de trabalho por chamada. O Kong corta a resposta das Edge Functions
 * em 150 s (`read_timeout` de `functions-v1`); a margem cobre a parte que
 * estiver no meio quando o prazo vence.
 */
export const ORCAMENTO_MS = 100 * 1000;

/** Lado maior das versões da foto, como no navegador (ADR-0018, item 3). */
export const LADO_DA_VERSAO = { miniatura: 720, exibicao: 1920 } as const;
export type VersaoDaFoto = keyof typeof LADO_DA_VERSAO;

const AREAS_COM_VERSOES = ["projetos", "ativos"];
const FOTOS_COM_VERSAO = ["image/jpeg", "image/png", "image/webp"];

export type Parte = { numero: number; inicio: number; fim: number };

/** Partes do multipart: `fim` inclusivo, no formato do cabeçalho Range. */
export function planoDePartes(tamanho: number, parte = PARTE_BYTES): Parte[] {
  if (!Number.isSafeInteger(tamanho) || tamanho < 0) throw new Error("Tamanho inválido");
  const partes: Parte[] = [];
  for (let inicio = 0, numero = 1; inicio < tamanho; inicio += parte, numero++) {
    partes.push({ numero, inicio, fim: Math.min(inicio + parte, tamanho) - 1 });
  }
  return partes;
}

/** O arquivo vai em multipart? */
export function usaMultipart(tamanho: number): boolean {
  return tamanho > PARTE_BYTES;
}

/** Nome do arquivo a partir do caminho: o último segmento, dentro da regra de `stored_files`. */
export function nomeDoArquivo(caminho: string): string {
  const ultimo = caminho.split("/").filter(Boolean).pop() ?? "";
  // deno-lint-ignore no-control-regex
  const limpo = ultimo.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!limpo) return "arquivo";
  return [...limpo].slice(0, 255).join("");
}

/** Nome da versão: `<versao>-<nome do original>` com a extensão do formato gerado. */
export function nomeDaVersao(versao: VersaoDaFoto, caminho: string, mime: string): string {
  const extensao = mime === "image/webp" ? "webp" : mime === "image/png" ? "png" : "jpg";
  const base = nomeDoArquivo(caminho).replace(/\.[^.]{1,10}$/, "") || "foto";
  return `${versao}-${[...base].slice(0, 230).join("")}.${extensao}`;
}

/** Tipo do arquivo na regra de `stored_files`; fora dela, binário genérico. */
export function mimeValido(mime: unknown): string {
  const m = typeof mime === "string" ? mime.trim().toLowerCase().split(";")[0].trim() : "";
  return /^[a-z]+\/[a-z0-9.+-]{1,100}$/.test(m) ? m : "application/octet-stream";
}

/** A página pública só mostra foto de projeto e de ativo pelas versões (0062). */
export function precisaDeVersoes(area: string | null, mime: string): boolean {
  return area !== null && AREAS_COM_VERSOES.includes(area) && FOTOS_COM_VERSAO.includes(mime);
}

/** ETag do R2 confere com o MD5 calculado? Aceita com e sem aspas, maiúsculas ou não. */
export function etagConfere(etag: string | null, md5: string): boolean {
  if (!etag) return false;
  return etag.replace(/^W\//, "").replace(/"/g, "").trim().toLowerCase() === md5.toLowerCase();
}

/** Erro para gravar no item: curto e sem quebra de linha. */
export function erroCurto(erro: unknown): string {
  const texto = erro instanceof Error ? erro.message : String(erro);
  return texto.replace(/\s+/g, " ").trim().slice(0, 500) || "Erro desconhecido";
}

/** Situação do item depois de uma falha. */
export function situacaoAposFalha(tentativas: number, temArquivo: boolean): "erro" | "copiando" | "pendente" {
  if (tentativas >= MAX_TENTATIVAS) return "erro";
  return temArquivo ? "copiando" : "pendente";
}

export type ParteCopiada = { numero: number; etag: string; bytes: number };

/** Partes gravadas no item, validadas; o que não for parte válida é ignorado. */
export function lerPartesDoItem(valor: unknown): ParteCopiada[] {
  if (!Array.isArray(valor)) return [];
  const partes: ParteCopiada[] = [];
  for (const p of valor) {
    if (
      p && typeof p === "object" &&
      Number.isSafeInteger((p as ParteCopiada).numero) && (p as ParteCopiada).numero > 0 &&
      typeof (p as ParteCopiada).etag === "string" && (p as ParteCopiada).etag.length > 0 &&
      Number.isSafeInteger((p as ParteCopiada).bytes) && (p as ParteCopiada).bytes >= 0
    ) {
      partes.push({ numero: (p as ParteCopiada).numero, etag: (p as ParteCopiada).etag, bytes: (p as ParteCopiada).bytes });
    }
  }
  return partes.sort((a, b) => a.numero - b.numero);
}

/** Caminho do objeto no Storage, codificado segmento a segmento. */
export function caminhoNoStorage(bucket: string, caminho: string): string {
  return `${encodeURIComponent(bucket)}/${caminho.split("/").map(encodeURIComponent).join("/")}`;
}

/** URL da versão reduzida pelo imgproxy do Storage (`/render/image`). */
export function urlDaVersao(base: string, bucket: string, caminho: string, versao: VersaoDaFoto): string {
  const lado = LADO_DA_VERSAO[versao];
  const q = new URLSearchParams({ width: String(lado), height: String(lado), resize: "contain", quality: "80" });
  return `${base.replace(/\/+$/, "")}/storage/v1/render/image/authenticated/${caminhoNoStorage(bucket, caminho)}?${q}`;
}

// ─── MD5 (RFC 1321) ───────────────────────────────────────────────────────
// O WebCrypto não tem MD5, e é o MD5 que o R2 devolve no ETag. Implementação
// direta, sem dependência.

const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

/** MD5 dos bytes, em hexadecimal minúsculo. */
export function md5(bytes: Uint8Array): string {
  const tamanho = bytes.length;
  const blocos = ((tamanho + 8) >>> 6) + 1;
  const total = blocos * 64;
  const dados = new Uint8Array(total);
  dados.set(bytes);
  dados[tamanho] = 0x80;
  const bits = tamanho * 8;
  const visao = new DataView(dados.buffer);
  visao.setUint32(total - 8, bits >>> 0, true);
  visao.setUint32(total - 4, Math.floor(bits / 2 ** 32) >>> 0, true);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const m = new Uint32Array(16);
  for (let bloco = 0; bloco < total; bloco += 64) {
    for (let i = 0; i < 16; i++) m[i] = visao.getUint32(bloco + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const soma = (a + f + K[i] + m[g]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((soma << S[i]) | (soma >>> (32 - S[i])))) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  const saida = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((v, i) => saida.setUint32(i * 4, v, true));
  return [...new Uint8Array(saida.buffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
