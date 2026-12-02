// Limpeza dos objetos órfãos no Cloudflare R2 (BP-7.20, 0053, ADR-0015).
//
//   POST {}   Authorization: Bearer <r2_limpeza_config.token>
//
// Quem chama é o job `limpar-r2-orfaos` do pg_cron, pelo pg_net, na rede
// interna do Compose. Não há usuário: a função se autentica pelo token que a
// 0053 gerou no banco e só faz uma coisa, que é a mesma a cada chamada:
//
//   1. lê da fila `r2_orphan_objects` o que passou da carência (30 dias);
//   2. se alguma linha de `edition_media_objects` ou de `stored_files` (0056)
//      voltou a apontar para a mesma chave (restauração de backup), cancela
//      o item;
//   3. senão, aborta o multipart pendente (se houver) e apaga o objeto no R2;
//   4. grava o resultado no item (apagado, cancelado ou erro com tentativas).
//
// Nunca recebe chave de objeto do corpo: só apaga o que está na fila, e só
// chaves no formato montado pela 0049.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.103.3";
import { logContexto } from "../_shared/observabilidade.ts";
import { configDoAmbiente, urlAssinada, type ConfigS3 } from "../_shared/s3.ts";
import { VALIDADE_SERVIDOR } from "../_shared/midia_r2.ts";
import {
  decidir,
  erroDaRemocao,
  type ItemDaFila,
  lerBearer,
  LOTE,
  MAX_TENTATIVAS,
  remocaoConcluida,
  tokenConfere,
} from "../_shared/limpeza_r2.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function deleteNoR2(cfg: ConfigS3, chave: string, query: Record<string, string>): Promise<number> {
  const url = await urlAssinada(cfg, { metodo: "DELETE", chave, query, expiraEmSegundos: VALIDADE_SERVIDOR, publica: false });
  try {
    const res = await fetch(url, { method: "DELETE", signal: AbortSignal.timeout(30_000) });
    await res.body?.cancel();
    return res.status;
  } catch {
    return 0; // sem resposta: conta como tentativa com erro
  }
}

async function marcar(admin: SupabaseClient, id: string, campos: Record<string, unknown>) {
  const { error } = await admin.from("r2_orphan_objects").update(campos).eq("id", id);
  if (error) throw new Error("falha ao gravar o resultado na fila");
}

async function processar(admin: SupabaseClient, cfg: ConfigS3, item: ItemDaFila): Promise<"apagado" | "cancelado" | "erro"> {
  // A chave pode ser de um objeto da mídia da edição (0049) ou de um arquivo
  // das demais áreas (0056).
  const [midia, arquivo] = await Promise.all(
    ["edition_media_objects", "stored_files"].map((tabela) =>
      admin.from(tabela).select("id").eq("object_key", item.object_key).limit(1)
    ),
  );
  if (midia.error || arquivo.error) throw new Error("falha ao conferir a chave no banco");

  const decisao = decidir(item, (midia.data?.length ?? 0) + (arquivo.data?.length ?? 0) > 0);
  if (decisao.acao === "cancelar") {
    await marcar(admin, item.id, { cancelled_at: new Date().toISOString(), last_error: decisao.motivo });
    return "cancelado";
  }
  if (decisao.acao === "recusar") {
    await marcar(admin, item.id, { attempts: MAX_TENTATIVAS, last_error: decisao.motivo });
    return "erro";
  }

  if (item.upload_id) {
    const status = await deleteNoR2(cfg, item.object_key, { uploadId: item.upload_id });
    if (!remocaoConcluida(status)) {
      await marcar(admin, item.id, { attempts: item.attempts + 1, last_error: erroDaRemocao("abortar", status) });
      return "erro";
    }
  }
  const status = await deleteNoR2(cfg, item.object_key, {});
  if (!remocaoConcluida(status)) {
    await marcar(admin, item.id, { attempts: item.attempts + 1, last_error: erroDaRemocao("apagar", status) });
    return "erro";
  }
  await marcar(admin, item.id, { purged_at: new Date().toISOString(), last_error: null });
  return "apagado";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: config } = await admin.from("r2_limpeza_config").select("token").eq("id", true).maybeSingle();
  if (!tokenConfere(lerBearer(req.headers.get("Authorization")), (config as { token: string } | null)?.token ?? null)) {
    return json({ error: "Não autenticado." }, 401);
  }
  logContexto(req, { code: "limpar_r2_orfaos" });

  const cfg = configDoAmbiente((k) => Deno.env.get(k));
  if (!cfg) return json({ error: "Armazenamento de mídia não configurado." }, 503);

  const { data: fila, error } = await admin
    .from("r2_orphan_objects")
    .select("id, object_key, upload_id, attempts")
    .is("purged_at", null)
    .is("cancelled_at", null)
    .lte("purge_after", new Date().toISOString())
    .lt("attempts", MAX_TENTATIVAS)
    .order("purge_after")
    .limit(LOTE);
  if (error) return json({ error: "Falha ao ler a fila." }, 500);

  const resultado = { apagado: 0, cancelado: 0, erro: 0 };
  try {
    for (const item of (fila ?? []) as ItemDaFila[]) {
      resultado[await processar(admin, cfg, item)]++;
    }
  } catch {
    return json({ error: "Falha ao gravar o resultado.", ...resultado }, 500);
  }
  return json(resultado);
});
