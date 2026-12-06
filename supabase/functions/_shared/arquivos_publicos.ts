// Arquivos hoje públicos servidos do R2 por URL assinada (BP-54.13, 0062,
// ADR-0018): fotos do projeto e dos ativos, logos da organização, do kit de
// marca, dos patrocinadores e das marcas do BrandTrack. Regras puras, sem
// rede nem banco, para o `deno test` do CI:
//
//   - a resposta do media kit (`media-kit`) a partir das linhas de
//     `media_kit_arquivos`;
//   - o índice de `stored_files` que a `report-view`, os PDFs e o BrandTrack
//     usam para trocar `r2:<id>` pela chave do objeto, só quando o arquivo é
//     da área e do dono esperados.
//
// Arquivo antigo (caminho do Supabase Storage) continua com a URL pública do
// bucket até a migração (BP-54.15).

import { idDeArquivoR2, inicioDaJanela, VALIDADE_DA_JANELA, type Area } from "./arquivos_r2.ts";
import { publicLogoUrl } from "./logo.ts";
import { urlAssinada, type ConfigS3 } from "./s3.ts";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Chave montada pelo gatilho da 0056: `<org>/<area>/<dono>/<id>` ou `<org>/marca/<id>`. */
const CHAVE = new RegExp(`^${UUID}/(marca/${UUID}|[a-z_]+/${UUID}/${UUID})$`);

export function chaveValida(valor: unknown): valor is string {
  return typeof valor === "string" && CHAVE.test(valor);
}

/** URL de leitura em janela fixa (ADR-0018, item 2): mesma URL na mesma hora. */
export function assinarNaJanela(cfg: ConfigS3, chave: string, agora: Date = new Date()): Promise<string> {
  return urlAssinada(cfg, {
    metodo: "GET",
    chave,
    query: {},
    expiraEmSegundos: VALIDADE_DA_JANELA,
    publica: true,
    agora: inicioDaJanela(agora),
  });
}

/** URL de 5 minutos para o servidor baixar o arquivo (logo nos PDFs). */
export function urlDoServidor(cfg: ConfigS3, chave: string): Promise<string> {
  return urlAssinada(cfg, { metodo: "GET", chave, query: {}, expiraEmSegundos: 300, publica: false });
}

// ─── Media kit ───────────────────────────────────────────────────────────────

/**
 * Endereço do media kit (`/p/:slug`): o que a tela de publicação aceita
 * (minúsculas, dígitos e hífen, até 60), com folga para os antigos.
 */
export function slugDoMediaKitValido(valor: unknown): valor is string {
  return typeof valor === "string" && /^[a-z0-9-]{1,80}$/.test(valor) && /[a-z0-9]/.test(valor);
}

export const GRUPOS_DO_MEDIA_KIT = ["capa", "galeria", "ativo", "patrocinador"] as const;
export type GrupoDoMediaKit = (typeof GRUPOS_DO_MEDIA_KIT)[number];

/** Bucket do Storage antigo de cada grupo, como a página montava a URL. */
export const BUCKET_ANTIGO_DO_GRUPO: Record<GrupoDoMediaKit, "asset-photos" | "property-media" | "sponsor-logos"> = {
  capa: "asset-photos",
  galeria: "property-media",
  ativo: "asset-photos",
  patrocinador: "sponsor-logos",
};

/** Como `media_kit_arquivos` (0062) devolve cada arquivo. */
export interface LinhaDoMediaKit {
  grupo: GrupoDoMediaKit;
  item_id: string;
  versao: "original" | "miniatura" | "exibicao" | null;
  object_key: string | null;
  caminho_antigo: string | null;
}

/** Teto de linhas lidas: 100 por grupo, com as duas versões da foto. */
export const MAX_LINHAS_DO_MEDIA_KIT = 700;

const ID = new RegExp(`^${UUID}$`, "i");

/**
 * Lê a saída da função SQL. Linha fora do formato é descartada: a função só
 * assina chave montada pelo banco, no formato da 0056.
 */
