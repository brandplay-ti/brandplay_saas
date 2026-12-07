// Testes da leitura do HTML (`extrair.ts`). Sem rede: os trechos imitam o
// formato que as páginas tinham quando foram escritos.

import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { extract, parseCount } from './extrair.ts';

Deno.test('parseCount: sufixos em português e inglês', () => {
  assertEquals(parseCount('5,4 mil vídeos'), 5_400);
  assertEquals(parseCount('10,1 mi de inscritos'), 10_100_000);
  assertEquals(parseCount('10,1 milhões de inscritos'), 10_100_000);
  assertEquals(parseCount('1 milhão'), 1_000_000);
  assertEquals(parseCount('2,3 bi'), 2_300_000_000);
  assertEquals(parseCount('10.1M subscribers'), 10_100_000);
  assertEquals(parseCount('10.1 million subscribers'), 10_100_000);
  assertEquals(parseCount('162 thousand views'), 162_000);
  assertEquals(parseCount('8.7K'), 8_700);
  assertEquals(parseCount('1,2m'), 1_200_000);
});

Deno.test('parseCount: separador de milhar sem sufixo', () => {
  assertEquals(parseCount('1.234'), 1_234);
  assertEquals(parseCount('1,234'), 1_234);
  assertEquals(parseCount('1.234.567'), 1_234_567);
  assertEquals(parseCount('1.234,5'), 1_235);
  assertEquals(parseCount('42'), 42);
});

Deno.test('parseCount: palavra que começa com m não vira milhão', () => {
  assertEquals(parseCount('5 mais vistos'), 5);
  assertEquals(parseCount(''), null);
  assertEquals(parseCount('sem número'), null);
});

Deno.test('youtube: cabeçalho novo em português', () => {
  const html =
    '"metadataRows":[{"metadataParts":[{"text":{"content":"@desimpedidos"}}]},' +
    '{"metadataParts":[{"text":{"content":"10,1 mi de inscritos"},"accessibilityLabel":"10,1 milhões de inscritos"},' +
    '{"text":{"content":"5,4 mil vídeos","styleRuns":[{"startIndex":0,"length":14}]}}]}]';
  assertEquals(extract('youtube', html), { followers: 10_100_000, posts: 5_400 });
});

Deno.test('youtube: cabeçalho novo em inglês, sem quantidade de vídeos legível', () => {
  const html = '{"text":{"content":"10.1M5.4K"}},"accessibilityLabel":"10.1 million subscribers"';
  assertEquals(extract('youtube', html), { followers: 10_100_000 });
});

Deno.test('youtube: formato antigo continua lido', () => {
  const html =
    '"subscriberCountText":{"accessibility":{},"simpleText":"1,23 mi de inscritos"},' +
    '"videosCountText":{"runs":[{"text":"812"},{"text":" vídeos"}]}';
  assertEquals(extract('youtube', html), { followers: 1_230_000, posts: 812 });
});

Deno.test('youtube: título de vídeo longe dos inscritos não conta como vídeos', () => {
  const html = '"content":"2 mil inscritos"' + ' '.repeat(500) + '"title":"TOP 10 vídeos do ano"';
  assertEquals(extract('youtube', html), { followers: 2_000 });
});

Deno.test('instagram: página de login, sem números', () => {
  assertEquals(extract('instagram', '<html><head><title>Instagram</title></head></html>'), {});
});

Deno.test('instagram: og:description com seguidores e publicações', () => {
  const html = '<meta property="og:description" content="1,2M Followers, 300 Following, 4.567 Posts - ...">';
  assertEquals(extract('instagram', html), { followers: 1_200_000, posts: 4_567 });
});
