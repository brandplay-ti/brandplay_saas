// Fotos do relatório em landing page vindas das duas origens (BP-7.16):
// a galeria do projeto (Supabase Storage, URL pública pelo imgproxy) e a mídia
// da edição no R2 (URL pré-assinada de leitura, validade curta). Sem rede nem
// banco, para o `deno test` do CI: a assinatura é só WebCrypto.

import { urlAssinada, type ConfigS3 } from "./s3.ts";
import { VALIDADE_LEITURA } from "./midia_r2.ts";

/** Como a `report_landing_fotos_r2` (0052) devolve cada foto do R2. */
export interface FotoDoR2 {
  id: string;
  chave: string;
  legenda: string | null;
  momento_id: string | null;
  etiquetas: string[];
  capa: boolean;
  do_patrocinador: boolean;
}

/** Foto como a página recebe, de qualquer origem. */
export interface FotoDaPagina {
  id: string;
  legenda: string | null;
  momento_id: string | null;
  etiquetas: string[];
  capa: boolean;
  do_patrocinador: boolean;
  url: string;
  miniatura: string;
}

/** Só a versão `relatorio`, no caminho montado pelo banco (0049). */
const CHAVE_DA_VERSAO_RELATORIO = /^([0-9a-f-]{36}\/){4}relatorio$/;

const texto = (v: unknown) => (typeof v === "string" ? v : null);

/**
 * Lê a saída da `report_landing_fotos_r2`. Item fora do formato, ou com chave
 * que não é a versão de relatório, é descartado: a página nunca assina o
 * original nem outro caminho.
 */
export function lerFotosDoR2(bruto: unknown): FotoDoR2[] {
  if (!Array.isArray(bruto)) return [];
  const saida: FotoDoR2[] = [];
  for (const item of bruto) {
    const f = (item ?? {}) as Record<string, unknown>;
    const id = texto(f.id);
    const chave = texto(f.chave);
    if (!id || !chave || !CHAVE_DA_VERSAO_RELATORIO.test(chave)) continue;
    saida.push({
      id,
      chave,
      legenda: texto(f.legenda),
      momento_id: texto(f.momento_id),
      etiquetas: Array.isArray(f.etiquetas) ? f.etiquetas.filter((e): e is string => typeof e === "string") : [],
      capa: false,
      do_patrocinador: f.do_patrocinador === true,
    });
  }
  return saida;
}

/**
 * URL de leitura de cada foto do R2, com a validade de leitura da mídia
 * (`VALIDADE_LEITURA`). A versão de relatório já é leve (BP-7.09): a miniatura
 * é a mesma URL.
 */
export async function assinarFotosDoR2(cfg: ConfigS3, fotos: FotoDoR2[], agora?: Date): Promise<FotoDaPagina[]> {
  return await Promise.all(
    fotos.map(async ({ chave, ...f }) => {
      const url = await urlAssinada(cfg, {
        metodo: "GET",
        chave,
        expiraEmSegundos: VALIDADE_LEITURA,
        publica: true,
        agora,
      });
      return { ...f, url, miniatura: url };
    }),
  );
}

/**
 * Galeria e R2 numa lista só: as do patrocinador do relatório na frente,
 * cada origem na ordem em que veio (a da galeria antes da do R2).
 */
export function juntarFotos(galeria: FotoDaPagina[], r2: FotoDaPagina[]): FotoDaPagina[] {
  return [...galeria, ...r2]
    .map((foto, i) => ({ foto, i }))
    .sort((a, b) => Number(b.foto.do_patrocinador) - Number(a.foto.do_patrocinador) || a.i - b.i)
    .map(({ foto }) => foto);
}