export function lerLinhasDoMediaKit(bruto: unknown): LinhaDoMediaKit[] {
  if (!Array.isArray(bruto)) return [];
  const saida: LinhaDoMediaKit[] = [];
  for (const item of bruto.slice(0, MAX_LINHAS_DO_MEDIA_KIT)) {
    const l = (item ?? {}) as Record<string, unknown>;
    if (!(GRUPOS_DO_MEDIA_KIT as readonly unknown[]).includes(l.grupo)) continue;
    if (typeof l.item_id !== "string" || !ID.test(l.item_id)) continue;
    if (chaveValida(l.object_key)) {
      if (l.versao !== "original" && l.versao !== "miniatura" && l.versao !== "exibicao") continue;
      saida.push({ grupo: l.grupo as GrupoDoMediaKit, item_id: l.item_id, versao: l.versao, object_key: l.object_key, caminho_antigo: null });
    } else if (typeof l.caminho_antigo === "string" && l.caminho_antigo.length > 0 && !l.caminho_antigo.startsWith("r2:")) {
      saida.push({ grupo: l.grupo as GrupoDoMediaKit, item_id: l.item_id, versao: null, object_key: null, caminho_antigo: l.caminho_antigo });
    }
  }
  return saida;
}

export interface ImagemDaPagina {
  /** Versão de exibição (1.920 px) ou o arquivo inteiro (logo, vídeo, antigo). */
  url: string;
  /** Versão miniatura (720 px); a mesma `url` quando não há versão menor. */
  miniatura: string;
}

export interface MediaKitDaPagina {
  capa: ImagemDaPagina | null;
  galeria: Record<string, ImagemDaPagina>;
  ativos: Record<string, ImagemDaPagina>;
  patrocinadores: Record<string, string>;
}

/**
 * Monta a resposta da página. Do R2, a foto sai pelas versões (exibição na
 * `url`, miniatura na `miniatura`); logo e vídeo, pelo original que a função
 * SQL devolveu. Do Storage antigo, a URL pública do bucket do grupo.
 */
export async function montarMediaKit(
  linhas: LinhaDoMediaKit[],
  assinar: (chave: string) => Promise<string>,
  urlAntiga: (bucket: (typeof BUCKET_ANTIGO_DO_GRUPO)[GrupoDoMediaKit], caminho: string) => string,
): Promise<MediaKitDaPagina> {
  type Partes = { original?: string; miniatura?: string; exibicao?: string };
  const porItem = new Map<string, { grupo: GrupoDoMediaKit; partes: Partes }>();
  for (const l of linhas) {
    const chave = `${l.grupo}:${l.item_id}`;
    const atual = porItem.get(chave) ?? { grupo: l.grupo, partes: {} };
    if (l.object_key && l.versao) {
      atual.partes[l.versao] = await assinar(l.object_key);
    } else if (l.caminho_antigo) {
      atual.partes.original = urlAntiga(BUCKET_ANTIGO_DO_GRUPO[l.grupo], l.caminho_antigo);
    }
    porItem.set(chave, atual);
  }

  const pagina: MediaKitDaPagina = { capa: null, galeria: {}, ativos: {}, patrocinadores: {} };
  for (const [chave, { grupo, partes }] of porItem) {
    const id = chave.slice(grupo.length + 1);
    const url = partes.exibicao ?? partes.original ?? partes.miniatura;
    if (!url) continue;
    const imagem = { url, miniatura: partes.miniatura ?? url };
    if (grupo === "capa") pagina.capa = imagem;
    else if (grupo === "galeria") pagina.galeria[id] = imagem;
    else if (grupo === "ativo") pagina.ativos[id] = imagem;
    else pagina.patrocinadores[id] = url;
  }
  return pagina;
}

// ─── Índice de stored_files (report-view, PDFs, BrandTrack) ──────────────────

/** Linha de `stored_files` que o servidor lê para resolver `r2:<id>`. */
export interface LinhaDeArquivo {
  id: string;
  original_id: string | null;
  versao: string;
  area: string;
  resource_id: string;
  object_key: string;
}

export const COLUNAS_DO_INDICE = "id, original_id, versao, area, resource_id, object_key";

export interface ChavesDoArquivo {
  original: string;
  miniatura: string | null;
  exibicao: string | null;
}

/**
 * Índice das linhas lidas com service role (já filtradas pela organização e
 * por `status = 'enviado'`). `chaves` só devolve o arquivo se a referência
 * for `r2:<id>` de um original da área e do dono esperados: a coluna da
 * tabela não escolhe arquivo de outro registro.
 */
export class IndiceDeArquivos {
  private readonly originais = new Map<string, LinhaDeArquivo>();
  private readonly versoes = new Map<string, Map<string, string>>();

