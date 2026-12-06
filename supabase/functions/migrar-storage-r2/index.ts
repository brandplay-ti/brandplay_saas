// Migração dos arquivos do Supabase Storage para o R2 (BP-54.15, 0064,
// ADR-0017). Runbook: docs/runbooks/migracao-storage-r2.md.
//
//   POST { "acao": "inventariar" | "copiar" | "relatorio" | "reabrir" }
//   Authorization: Bearer <storage_r2_migracao_config.token>
//
// Sem usuário: quem chama é o operador, pelo `supabase/tools/migrar-storage-r2.mjs`,
// com o token que a 0064 gerou no banco. Nunca recebe caminho, bucket ou dono
// do corpo: só copia os itens que o inventário do banco listou.
//
// `copiar` trabalha até ~100 segundos e devolve quantos itens restam; o script
// chama de novo até acabar. Um arquivo grande pode passar de uma chamada: as
// partes já copiadas ficam gravadas no item e a cópia continua de onde parou.
// Rode uma execução por vez.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.103.3";
import { logContexto } from "../_shared/observabilidade.ts";
import { configDoAmbiente, urlAssinada, type ConfigS3 } from "../_shared/s3.ts";
import { lerBearer, tokenConfere } from "../_shared/limpeza_r2.ts";
import { erroNoXml, lerUploadId, VALIDADE_SERVIDOR, xmlDeConclusao } from "../_shared/midia_r2.ts";
import {
  caminhoNoStorage,
  erroCurto,
  etagConfere,
  lerPartesDoItem,
  MAX_TENTATIVAS,
  md5,
  mimeValido,
  nomeDaVersao,
  nomeDoArquivo,
  ORCAMENTO_MS,
  type ParteCopiada,
  planoDePartes,
  precisaDeVersoes,
  situacaoAposFalha,
  urlDaVersao,
  usaMultipart,
  type VersaoDaFoto,
} from "../_shared/migracao_storage.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Item = {
  id: string;
  bucket: string;
  caminho: string;
  area: string | null;
  resource_id: string | null;
  situacao: string;
  tamanho_bytes: number | null;
  mime_type: string | null;
  criado_por: string | null;
  stored_file_id: string | null;
  partes: unknown;
  tentativas: number;
};

type Arquivo = { id: string; object_key: string; status: string; upload_id: string | null };

class Falha extends Error {}
class SemTempo extends Error {}

type Contexto = {
  db: SupabaseClient;
  cfg: ConfigS3;
  supabaseUrl: string;
  serviceKey: string;
  prazo: number;
  /** Já fez algum trabalho nesta chamada? O prazo só interrompe depois disso. */
  avancou: boolean;
};

