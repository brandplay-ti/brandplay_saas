import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// PWA instalável (MOB-07): o Chrome só oferece "Instalar app" com nome, start_url,
// display standalone e ícones de 192 e 512 (um deles maskable).
const publico = resolve(__dirname, '../../public');
const manifest = JSON.parse(readFileSync(resolve(publico, 'manifest.webmanifest'), 'utf8'));
const indexHtml = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');

describe('manifest do PWA', () => {
  it('abre o painel em tela cheia com a cor da marca', () => {
    expect(manifest).toMatchObject({
      name: 'Brandplay',
      start_url: '/dashboard',
      display: 'standalone',
      theme_color: '#6206C8',
    });
  });

  it('tem ícones de 192 e 512, um maskable, e todos existem em public/', () => {
    const icones: { src: string; sizes: string; purpose?: string }[] = manifest.icons;
    expect(icones.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(icones.some((i) => i.purpose === 'maskable')).toBe(true);
    for (const icone of icones) expect(existsSync(resolve(publico, `.${icone.src}`))).toBe(true);
  });

  it('está ligado no index.html, com a mesma cor do theme-color', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(indexHtml).toContain('<meta name="theme-color" content="#6206C8" />');
  });
});
