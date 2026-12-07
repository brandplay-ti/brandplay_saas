// Arquivos de contrato, patrocinador, oportunidade, entrega, checklist,
// BrandTrack, fotos do projeto e dos ativos e logos no Cloudflare R2
// (BP-54.11–14, 0056, 0059, 0062, ADR-0017, ADR-0018). O arquivo sobe direto do
// navegador para o R2 pelas URLs que a Edge Function `arquivos-r2` assina, e a
// linha da tabela guarda `r2:<id do arquivo>` na coluna de caminho que já
// existia. Até a migração (BP-54.15), a mesma coluna ainda pode ter o caminho
// antigo do Supabase Storage: `urlDoArquivo` e `descartarArquivo` atendem os
// dois. Nos buckets públicos antigos, o caminho antigo abre pela URL pública.
//
// Foto que a página pública mostra (galeria do projeto, foto do ativo) sobe
// com duas versões geradas no navegador, `miniatura` (720 px) e `exibicao`
// (1.920 px): a página pública só recebe essas (ADR-0018, item 3).

import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { readEdgeFunctionError } from "@/lib/edgeFunctionError";
import { enviarArquivo, enviarParteXhr, type ApiDeEnvio, type EnviarParte } from "@/lib/envioMultipart";
import { gerarVersaoReduzida } from "@/lib/versaoDeRelatorio";

/** Área do arquivo no R2 (a lista do `check` da 0056). */
export type AreaDoArquivo =
  | "contratos"
  | "propostas"
  | "patrocinadores"
  | "oportunidades"
  | "entregas"
  | "checklist"
  | "brandtrack"
  | "marca"
  | "projetos"
  | "ativos"
  | "brandtrack_marcas";

/** Versão da foto no R2 (0062). Sem versão, o original. */
export type VersaoDaFoto = "miniatura" | "exibicao";

/** Lado maior de cada versão, em pixels (ADR-0018, item 3). */
export const LADO_DA_VERSAO: Record<VersaoDaFoto, number> = { miniatura: 720, exibicao: 1920 };

/** Bucket do Supabase Storage onde ficam os arquivos antigos. */
export type BucketAntigo =
  | "contracts"
  | "proposals"
  | "sponsor-documents"
  | "sponsor-interactions"
  | "opportunity-comments"
  | "delivery-evidence"
  | "brandtrack-media"
  | BucketPublicoAntigo;

/** Buckets antigos públicos: o caminho antigo abre pela URL pública, sem assinatura. */
export type BucketPublicoAntigo = "property-media" | "asset-photos" | "sponsor-logos" | "org-logos";
const BUCKETS_PUBLICOS: readonly BucketAntigo[] = ["property-media", "asset-photos", "sponsor-logos", "org-logos"];

const PREFIXO = "r2:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O valor da coluna aponta para um arquivo no R2? */
export function ehArquivoR2(caminho: string | null | undefined): caminho is string {
  return typeof caminho === "string" && caminho.startsWith(PREFIXO) && UUID.test(caminho.slice(PREFIXO.length));
}

/** Valor que vai na coluna de caminho para o arquivo `id` no R2. */
export function referenciaR2(id: string): string {
  return `${PREFIXO}${id}`;
}

function idDoArquivo(caminho: string): string {
  return caminho.slice(PREFIXO.length);
}

/** Parte de 8 MiB: arquivos destas áreas têm até 50 MB, então poucas partes. */
const PARTE = 8 * 1024 * 1024;

export class ErroDeArquivo extends Error {
  constructor(readonly status: number, mensagem: string) {
    super(mensagem);
  }
}

async function chamar<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("arquivos-r2", { body });
  if (error) {
    const corpo = await readEdgeFunctionError(error, data);
    const status = error instanceof FunctionsHttpError ? (error.context as Response).status : 0;
    throw new ErroDeArquivo(status, corpo.error ?? "Não foi possível falar com o armazenamento.");
  }
  return data as T;
}

export type OpcoesDoEnvioR2 = {
  area: AreaDoArquivo;
  /** Id da linha dona: contrato, patrocinador, oportunidade, entrega, item do checklist, projeto, ativo... */
  recursoId: string;
  /** Envia uma versão deste original (0062), em vez de um arquivo novo. */
  versaoDe?: { originalId: string; versao: VersaoDaFoto };
  arquivo: Blob;
  /** Nome mostrado e usado no download. Padrão: o nome do `File`. */
  nome?: string;
  /** Tipo do arquivo. Padrão: o do `Blob`. */
  mime?: string | null;
  aoProgresso?: (enviados: number, total: number) => void;
  sinal?: AbortSignal;
  /** Injetáveis nos testes. */
  enviarParte?: EnviarParte;
  esperar?: (ms: number) => Promise<void>;
};