// ─── R2 ─────────────────────────────────────────────────────────────────────
async function r2(
  cfg: ConfigS3,
  metodo: "PUT" | "POST" | "HEAD" | "DELETE",
  chave: string,
  query: Record<string, string> = {},
  init: { body?: Uint8Array | string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const url = await urlAssinada(cfg, { metodo, chave, query, expiraEmSegundos: VALIDADE_SERVIDOR, publica: false });
  try {
    return await fetch(url, { method: metodo, body: init.body, headers: init.headers, signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new Falha("O R2 não respondeu.");
  }
}

async function tamanhoNoR2(cfg: ConfigS3, chave: string): Promise<number> {
  const res = await r2(cfg, "HEAD", chave);
  await res.body?.cancel();
  const tamanho = Number(res.headers.get("content-length"));
  if (!res.ok || !Number.isSafeInteger(tamanho) || tamanho < 0) throw new Falha(`HEAD no R2 falhou (${res.status}).`);
  return tamanho;
}

/** PUT de um pedaço (objeto inteiro ou parte), conferindo o ETag com o MD5. */
async function enviarPedaco(
  ctx: Contexto,
  chave: string,
  bytes: Uint8Array,
  query: Record<string, string>,
  mime?: string,
): Promise<string> {
  const esperado = md5(bytes);
  const res = await r2(ctx.cfg, "PUT", chave, query, {
    body: bytes,
    headers: mime ? { "Content-Type": mime } : {},
  });
  await res.body?.cancel();
  if (!res.ok) throw new Falha(`O R2 recusou o envio (${res.status}).`);
  const etag = res.headers.get("etag");
  if (!etagConfere(etag, esperado)) throw new Falha("O MD5 do que chegou ao R2 não confere com o do Storage.");
  return etag!.replace(/"/g, "");
}

// ─── Storage ────────────────────────────────────────────────────────────────
async function lerDoStorage(ctx: Contexto, item: Item, faixa?: { inicio: number; fim: number }): Promise<Uint8Array> {
  const url = `${ctx.supabaseUrl}/storage/v1/object/authenticated/${caminhoNoStorage(item.bucket, item.caminho)}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${ctx.serviceKey}`, apikey: ctx.serviceKey };
  if (faixa) headers.Range = `bytes=${faixa.inicio}-${faixa.fim}`;
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new Falha("O Storage não respondeu.");
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Falha(`O Storage não entregou o arquivo (${res.status}).`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const esperado = faixa ? faixa.fim - faixa.inicio + 1 : item.tamanho_bytes;
  if (esperado !== null && bytes.length !== esperado) {
    throw new Falha(`O Storage entregou ${bytes.length} bytes, e não ${esperado}.`);
  }
  return bytes;
}

// ─── Banco ──────────────────────────────────────────────────────────────────
async function atualizarItem(ctx: Contexto, id: string, campos: Record<string, unknown>) {
  const { error } = await ctx.db.from("storage_r2_migracao").update(campos).eq("id", id);
  if (error) throw new Error("Falha ao gravar o item da migração.");
}

async function criarArquivo(ctx: Contexto, item: Item, mime: string): Promise<string> {
  const { data, error } = await ctx.db
    .from("stored_files")
    .insert({
      area: item.area,
      resource_id: item.resource_id,
      file_name: nomeDoArquivo(item.caminho),
      mime_type: mime,
      declared_size_bytes: item.tamanho_bytes,
      status: "enviando",
      created_by: item.criado_por,
      object_key: "", // montada pelo gatilho da 0056
    })
    .select("id")
    .single();
  if (error || !data) throw new Falha("Não foi possível registrar o arquivo no banco.");
  await atualizarItem(ctx, item.id, { stored_file_id: data.id, situacao: "copiando", partes: [] });
  return data.id;
}

async function lerArquivo(ctx: Contexto, id: string): Promise<Arquivo> {
  const { data, error } = await ctx.db
    .from("stored_files")
    .select("id, object_key, status, upload_id")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Falha ao ler o arquivo.");
  if (!data) throw new Falha("O arquivo do item sumiu do banco.");
  return data as Arquivo;
}

// ─── Cópia ──────────────────────────────────────────────────────────────────
// Cada chamada faz pelo menos uma parte (ou versão), mesmo com o prazo
// vencido: senão um arquivo grande nunca andaria.
function semTempo(ctx: Contexto) {
  if (ctx.avancou && Date.now() > ctx.prazo) throw new SemTempo();
}

async function copiarOriginal(ctx: Contexto, item: Item, arquivo: Arquivo, mime: string) {
  const tamanho = item.tamanho_bytes!;
  if (!usaMultipart(tamanho)) {
    const bytes = await lerDoStorage(ctx, item);
    await enviarPedaco(ctx, arquivo.object_key, bytes, {}, mime);
  } else {
    let uploadId = arquivo.upload_id;
    let feitas = lerPartesDoItem(item.partes);
    if (!uploadId) {
      const res = await r2(ctx.cfg, "POST", arquivo.object_key, { uploads: "" }, { headers: { "Content-Type": mime } });
      uploadId = lerUploadId(await res.text());
      if (!res.ok || !uploadId) throw new Falha("O R2 recusou o início do multipart.");
      const { error } = await ctx.db.from("stored_files").update({ upload_id: uploadId }).eq("id", arquivo.id);
      if (error) throw new Error("Falha ao gravar o multipart.");
      feitas = [];
      await atualizarItem(ctx, item.id, { partes: [] });
    }
    for (const parte of planoDePartes(tamanho)) {
      if (feitas.some((p) => p.numero === parte.numero)) continue;
      semTempo(ctx);
      const bytes = await lerDoStorage(ctx, item, parte);
      const etag = await enviarPedaco(ctx, arquivo.object_key, bytes, { partNumber: String(parte.numero), uploadId });
      feitas = [...feitas, { numero: parte.numero, etag, bytes: bytes.length } satisfies ParteCopiada];
      await atualizarItem(ctx, item.id, { partes: feitas });
      ctx.avancou = true;
    }
    const res = await r2(ctx.cfg, "POST", arquivo.object_key, { uploadId }, {
      body: xmlDeConclusao(feitas.map((p) => ({ numero: p.numero, etag: p.etag }))),
      headers: { "Content-Type": "application/xml" },
    });
    const xml = await res.text();
    const codigo = erroNoXml(xml);
    if (!res.ok || codigo) {
      // NoSuchUpload: o multipart expirou no R2; recomeça do zero na próxima vez.
      if (codigo === "NoSuchUpload") {
        await ctx.db.from("stored_files").update({ upload_id: null }).eq("id", arquivo.id);
        await atualizarItem(ctx, item.id, { partes: [] });
      }
      throw new Falha(`O R2 não aceitou concluir o multipart${codigo ? ` (${codigo})` : ""}.`);
    }
  }

  const noR2 = await tamanhoNoR2(ctx.cfg, arquivo.object_key);
  if (noR2 !== tamanho) throw new Falha(`O R2 tem ${noR2} bytes, e o Storage ${tamanho}.`);
  const { error } = await ctx.db
    .from("stored_files")
    .update({ status: "enviado", size_bytes: noR2, completed_at: new Date().toISOString(), upload_id: null })
    .eq("id", arquivo.id);
  if (error) throw new Error("Falha ao marcar o arquivo como enviado.");
}

/** Versões `miniatura` e `exibicao` da foto, pelo imgproxy do Storage. */
async function criarVersoes(ctx: Contexto, item: Item, originalId: string) {
  const { data: existentes, error } = await ctx.db
    .from("stored_files")
    .select("id, versao, status")
    .eq("original_id", originalId);
  if (error) throw new Error("Falha ao ler as versões.");

  for (const versao of ["miniatura", "exibicao"] as VersaoDaFoto[]) {
    const atual = (existentes ?? []).find((v: { versao: string }) => v.versao === versao) as
      | { id: string; status: string }
      | undefined;
    if (atual?.status === "enviado") continue;
    semTempo(ctx);
    // Versão que parou no meio: começa de novo.
    if (atual) await ctx.db.from("stored_files").delete().eq("id", atual.id);

    let res: Response;
    try {
      res = await fetch(urlDaVersao(ctx.supabaseUrl, item.bucket, item.caminho, versao), {
        headers: { Authorization: `Bearer ${ctx.serviceKey}`, apikey: ctx.serviceKey, Accept: "image/webp,image/jpeg" },
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new Falha("O Storage não respondeu ao gerar a versão.");
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Falha(`O Storage não gerou a versão ${versao} (${res.status}).`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const mime = mimeValido(res.headers.get("content-type"));
    if (!mime.startsWith("image/")) throw new Falha(`A versão ${versao} não é imagem.`);

    const { data: nova, error: erroNovo } = await ctx.db
      .from("stored_files")
      .insert({
        area: item.area,
        resource_id: item.resource_id,
        original_id: originalId,
        versao,
        file_name: nomeDaVersao(versao, item.caminho, mime),
        mime_type: mime,
        declared_size_bytes: bytes.length,
        status: "enviando",
        created_by: item.criado_por,
        object_key: "",
      })
      .select("id, object_key")
      .single();
    if (erroNovo || !nova) throw new Falha("Não foi possível registrar a versão.");
    await enviarPedaco(ctx, nova.object_key, bytes, {}, mime);
    const tamanho = await tamanhoNoR2(ctx.cfg, nova.object_key);
    const { error: erroFim } = await ctx.db
      .from("stored_files")
      .update({ status: "enviado", size_bytes: tamanho, completed_at: new Date().toISOString() })
      .eq("id", nova.id);
    if (erroFim) throw new Error("Falha ao marcar a versão como enviada.");
    ctx.avancou = true;
  }
}

async function migrarItem(ctx: Contexto, item: Item): Promise<"migrado" | "descartado"> {
  if (item.area === null || item.resource_id === null) throw new Falha("Item sem área ou dono.");
  if (item.tamanho_bytes === null) throw new Falha("O Storage não informou o tamanho do arquivo.");
  const mime = mimeValido(item.mime_type);

  const arquivoId = item.stored_file_id ?? await criarArquivo(ctx, item, mime);
  const arquivo = await lerArquivo(ctx, arquivoId);
  if (arquivo.status !== "enviado") await copiarOriginal(ctx, item, arquivo, mime);
  if (precisaDeVersoes(item.area, mime)) await criarVersoes(ctx, item, arquivoId);

  const { data, error } = await ctx.db.rpc("storage_r2_migracao_concluir", { _item: item.id });
  if (error) throw new Falha(`O banco não aceitou trocar a referência (${error.code ?? "erro"}).`);
  ctx.avancou = true;
  return data === "descartado" ? "descartado" : "migrado";
}

async function copiar(ctx: Contexto) {
  const resultado = { migrado: 0, descartado: 0, erro: 0, continua: false };
  const vistos = new Set<string>();
  while (!ctx.avancou || Date.now() < ctx.prazo) {
    const { data, error } = await ctx.db
      .from("storage_r2_migracao")
      .select("id, bucket, caminho, area, resource_id, situacao, tamanho_bytes, mime_type, criado_por, stored_file_id, partes, tentativas")
      .in("situacao", ["copiando", "pendente"])
      .lt("tentativas", MAX_TENTATIVAS)
      .order("situacao") // `copiando` antes: termina o que começou
      .order("created_at")
      .limit(20);
    if (error) throw new Error("Falha ao ler a fila da migração.");
    const fila = ((data ?? []) as Item[]).filter((i) => !vistos.has(i.id));
    if (fila.length === 0) break;

    for (const item of fila) {
      vistos.add(item.id);
      try {
        resultado[await migrarItem(ctx, item)]++;
      } catch (e) {
        if (e instanceof SemTempo) {
          resultado.continua = true;
          return resultado;
        }
        // Lê o arquivo de novo: pode ter sido criado nesta tentativa.
        const { data: atual } = await ctx.db
          .from("storage_r2_migracao")
          .select("stored_file_id")
          .eq("id", item.id)
          .maybeSingle();
        const tentativas = item.tentativas + 1;
        const situacao = situacaoAposFalha(tentativas, Boolean(atual?.stored_file_id));
        if (situacao === "erro" && atual?.stored_file_id) {
          // Desistiu: a cópia incompleta sai (a chave e o multipart vão para a
          // fila de órfãos da 0053) e `reabrir` começa do zero.
          await ctx.db.from("stored_files").delete().eq("id", atual.stored_file_id).neq("status", "enviado");
        }
        await atualizarItem(ctx, item.id, {
          tentativas,
          ultimo_erro: erroCurto(e),
          situacao,
          ...(situacao === "erro" ? { partes: [] } : {}),
        });
        resultado.erro++;
        ctx.avancou = true;
      }
      if (Date.now() > ctx.prazo) {
        resultado.continua = true;
        break;
      }
    }
  }
  return resultado;
}

async function restantes(db: SupabaseClient): Promise<number> {
  const { count, error } = await db
    .from("storage_r2_migracao")
    .select("id", { count: "exact", head: true })
    .in("situacao", ["copiando", "pendente"])
    .lt("tentativas", MAX_TENTATIVAS);
  if (error) throw new Error("Falha ao contar a fila.");
  return count ?? 0;
}

async function relatorio(db: SupabaseClient) {
  const { data, error } = await db
    .from("storage_r2_migracao")
    .select("situacao, tamanho_bytes");
  if (error) throw new Error("Falha ao ler o relatório.");
  const porSituacao: Record<string, { itens: number; bytes: number }> = {};
  for (const l of (data ?? []) as Array<{ situacao: string; tamanho_bytes: number | null }>) {
    const s = (porSituacao[l.situacao] ??= { itens: 0, bytes: 0 });
    s.itens++;
    s.bytes += l.tamanho_bytes ?? 0;
  }
  const { data: pendencias, error: erroLista } = await db
    .from("storage_r2_migracao")
    .select("id, bucket, caminho, situacao, area, resource_id, referencias, tentativas, ultimo_erro, tamanho_bytes")
    .not("situacao", "in", "(migrado,descartado)")
    .order("situacao")
    .order("bucket")
    .order("caminho")
    .limit(1000);
  if (erroLista) throw new Error("Falha ao ler as pendências.");
  return { por_situacao: porSituacao, pendencias: pendencias ?? [] };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: config } = await db.from("storage_r2_migracao_config").select("token").eq("id", true).maybeSingle();
  if (!tokenConfere(lerBearer(req.headers.get("Authorization")), (config as { token: string } | null)?.token ?? null)) {
    return json({ error: "Não autenticado." }, 401);
  }

  const corpo = await req.json().catch(() => null) as { acao?: unknown } | null;
  const acao = corpo?.acao;
  logContexto(req, { code: `migrar_storage_r2_${typeof acao === "string" ? acao : "invalida"}` });

  try {
    if (acao === "inventariar") {
      const { data, error } = await db.rpc("storage_r2_migracao_inventariar");
      if (error) return json({ error: "O inventário falhou." }, 500);
      return json({ por_situacao: data });
    }
    if (acao === "relatorio") return json(await relatorio(db));
    if (acao === "reabrir") {
      const { data, error } = await db.rpc("storage_r2_migracao_reabrir");
      if (error) return json({ error: "Não foi possível reabrir os itens." }, 500);
      return json({ reabertos: data });
    }
    if (acao === "copiar") {
      const cfg = configDoAmbiente((k) => Deno.env.get(k));
      if (!cfg) return json({ error: "Armazenamento R2 não configurado." }, 503);
      const resultado = await copiar({ db, cfg, supabaseUrl, serviceKey, prazo: Date.now() + ORCAMENTO_MS, avancou: false });
      return json({ ...resultado, restantes: await restantes(db) });
    }
    return json({ error: "Ação inválida." }, 400);
  } catch (e) {
    return json({ error: erroCurto(e) }, 500);
  }
});
