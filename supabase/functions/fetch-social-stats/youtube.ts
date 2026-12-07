// Inscritos e vídeos de um canal pela YouTube Data API v3 (`channels.list`),
// com a mesma `YOUTUBE_API_KEY` das métricas do relatório (ADR-0011,
// `docs/runbooks/relatorios.md`). É o caminho principal para o YouTube: a
// página do canal muda de formato sem aviso, a API não.
//
// O que vem do usuário é só o identificador do canal, tirado do caminho da URL
// e validado aqui; o host da chamada é fixo (`www.googleapis.com`).

import type { Stat } from './extrair.ts';

const API = 'https://www.googleapis.com/youtube/v3/channels';
const TIMEOUT_MS = 8_000;

export type ConsultaCanal = { campo: 'id' | 'forHandle' | 'forUsername'; valor: string };

// Primeiro segmento que não é canal (vídeo, busca, páginas do próprio YouTube).
const NAO_E_CANAL = new Set([
  'watch', 'shorts', 'playlist', 'results', 'feed', 'embed', 'live', 'hashtag', 'post',
  'redirect', 'account', 'premium', 'gaming', 'music', 'kids', 'about', 'signin', 'logout',
]);
const NOME = /^[\p{L}\p{N}._-]{1,100}$/u;
const ID_CANAL = /^UC[\w-]{22}$/;

/**
 * Qual consulta da `channels.list` identifica o canal desta URL, ou `null`
 * quando a URL não é de canal (vídeo, `youtu.be`, caminho desconhecido).
 *
 * `/c/nome` e `/nome` são URLs personalizadas antigas, que a API não consulta
 * direto; na prática coincidem com o identificador (`@nome`), que é o que se
 * tenta. Se não coincidir, a API não acha o canal e a função cai na página.
 */
export function consultaDoCanal(url: URL): ConsultaCanal | null {
  if (url.hostname === 'youtu.be' || url.hostname.endsWith('.youtu.be')) return null;
  let partes: string[];
  try {
    partes = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [primeira, segunda] = partes;
  if (!primeira) return null;

  if (primeira.startsWith('@')) {
    return NOME.test(primeira.slice(1)) ? { campo: 'forHandle', valor: primeira } : null;
  }
  if (primeira === 'channel') return segunda && ID_CANAL.test(segunda) ? { campo: 'id', valor: segunda } : null;
  if (primeira === 'user') return segunda && NOME.test(segunda) ? { campo: 'forUsername', valor: segunda } : null;
  if (primeira === 'c') return segunda && NOME.test(segunda) ? { campo: 'forHandle', valor: `@${segunda}` } : null;
  if (NAO_E_CANAL.has(primeira.toLowerCase()) || !NOME.test(primeira)) return null;
  return { campo: 'forHandle', valor: `@${primeira}` };
}

export function urlCanalYoutube(consulta: ConsultaCanal, chave: string): URL {
  const url = new URL(API);
  url.searchParams.set('part', 'statistics');
  url.searchParams.set(consulta.campo, consulta.valor);
  url.searchParams.set('key', chave);
  return url;
}

const contagem = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

/** Lê a resposta da `channels.list`. Canal com inscritos ocultos devolve só os vídeos. */
export function lerCanalYoutube(corpo: unknown): Stat | null {
  const item = (corpo as { items?: unknown })?.items;
  if (!Array.isArray(item) || item.length === 0) return null;
  const est = (item[0] as { statistics?: Record<string, unknown> })?.statistics;
  if (!est || typeof est !== 'object') return null;
  const out: Stat = {};
  const inscritos = est.hiddenSubscriberCount === true ? null : contagem(est.subscriberCount);
  const videos = contagem(est.videoCount);
  if (inscritos != null) out.followers = inscritos;
  if (videos != null) out.posts = videos;
  return out.followers == null && out.posts == null ? null : out;
}

type Fetch = (url: URL, init: RequestInit) => Promise<Response>;

/**
 * Números do canal pela API, ou `null` quando não deu (sem chave, URL que não
 * é de canal, canal não encontrado, erro da API): quem chama tenta a página.
 * Nada da resposta do Google vai para o log, porque ela pode repetir a URL com
 * a chave; só o status HTTP.
 */
export async function buscarCanalYoutube(
  url: URL,
  chave: string,
  { fetch: fetchFn = fetch as Fetch, timeoutMs = TIMEOUT_MS }: { fetch?: Fetch; timeoutMs?: number } = {},
): Promise<Stat | null> {
  if (!chave) return null;
  const consulta = consultaDoCanal(url);
  if (!consulta) return null;
  try {
    const res = await fetchFn(urlCanalYoutube(consulta, chave), { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      await res.body?.cancel();
      console.error(`youtube: channels.list respondeu ${res.status}`);
      return null;
    }
    return lerCanalYoutube(await res.json());
  } catch {
    console.error('youtube: falha ao consultar channels.list');
    return null;
  }
}
