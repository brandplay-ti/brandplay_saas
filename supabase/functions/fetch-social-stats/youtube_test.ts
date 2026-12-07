// Testes da consulta à YouTube Data API (`youtube.ts`). Sem rede: o fetch é falso.

import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buscarCanalYoutube, consultaDoCanal, lerCanalYoutube, urlCanalYoutube } from './youtube.ts';

const consulta = (url: string) => consultaDoCanal(new URL(url));

Deno.test('identifica o canal pelo formato da URL', () => {
  assertEquals(consulta('https://www.youtube.com/@desimpedidos'), { campo: 'forHandle', valor: '@desimpedidos' });
  assertEquals(consulta('https://www.youtube.com/@desimpedidos/videos'), { campo: 'forHandle', valor: '@desimpedidos' });
  assertEquals(consulta('https://www.youtube.com/desimpedidos'), { campo: 'forHandle', valor: '@desimpedidos' });
  assertEquals(consulta('https://youtube.com/c/desimpedidos'), { campo: 'forHandle', valor: '@desimpedidos' });
  assertEquals(consulta('https://m.youtube.com/user/desimpedidos'), { campo: 'forUsername', valor: 'desimpedidos' });
  assertEquals(consulta('https://www.youtube.com/channel/UCaBcDeFgHiJkLmNoPqRsTuV'), {
    campo: 'id',
    valor: 'UCaBcDeFgHiJkLmNoPqRsTuV',
  });
  assertEquals(consulta('https://www.youtube.com/@S%C3%A3oPaulo'), { campo: 'forHandle', valor: '@SãoPaulo' });
});

Deno.test('URL que não é de canal não vira consulta', () => {
  for (const url of [
    'https://www.youtube.com/',
    'https://www.youtube.com/watch?v=abc',
    'https://www.youtube.com/shorts/abc',
    'https://youtu.be/abc',
    'https://www.youtube.com/channel/nao-e-id',
    'https://www.youtube.com/@',
    'https://www.youtube.com/@a&b=c',
    'https://www.youtube.com/%E0%A4%A',
  ]) {
    assertEquals(consulta(url), null, url);
  }
});

Deno.test('a URL da API tem host fixo e o identificador como parâmetro', () => {
  const url = urlCanalYoutube({ campo: 'forHandle', valor: '@marca' }, 'CHAVE');
  assertEquals(url.origin + url.pathname, 'https://www.googleapis.com/youtube/v3/channels');
  assertEquals(url.searchParams.get('part'), 'statistics');
  assertEquals(url.searchParams.get('forHandle'), '@marca');
  assertEquals(url.searchParams.get('key'), 'CHAVE');
});

Deno.test('lê inscritos e vídeos; inscritos ocultos ficam de fora', () => {
  const corpo = (statistics: Record<string, unknown>) => ({ items: [{ id: 'UC', statistics }] });
  assertEquals(lerCanalYoutube(corpo({ subscriberCount: '10100000', videoCount: '5412' })), {
    followers: 10_100_000,
    posts: 5_412,
  });
  assertEquals(lerCanalYoutube(corpo({ hiddenSubscriberCount: true, subscriberCount: '0', videoCount: '7' })), {
    posts: 7,
  });
  assertEquals(lerCanalYoutube({ items: [] }), null);
  assertEquals(lerCanalYoutube({ pageInfo: { totalResults: 0 } }), null);
  assertEquals(lerCanalYoutube(corpo({ subscriberCount: 'abc', videoCount: '-1' })), null);
  assertEquals(lerCanalYoutube(null), null);
});

Deno.test('busca: sem chave ou URL sem canal não chama a API', async () => {
  let chamadas = 0;
  const fetch = () => {
    chamadas++;
    return Promise.resolve(new Response('{}'));
  };
  assertEquals(await buscarCanalYoutube(new URL('https://www.youtube.com/@marca'), '', { fetch }), null);
  assertEquals(await buscarCanalYoutube(new URL('https://youtu.be/abc'), 'CHAVE', { fetch }), null);
  assertEquals(chamadas, 0);
});

Deno.test('busca: resposta boa vira números; erro e canal não achado viram null', async () => {
  const url = new URL('https://www.youtube.com/desimpedidos');
  const ok = () =>
    Promise.resolve(Response.json({ items: [{ statistics: { subscriberCount: '10100000', videoCount: '5400' } }] }));
  assertEquals(await buscarCanalYoutube(url, 'CHAVE', { fetch: ok }), { followers: 10_100_000, posts: 5_400 });

  const naoAchou = () => Promise.resolve(Response.json({ kind: 'youtube#channelListResponse', pageInfo: {} }));
  assertEquals(await buscarCanalYoutube(url, 'CHAVE', { fetch: naoAchou }), null);

  const proibido = () => Promise.resolve(Response.json({ error: { code: 403 } }, { status: 403 }));
  assertEquals(await buscarCanalYoutube(url, 'CHAVE', { fetch: proibido }), null);

  const falha = () => Promise.reject(new TypeError('dns'));
  assertEquals(await buscarCanalYoutube(url, 'CHAVE', { fetch: falha }), null);
});
