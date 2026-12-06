// URLs de imagens que podem estar no R2 (`r2:<id>`, 0062) ou ainda no bucket
// público antigo do Supabase Storage (até a BP-54.15): fotos de projeto e de
// ativo, logos de organização, patrocinador e marca do BrandTrack.
//
// Uma chamada só à `arquivos-r2` por lote de 100 (`ler_varios`). A URL do R2
// é assinada em janela fixa e vale pelo menos 1 hora (ADR-0018): o cache do
// react-query guarda 45 minutos, e a mesma URL volta enquanto a hora não
// vira, então o navegador reaproveita a imagem.

import { useQuery } from "@tanstack/react-query";
import { urlsDosArquivos, type BucketAntigo, type VersaoDaFoto } from "@/lib/arquivosR2";

const VALIDADE_NO_CACHE = 45 * 60 * 1000;

/**
 * Mapa caminho → URL. Caminho vazio fica de fora; caminho sem URL (arquivo
 * apagado, sem permissão) também. Enquanto carrega, o mapa vem vazio.
 */
export function useUrlsDosArquivos(
  bucket: BucketAntigo,
  caminhos: Array<string | null | undefined>,
  versao?: VersaoDaFoto,
): Map<string, string> {
  const unicos = [...new Set(caminhos.filter((c): c is string => Boolean(c)))].sort();
  const { data } = useQuery({
    queryKey: ["urls-dos-arquivos", bucket, versao ?? "original", unicos],
    enabled: unicos.length > 0,
    staleTime: VALIDADE_NO_CACHE,
    gcTime: VALIDADE_NO_CACHE,
    queryFn: async () => {
      const urls = await urlsDosArquivos(bucket, unicos, undefined, versao);
      const mapa = new Map<string, string>();
      unicos.forEach((caminho, i) => {
        const url = urls[i];
        if (url) mapa.set(caminho, url);
      });
      return mapa;
    },
  });
  return data ?? VAZIO;
}

const VAZIO = new Map<string, string>();

/** A URL de uma imagem só (logo, capa). `null` enquanto carrega ou sem arquivo. */
export function useUrlDoArquivo(bucket: BucketAntigo, caminho: string | null | undefined, versao?: VersaoDaFoto): string | null {
  const mapa = useUrlsDosArquivos(bucket, [caminho], versao);
  return caminho ? mapa.get(caminho) ?? null : null;
}
