// Leitura dos números (seguidores, posts) do HTML público de uma rede social.
// Fica fora do index.ts para ser testada sem rede (`extrair_test.ts`).
//
// É scraping: quebra quando a rede muda a página (ADR-0011). Para o YouTube,
// o caminho principal é a API oficial (`youtube.ts`); daqui só sai a reserva
// de quando `YOUTUBE_API_KEY` não está configurada.

import type { Network } from './busca.ts';

export type Stat = { followers?: number | null; engagement?: number | null; posts?: number | null };

// Ordem importa: a forma mais longa antes da que é prefixo dela
// ("milhões" antes de "mil", "mil" antes de "mi", "mi" antes de "m").
const SUFIXOS = 'bilh(?:ões|oes|ão|ao)|billion|bi|milh(?:ões|oes|ão|ao)|million|mil|mi|thousand|k|m|b';
// Número com sufixo opcional; o sufixo não pode ser começo de outra palavra.
const NUMERO = `\\d[\\d.,]*\\s*(?:(?:${SUFIXOS})(?![a-zà-ú]))?`;

function multiplicador(sufixo: string): number {
  if (/^(bi|bilh|billion|b$)/.test(sufixo)) return 1e9;
  if (/^(milh|million|mi$|m$)/.test(sufixo)) return 1e6;
  if (/^(mil$|thousand|k$)/.test(sufixo)) return 1e3;
  return 1;
}

export function parseCount(raw: string): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const m = s.match(new RegExp(`(\\d[\\d.,]*)\\s*(?:(${SUFIXOS})(?![a-zà-ú]))?`));
  if (!m) return null;
  let numPart = m[1].replace(/[.,]+$/, '');
  const suffix = m[2];
  // Com . e , juntos, o último é o separador decimal.
  const lastDot = numPart.lastIndexOf('.');
  const lastComma = numPart.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decIdx = Math.max(lastDot, lastComma);
    numPart = numPart.slice(0, decIdx).replace(/[.,]/g, '') + '.' + numPart.slice(decIdx + 1);
  } else if (lastComma >= 0) {
    numPart = numPart.length - lastComma - 1 <= 2 && suffix ? numPart.replace(',', '.') : numPart.replace(/,/g, '');
  } else if (lastDot >= 0) {
    numPart = numPart.length - lastDot - 1 <= 2 && suffix ? numPart : numPart.replace(/\./g, '');
  }
  const n = Number(numPart);
  if (!isFinite(n)) return null;
  return Math.round(n * (suffix ? multiplicador(suffix) : 1));
}

function meta(html: string, prop: string): string {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i');
  return (html.match(re)?.[1] ?? html.match(re2)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ');
}

/**
 * Inscritos e vídeos do cabeçalho do canal. O YouTube já trocou esse trecho
 * de formato mais de uma vez: primeiro o `subscriberCountText` antigo; depois
 * o texto do cabeçalho novo ("10,1 mi de inscritos", "5,4 mil vídeos",
 * "10.1M subscribers"). A quantidade de vídeos é procurada logo depois dos
 * inscritos, para não pegar um título de vídeo como "TOP 10 vídeos".
 */
function youtube(html: string, jsonNum: (key: string) => number | null): Stat {
  const antigo = html.match(/"subscriberCountText"\s*:\s*{[^}]*?"(?:simpleText|content)"\s*:\s*"([^"]+)"/i)?.[1];
  const antigosVideos = html.match(/"videosCountText"\s*:\s*{[^}]*?"text"\s*:\s*"([^"]+)"/i)?.[1];
  const out: Stat = {
    followers: parseCount(antigo ?? '') ?? jsonNum('subscriberCount'),
    posts: parseCount(antigosVideos ?? ''),
  };

  const inscritos = new RegExp(`(${NUMERO})\\s*(?:de\\s+)?(?:inscritos|subscribers)(?![a-z])`, 'i').exec(html);
  if (!inscritos) return out;
  out.followers ??= parseCount(inscritos[1]);
  const depois = html.slice(inscritos.index, inscritos.index + 400);
  const videos = depois.match(new RegExp(`(${NUMERO})\\s*(?:vídeos|v\\\\u00edeos|videos)(?![a-z])`, 'i'))?.[1];
  out.posts ??= parseCount(videos ?? '');
  return out;
}

/**
 * O X já entregou os números como JSON (`"followers_count"`). Hoje vêm num
 * objeto JavaScript do perfil, sem aspas nas chaves
 * (`followers:2400439,following:1201,...,tweets:106026`). Os posts são
 * procurados no mesmo objeto, logo depois dos seguidores.
 */
function x(html: string, desc: string, jsonNum: (key: string) => number | null): Stat {
  const out: Stat = {
    followers: jsonNum('followers_count') ?? parseCount(desc.match(/([\d.,kmbKMB]+)\s*(?:followers|seguidores)/i)?.[1] ?? ''),
    posts: jsonNum('statuses_count'),
  };
  const perfil = /[{,]followers:(\d+),following:\d+/.exec(html);
  if (!perfil) return out;
  out.followers ??= Number(perfil[1]);
  const tweets = html.slice(perfil.index, perfil.index + 1500).match(/[{,]tweets:(\d+)[,}]/)?.[1];
  out.posts ??= tweets ? Number(tweets) : null;
  return out;
}

export function extract(network: Network, html: string): Stat {
  const desc = meta(html, 'og:description') || meta(html, 'description');
  let out: Stat = {};

  const jsonNum = (key: string) => {
    const m = html.match(new RegExp(`"${key}"\\s*:\\s*"?([\\d.,]+)"?`, 'i'));
    return m ? parseCount(m[1]) : null;
  };

  if (network === 'instagram') {
    out.followers =
      jsonNum('edge_followed_by\\"?\\s*:\\s*{\\s*\\"count') ??
      jsonNum('follower_count') ??
      parseCount(desc.match(/([\d.,kmbKMB]+)\s*(?:followers|seguidores)/i)?.[1] ?? '');
    out.posts = parseCount(desc.match(/([\d.,kmbKMB]+)\s*(?:posts|publica)/i)?.[1] ?? '');
  } else if (network === 'tiktok') {
    out.followers = jsonNum('followerCount') ?? parseCount(desc.match(/([\d.,kmbKMB]+)\s*(?:followers|seguidores)/i)?.[1] ?? '');
    out.posts = jsonNum('videoCount');
  } else if (network === 'youtube') {
    out = youtube(html, jsonNum);
  } else if (network === 'facebook') {
    out.followers =
      parseCount(html.match(/([\d.,kmbKMB]+)\s*(?:followers|seguidores)/i)?.[1] ?? '') ??
      parseCount(desc.match(/([\d.,kmbKMB]+)\s*(?:likes|curtidas)/i)?.[1] ?? '');
  } else if (network === 'linkedin') {
    out.followers = parseCount(
      (html.match(/([\d.,kmbKMB]+)\s*(?:followers|seguidores)/i)?.[1] ?? desc.match(/([\d.,kmbKMB]+)\s*(?:followers|seguidores)/i)?.[1]) ?? '',
    );
  } else if (network === 'x') {
    out = x(html, desc, jsonNum);
  }

  if (out.followers == null) delete out.followers;
  if (out.posts == null) delete out.posts;
  return out;
}
