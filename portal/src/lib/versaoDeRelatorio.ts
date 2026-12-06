// Versão de relatório da foto, gerada no navegador antes do envio (BP-7.09,
// RF7, D5, D10). O original vai como veio, para rede social e integração; a
// versão de relatório é leve, para a página do relatório carregar rápido. Ao
// redesenhar no canvas, saem também os metadados da câmera (EXIF, inclusive
// GPS): a versão que vai para o relatório público não carrega a localização.

/** Lado maior da versão de relatório, em pixels (BP-7, seção 6.4). */
export const LADO_MAIOR = 1600;
const QUALIDADE = 0.82;

/** Dimensões da versão de relatório: reduz até 1600 px no lado maior, nunca amplia. */
export function dimensoesDoRelatorio(largura: number, altura: number, ladoMaior = LADO_MAIOR): { largura: number; altura: number } {
  if (largura <= 0 || altura <= 0) throw new Error("Imagem sem dimensões.");
  const escala = Math.min(1, ladoMaior / Math.max(largura, altura));
  return { largura: Math.max(1, Math.round(largura * escala)), altura: Math.max(1, Math.round(altura * escala)) };
}

/** Nome do arquivo da versão de relatório: o do original com a extensão do formato gerado. */
export function nomeDaVersaoDeRelatorio(nomeOriginal: string, mime: string): string {
  const extensao = mime === "image/webp" ? "webp" : "jpg";
  const base = nomeOriginal.replace(/\.[^./\\]+$/, "") || "foto";
  return `${base}.${extensao}`;
}

type Tela = {
  desenhar: (imagem: ImageBitmap, largura: number, altura: number) => void;
  exportar: (mime: string, qualidade: number) => Promise<Blob | null>;
};

function criarTela(largura: number, altura: number): Tela {
  if (typeof OffscreenCanvas !== "undefined") {
    const tela = new OffscreenCanvas(largura, altura);
    const ctx = tela.getContext("2d");
    if (!ctx) throw new Error("Canvas indisponível.");
    return {
      desenhar: (imagem, l, a) => ctx.drawImage(imagem, 0, 0, l, a),
      exportar: (mime, qualidade) => tela.convertToBlob({ type: mime, quality: qualidade }).catch(() => null),
    };
  }
  const tela = document.createElement("canvas");
  tela.width = largura;
  tela.height = altura;
  const ctx = tela.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponível.");
  return {
    desenhar: (imagem, l, a) => ctx.drawImage(imagem, 0, 0, l, a),
    exportar: (mime, qualidade) => new Promise((ok) => tela.toBlob(ok, mime, qualidade)),
  };
}

/**
 * Gera a versão de relatório da foto. `null` quando o navegador não abre o
 * formato (HEIC no Chrome, RAW como CR3, NEF e DNG, TIFF): a foto sobe só
 * com o original, e a versão de relatório fica para o processamento no
 * servidor (BP-7.10).
 */
export function gerarVersaoDeRelatorio(foto: Blob, nome: string): Promise<File | null> {
  return gerarVersaoReduzida(foto, nome, LADO_MAIOR);
}

/**
 * Versão reduzida da foto, até `ladoMaior` px no lado maior, em WebP (ou
 * JPEG), sem os metadados da câmera. Também gera as versões `miniatura` e
 * `exibicao` dos arquivos públicos no R2 (BP-54.13, ADR-0018). `null` quando
 * o navegador não abre o formato.
 */
export async function gerarVersaoReduzida(foto: Blob, nome: string, ladoMaior: number): Promise<File | null> {
  let imagem: ImageBitmap;
  try {
    // A orientação vem do EXIF: foto de celular de pé continua de pé.
    imagem = await createImageBitmap(foto, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    const { largura, altura } = dimensoesDoRelatorio(imagem.width, imagem.height, ladoMaior);
    const tela = criarTela(largura, altura);
    tela.desenhar(imagem, largura, altura);
    // WebP primeiro; navegador que não exporta WebP devolve PNG: aí vai JPEG.
    let blob = await tela.exportar("image/webp", QUALIDADE);
    if (!blob || blob.type !== "image/webp") blob = await tela.exportar("image/jpeg", QUALIDADE);
    if (!blob || (blob.type !== "image/webp" && blob.type !== "image/jpeg")) return null;
    return new File([blob], nomeDaVersaoDeRelatorio(nome, blob.type), { type: blob.type, lastModified: Date.now() });
  } catch {
    return null;
  } finally {
    imagem.close();
  }
}