/**
 * Envia o arquivo para o R2 e devolve a referência (`r2:<id>`) para gravar na
 * coluna de caminho. Se o envio falha depois de criado, o arquivo é
 * descartado no servidor.
 */
export async function enviarArquivoR2(o: OpcoesDoEnvioR2): Promise<string> {
  const nome = (o.nome ?? (o.arquivo instanceof File ? o.arquivo.name : "")).trim() || "arquivo";
  const mime = o.mime || o.arquivo.type || null;
  let arquivoId: string | null = null;

  const api: ApiDeEnvio = {
    iniciar: async () => {
      const r = await chamar<{ arquivo_id: string }>(
        o.versaoDe
          ? {
              acao: "criar_versao",
              original_id: o.versaoDe.originalId,
              versao: o.versaoDe.versao,
              nome,
              mime,
              tamanho: o.arquivo.size,
            }
          : { acao: "criar", area: o.area, recurso_id: o.recursoId, nome, mime, tamanho: o.arquivo.size },
      );
      arquivoId = r.arquivo_id;
      return { objetoId: r.arquivo_id };
    },
    assinarPartes: async (id, partes) =>
      (await chamar<{ partes: Array<{ numero: number; url: string }> }>({ acao: "assinar_partes", arquivo_id: id, partes })).partes,
    listarPartes: async (id) =>
      (await chamar<{ partes: Array<{ numero: number; etag: string; tamanho: number }> }>({ acao: "listar_partes", arquivo_id: id }))
        .partes,
    concluir: async (id, partes) => {
      const r = await chamar<{ tamanho_bytes: number }>({ acao: "concluir", arquivo_id: id, partes });
      return { tamanhoBytes: r.tamanho_bytes };
    },
    abortar: async (id) => {
      await chamar({ acao: "abortar", arquivo_id: id });
    },
  };

  try {
    const { objetoId } = await enviarArquivo({
      arquivo: o.arquivo,
      mediaId: o.recursoId,
      variante: "original",
      mime,
      api,
      enviarParte: o.enviarParte ?? enviarParteXhr,
      parteBytes: PARTE,
      paralelo: 3,
      sinal: o.sinal,
      aoProgresso: o.aoProgresso,
      esperar: o.esperar,
    });
    return referenciaR2(objetoId);
  } catch (erro) {
    if (arquivoId) await chamar({ acao: "excluir", arquivo_id: arquivoId }).catch(() => undefined);
    throw erro;
  }
}

export type OpcoesDeLeitura = {
  /** Bucket do caminho antigo, usado quando a coluna ainda não aponta para o R2. */
  bucket: BucketAntigo;
  caminho: string;
  /** Versão da foto no R2 (o original quando ela falta). O caminho antigo não tem versão. */
  versao?: VersaoDaFoto;
  /**
   * Pede ao navegador que baixe em vez de abrir. No R2 o nome é o gravado no
   * envio; no Storage antigo, o texto passado aqui (ou o nome do objeto).
   */
  baixar?: boolean | string;
  /** Validade da URL do Storage antigo, em segundos. A do R2 é fixa (1 hora). */
  validade?: number;
};

