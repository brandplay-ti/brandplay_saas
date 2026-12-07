// Le seguidores e posts da pagina publica de uma rede social, para o
// cadastro de patrocinador (`SponsorProfileFields`). YouTube vem da API
// oficial quando ha `YOUTUBE_API_KEY` (`youtube.ts`); o resto, e o YouTube
// sem chave, da pagina (`extrair.ts`).
//
// Exige usuario logado e so busca URLs das proprias redes — ver `busca.ts`
// para o porque (SSRF dentro da rede Docker do Supabase).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.103.3';
import { corsHeaders } from 'https://esm.sh/@supabase/supabase-js@2.103.3/cors';
import { buscarPagina, isNetwork, type Network, urlPermitida } from './busca.ts';
import { extract, type Stat } from './extrair.ts';
import { buscarCanalYoutube } from './youtube.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

async function scrape(network: Network, url: URL): Promise<Stat & { error?: string }> {
  // YouTube: a API oficial primeiro; a página só sem chave ou se a API não achar o canal.
  if (network === 'youtube') {
    const viaApi = await buscarCanalYoutube(url, Deno.env.get('YOUTUBE_API_KEY') ?? '');
    if (viaApi) return viaApi;
  }
  const pagina = await buscarPagina(network, url);
  if ('error' in pagina) return { error: pagina.error };
  const stat = extract(network, pagina.html);
  if (stat.followers == null && stat.posts == null) return { error: 'sem dados públicos' };
  return stat;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);

  try {
    // Ter um JWT nao basta: a anon key tambem e um JWT valido, e e publica.
    // `getUser()` confere a sessao no Auth.
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Não autenticado.' }, 401);
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) return json({ error: 'Não autenticado.' }, 401);

    // Do corpo, so `links` e lido.
    const body: unknown = await req.json().catch(() => null);
    const links = body && typeof body === 'object' ? (body as { links?: unknown }).links : undefined;
    if (!links || typeof links !== 'object' || Array.isArray(links)) {
      return json({ error: 'Nenhuma URL válida enviada' }, 400);
    }

    const stats: Partial<Record<Network, Stat & { error?: string }>> = {};
    const buscas: Promise<void>[] = [];
    for (const [k, v] of Object.entries(links as Record<string, unknown>)) {
      if (!isNetwork(k) || typeof v !== 'string') continue;
      const url = urlPermitida(k, v.trim(), { aceitarHttp: true });
      if (!url) {
        stats[k] = { error: 'URL não permitida para esta rede' };
        continue;
      }
      buscas.push(
        scrape(k, url).then((s) => {
          stats[k] = s;
        }),
      );
    }
    if (buscas.length === 0) return json({ error: 'Nenhuma URL válida enviada' }, 400);

    await Promise.all(buscas);
    return json({ stats });
  } catch {
    return json({ error: 'erro interno' }, 500);
  }
});
