// Arquivos do media kit público (`/p/:slug`, BP-54.13, ADR-0018). Pública:
// sem login, como a `report-view`.
//
//   POST { slug } → { capa, galeria, ativos, patrocinadores }
//
// Regras:
//   - a entrada é só o slug; projeto inexistente e não publicado dão a mesma
//     resposta (404);
//   - o que é público sai de `media_kit_arquivos` (0062), só service_role:
//     o mesmo conjunto que a página mostra, sem nada marcado com menores; do
//     R2, foto só pelas versões `miniatura` e `exibicao`, nunca o original;
//   - a função nunca aceita caminho, chave nem id de arquivo do pedido: só
//     assina as chaves que a função SQL devolveu;
//   - URL assinada em janela fixa (início da hora, 2 horas), para o navegador
//     reaproveitar a imagem; despublicar para de emitir URL;
//   - caminho antigo do Storage sai com a URL pública do bucket, até a
//     migração (BP-54.15);
//   - o log transacional leva só o `code`, sem slug nem chave.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.103.3";
import { corsHeaders } from "https://esm.sh/@supabase/supabase-js@2.103.3/cors";
import { logContexto } from "../_shared/observabilidade.ts";
import { urlPublica } from "../_shared/relatorio.ts";
import { configDoAmbiente } from "../_shared/s3.ts";
import { assinarNaJanela, lerLinhasDoMediaKit, montarMediaKit, slugDoMediaKitValido } from "../_shared/arquivos_publicos.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  try {
    const corpo: unknown = await req.json().catch(() => null);
    const slug = corpo && typeof corpo === "object" ? (corpo as { slug?: unknown }).slug : undefined;
    if (!slugDoMediaKitValido(slug)) return json({ error: "nao_encontrado" }, 404);

    const url = Deno.env.get("SUPABASE_URL")!;
    const base = Deno.env.get("SUPABASE_PUBLIC_URL") || url;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Projeto publicado? A mesma regra das policies `*_public_read`.
    const { data: projeto, error: erroProjeto } = await admin
      .from("sports_properties")
      .select("id")
      .eq("public_slug", slug)
      .maybeSingle();
    if (erroProjeto) {
      console.error("media-kit: falha ao ler o projeto");
      return json({ error: "erro interno" }, 500);
    }
    const { data: publicado } = projeto
      ? await admin.rpc("is_property_published", { target_property_id: (projeto as { id: string }).id })
      : { data: false };
    if (publicado !== true) return json({ error: "nao_encontrado" }, 404);

    logContexto(req, { user_id: null, organization_id: null, code: "media_kit" });

    const { data: bruto, error } = await admin.rpc("media_kit_arquivos", { _slug: slug });
    if (error) {
      console.error("media-kit: falha ao montar a lista de arquivos");
      return json({ error: "erro interno" }, 500);
    }
    const linhas = lerLinhasDoMediaKit(bruto);

    // Sem o R2 configurado, a página sai só com os arquivos antigos.
    const doR2 = linhas.some((l) => l.object_key);
    const cfg = doR2 ? configDoAmbiente((nome) => Deno.env.get(nome)) : null;
    if (doR2 && !cfg) console.error("media-kit: armazenamento não configurado; arquivos do R2 fora da página");
    const agora = new Date();
    const pagina = await montarMediaKit(
      cfg ? linhas : linhas.filter((l) => !l.object_key),
      (chave) => assinarNaJanela(cfg!, chave, agora),
      (bucket, caminho) => urlPublica(base, bucket, caminho),
    );
    return json(pagina);
  } catch {
    return json({ error: "erro interno" }, 500);
  }
});