/** URL temporária para abrir ou baixar o arquivo. `null` quando não foi possível. */
export async function urlDoArquivo(o: OpcoesDeLeitura): Promise<string | null> {
  if (ehArquivoR2(o.caminho)) {
    try {
      const r = await chamar<{ url: string }>({
        acao: "ler",
        arquivo_id: idDoArquivo(o.caminho),
        baixar: Boolean(o.baixar),
        ...(o.versao && !o.baixar ? { versao: o.versao } : {}),
      });
      return r.url ?? null;
    } catch {
      return null;
    }
  }
  if (BUCKETS_PUBLICOS.includes(o.bucket) && !o.baixar) {
    return supabase.storage.from(o.bucket).getPublicUrl(o.caminho).data.publicUrl;
  }
  const { data, error } = await supabase.storage
    .from(o.bucket)
    .createSignedUrl(o.caminho, o.validade ?? 600, o.baixar ? { download: o.baixar } : undefined);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

const LOTE = 100;

/**
 * URLs de vários arquivos de uma vez, na ordem pedida (`null` onde não deu).
 * Os do R2 vão em lotes de 100 numa chamada só (`ler_varios`); os antigos,
 * um a um no Storage, como antes.
 */
export async function urlsDosArquivos(
  bucket: BucketAntigo,
  caminhos: string[],
  validade?: number,
  versao?: VersaoDaFoto,
): Promise<Array<string | null>> {
  const ids = [...new Set(caminhos.filter(ehArquivoR2).map(idDoArquivo))];
  const doR2 = new Map<string, string>();
  for (let i = 0; i < ids.length; i += LOTE) {
    try {
      const r = await chamar<{ urls: Record<string, string> }>({
        acao: "ler_varios",
        arquivo_ids: ids.slice(i, i + LOTE),
        ...(versao ? { versao } : {}),
      });
      for (const [id, url] of Object.entries(r.urls ?? {})) doR2.set(id.toLowerCase(), url);
    } catch {
      // Sem a URL o anexo aparece sem prévia, como um link que falhou.
    }
  }
  return Promise.all(
    caminhos.map((caminho) =>
      ehArquivoR2(caminho)
        ? Promise.resolve(doR2.get(idDoArquivo(caminho).toLowerCase()) ?? null)
        : urlDoArquivo({ bucket, caminho, validade }),
    ),
  );
}

/**
 * Apaga o arquivo que não chegou a ser gravado numa linha (envio que deu
 * certo, mas o insert falhou). Arquivo já referenciado por uma linha é
 * apagado pelo banco quando a linha é apagada ou a referência muda (0059);
 * para o caminho antigo do Storage, quem apaga é a tela, como antes.
 */
export async function descartarArquivo(bucket: BucketAntigo, caminho: string | null | undefined): Promise<void> {
  if (!caminho) return;
  if (ehArquivoR2(caminho)) {
    await chamar({ acao: "excluir", arquivo_id: idDoArquivo(caminho) }).catch(() => undefined);
    return;
  }
  await supabase.storage.from(bucket).remove([caminho]);
}

/** Apaga o arquivo antigo do Storage; o do R2 o banco apaga sozinho (0059). */
export async function apagarArquivoAntigo(bucket: BucketAntigo, caminho: string | null | undefined): Promise<void> {
  if (!caminho || ehArquivoR2(caminho)) return;
  await supabase.storage.from(bucket).remove([caminho]);
}

export class FormatoDeFotoNaoSuportado extends ErroDeArquivo {
  constructor() {
    super(415, "Este navegador não abre o formato da foto. Envie em JPEG, PNG ou WebP.");
  }
}

export type OpcoesDaFotoR2 = Omit<OpcoesDoEnvioR2, "versaoDe" | "nome" | "mime"> & {
  area: "projetos" | "ativos";
  arquivo: File;
  /** Injetável nos testes. */
  gerarVersao?: (foto: Blob, nome: string, ladoMaior: number) => Promise<File | null>;
};

/**
 * Envia a foto com as versões `miniatura` e `exibicao` e devolve a referência
 * do original (`r2:<id>`). As versões são geradas antes do envio: se o
 * navegador não abre o formato, nada sobe (`FormatoDeFotoNaoSuportado`),
 * porque a página pública não mostra foto sem versão. Falha no envio de uma
 * versão descarta o original (e as versões já enviadas, em cascata).
 */
export async function enviarFotoR2(o: OpcoesDaFotoR2): Promise<string> {
  const gerar = o.gerarVersao ?? gerarVersaoReduzida;
  const versoes: Array<[VersaoDaFoto, File]> = [];
  for (const versao of ["miniatura", "exibicao"] as const) {
    const arquivo = await gerar(o.arquivo, o.arquivo.name, LADO_DA_VERSAO[versao]);
    if (!arquivo) throw new FormatoDeFotoNaoSuportado();
    versoes.push([versao, arquivo]);
  }
  const referencia = await enviarArquivoR2(o);
  try {
    for (const [versao, arquivo] of versoes) {
      await enviarArquivoR2({
        ...o,
        arquivo,
        nome: arquivo.name,
        mime: arquivo.type,
        aoProgresso: undefined,
        versaoDe: { originalId: idDoArquivo(referencia), versao },
      });
    }
  } catch (erro) {
    await descartarArquivo("property-media", referencia);
    throw erro;
  }
  return referencia;
}

/** Foto ou vídeo da galeria do projeto: foto com versões; vídeo só o original. */
export function ehVideo(arquivo: File): boolean {
  return arquivo.type.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(arquivo.name);
}