  constructor(linhas: LinhaDeArquivo[]) {
    for (const l of linhas) {
      if (!chaveValida(l.object_key)) continue;
      if (l.versao === "original" && !l.original_id) {
        this.originais.set(l.id.toLowerCase(), l);
      } else if (l.original_id) {
        const mapa = this.versoes.get(l.original_id.toLowerCase()) ?? new Map<string, string>();
        mapa.set(l.versao, l.object_key);
        this.versoes.set(l.original_id.toLowerCase(), mapa);
      }
    }
  }

  chaves(referencia: unknown, area: Area, dono: string | null | undefined): ChavesDoArquivo | null {
    const id = idDeArquivoR2(referencia);
    if (!id || !dono) return null;
    const original = this.originais.get(id);
    if (!original || original.area !== area || original.resource_id.toLowerCase() !== dono.toLowerCase()) return null;
    const versoes = this.versoes.get(id);
    return {
      original: original.object_key,
      miniatura: versoes?.get("miniatura") ?? null,
      exibicao: versoes?.get("exibicao") ?? null,
    };
  }
}

/** Ids `r2:<id>` de uma lista de caminhos (o resto é do Storage antigo). */
export function idsDoR2(caminhos: Array<string | null | undefined>): string[] {
  const ids = new Set<string>();
  for (const c of caminhos) {
    const id = idDeArquivoR2(c);
    if (id) ids.add(id);
  }
  return [...ids];
}

/**
 * Cliente (do usuário ou service role), só com a cadeia que o índice usa.
 * Sem tipo recursivo: comparado ao cliente do supabase-js, um tipo recursivo
 * estoura a profundidade de instanciação do TypeScript (TS2589).
 */
export type LeitorDeArquivos = {
  from(tabela: string): {
    select(colunas: string): {
      in(coluna: string, valores: string[]): {
        eq(coluna: string, valor: string): {
          eq(coluna: string, valor: string): PromiseLike<{ data: unknown[] | null; error: unknown }>;
        };
      };
    };
  };
};

/**
 * Lê os originais e as versões dos ids, só da organização e já enviados.
 * Sem ids ou com falha, índice vazio: a página sai sem a imagem, não cai.
 */
export async function carregarIndice(
  servidor: LeitorDeArquivos,
  organizationId: string,
  ids: string[],
): Promise<IndiceDeArquivos> {
  if (ids.length === 0) return new IndiceDeArquivos([]);
  const linhas: LinhaDeArquivo[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    for (const coluna of ["id", "original_id"]) {
      const { data, error } = await servidor
        .from("stored_files")
        .select(COLUNAS_DO_INDICE)
        .in(coluna, lote)
        .eq("organization_id", organizationId)
        .eq("status", "enviado");
      if (!error) linhas.push(...((data ?? []) as LinhaDeArquivo[]));
    }
  }
  return new IndiceDeArquivos(linhas);
}

export interface LogoDoServidor {
  /** Cliente que lê `stored_files`: o do usuário (RLS) ou o service role. */
  leitor: LeitorDeArquivos;
  cfg: ConfigS3 | null;
  organizationId: string | null | undefined;
  caminho: string | null | undefined;
  area: Area;
  /** Linha dona do logo: a organização (`marca`), o patrocinador, a marca do BrandTrack. */
  dono: string | null | undefined;
  /** Bucket do caminho antigo. */
  bucket: string;
  supabaseUrl: string;
}

/**
 * URL para o servidor baixar o logo (PDF, relatório do BrandTrack, IA).
 * No R2, URL de 5 minutos no endpoint interno, só se o arquivo for da área e
 * do dono esperados (ADR-0018, item 5); no Storage antigo, a URL pública.
 */
export async function urlDoLogoParaServidor(o: LogoDoServidor): Promise<string | null> {
  if (!o.caminho) return null;
  if (!o.caminho.startsWith("r2:")) return publicLogoUrl(o.supabaseUrl, o.bucket, o.caminho);
  const id = idDeArquivoR2(o.caminho);
  if (!id || !o.cfg || !o.organizationId) return null;
  const indice = await carregarIndice(o.leitor, o.organizationId, [id]);
  const chaves = indice.chaves(o.caminho, o.area, o.dono);
  return chaves ? await urlDoServidor(o.cfg, chaves.original) : null;
}
