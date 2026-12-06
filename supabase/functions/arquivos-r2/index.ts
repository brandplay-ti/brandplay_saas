// Arquivos no Cloudflare R2 fora da mídia da edição (BP-54.10, 0056,
// ADR-0017): contrato, proposta, patrocinador, oportunidade, entrega,
// checklist, BrandTrack e marca. Mesmo modelo da `midia-r2` (ADR-0015): o
// arquivo vai e volta direto entre o navegador e o R2 por URL pré-assinada;
// esta função confere a permissão, assina e registra o que o R2 guardou.
//
//   POST { acao: "criar", area, recurso_id, nome, mime?, tamanho } → arquivo_id
//   POST { acao: "criar_versao", original_id, versao, nome, mime, tamanho } → arquivo_id da versão (0062)
//   POST { acao: "assinar_partes", arquivo_id, partes }            → URLs de PUT por parte
//   POST { acao: "listar_partes", arquivo_id }                     → partes já no R2 (retomada)
//   POST { acao: "concluir", arquivo_id, partes }                  → fecha o envio, grava o tamanho real
//   POST { acao: "abortar", arquivo_id }                           → descarta o envio em andamento
//   POST { acao: "ler", arquivo_id, baixar?, versao? }             → URL de GET
//   POST { acao: "ler_varios", arquivo_ids, versao? }              → URLs de GET (até 100; só os visíveis e enviados)
//   POST { acao: "excluir", arquivo_id }                           → apaga (o R2 apaga em 30 dias)
//
// Regras:
//   - o usuário vem do JWT; a organização, da linha dona no banco (gatilho);
//   - ler exige ver a linha do arquivo com o token do usuário, e a RLS da
//     0056 só mostra o arquivo a membro que vê a linha dona;
//   - criar, continuar um envio e excluir exigem poder alterar a linha dona
//     (`arquivo_pode_escrever`, com o token do usuário);
//   - o caminho do objeto é o do banco, nunca do corpo;
//   - o tamanho gravado é o do HEAD no R2; acima do limite da área, o objeto
//     é apagado e o envio fica com erro;
//   - leitura sem download é assinada em janela fixa (ADR-0018): a mesma URL
//     na mesma hora, para o navegador reaproveitar a imagem. Com `versao`, sai
//     a versão da foto (0062); sem ela, o original.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.103.3";
import { corsHeaders } from "https://esm.sh/@supabase/supabase-js@2.103.3/cors";
import { erroDeLimite } from "../_shared/limite_plano.ts";
import { logContexto } from "../_shared/observabilidade.ts";
import { configDoAmbiente, urlAssinada, type ConfigS3 } from "../_shared/s3.ts";
import {
  erroNoXml,
  lerPartes,
  lerUploadId,
  PedidoInvalido,
  VALIDADE_ENVIO,
  VALIDADE_SERVIDOR,
  xmlDeConclusao,
} from "../_shared/midia_r2.ts";
import {
  AREAS_COM_VERSOES,
  CACHE_CONTROL_DO_OBJETO,
  cabeNaArea,
  inicioDaJanela,
  lerPedidoDeArquivo,
  MAX_BYTES_DA_VERSAO,
  REGRAS_DA_AREA,
  VALIDADE_DA_JANELA,
  VALIDADE_LEITURA_ARQUIVO,
  validadeRestante,
  type Area,
  type Versao,
} from "../_shared/arquivos_r2.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

class Falha extends Error {
  /** `extra` vai no corpo da resposta (ex.: `hint` e `details` do limite do plano). */
  constructor(readonly status: number, mensagem: string, readonly extra: Record<string, unknown> = {}) {
    super(mensagem);
  }
}

type Arquivo = {
  id: string;
  organization_id: string;
  area: Area;
  resource_id: string;
  file_name: string;
  object_key: string;
  status: string;
  upload_id: string | null;
  versao: "original" | Versao;
};

const COLUNAS = "id, organization_id, area, resource_id, file_name, object_key, status, upload_id, versao";

/** Limite do arquivo: o da área no original, o da versão na versão. */
const limiteDo = (arquivo: Pick<Arquivo, "area" | "versao">) =>
  arquivo.versao === "original" ? REGRAS_DA_AREA[arquivo.area].maxBytes : MAX_BYTES_DA_VERSAO;

/** URL de leitura assinada no início da hora (janela fixa, ADR-0018). */
function urlNaJanela(cfg: ConfigS3, chave: string): Promise<string> {
  return urlAssinada(cfg, {
    metodo: "GET",
    chave,
    query: {},
    expiraEmSegundos: VALIDADE_DA_JANELA,
    publica: true,
    agora: inicioDaJanela(),
  });
}

/** Arquivo visto pela RLS do usuário: sem linha, 404 (não diz se existe em outra organização). */
async function carregarArquivo(usuario: SupabaseClient, id: string): Promise<Arquivo> {
  const { data } = await usuario.from("stored_files").select(COLUNAS).eq("id", id).maybeSingle();
  if (!data) throw new Falha(404, "Arquivo não encontrado.");
  return data as Arquivo;
}

/** A linha dona pode ser alterada pelo usuário do JWT (policies de UPDATE dela). */
async function exigirEscrita(usuario: SupabaseClient, area: Area, recursoId: string) {
  const { data, error } = await usuario.rpc("arquivo_pode_escrever", { _area: area, _resource_id: recursoId });
  if (error || data !== true) throw new Falha(403, "Sem permissão para enviar ou apagar arquivo aqui.");
}

/** Chamada do servidor à API S3, com URL assinada para o endpoint interno. */
async function s3(
  cfg: ConfigS3,
  metodo: "GET" | "POST" | "DELETE" | "HEAD",
  chave: string,
  query: Record<string, string>,
  init: { body?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const url = await urlAssinada(cfg, { metodo, chave, query, expiraEmSegundos: VALIDADE_SERVIDOR, publica: false });
  try {
    return await fetch(url, { method: metodo, body: init.body, headers: init.headers, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new Falha(502, "O armazenamento não respondeu. Tente de novo.");
  }
}

async function abortarNoR2(cfg: ConfigS3, chave: string, uploadId: string) {
  const res = await s3(cfg, "DELETE", chave, { uploadId });
  await res.body?.cancel();
  // 404: o R2 já não tem esse envio (expirado ou abortado antes).
  if (!res.ok && res.status !== 404) throw new Falha(502, "Não foi possível descartar o envio no armazenamento.");
}

function nomeParaDownload(nome: string): string {
  const ascii = nome.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "").trim() || "arquivo";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Não autenticado." }, 401);
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const usuario = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData } = await usuario.auth.getUser();
    const user = userData.user;
    if (!user) return json({ error: "Não autenticado." }, 401);

    const cfg = configDoAmbiente((nome) => Deno.env.get(nome));
    if (!cfg) return json({ error: "Armazenamento de arquivos não configurado neste ambiente." }, 503);

    const pedido = lerPedidoDeArquivo(await req.json().catch(() => null));
    const servidor = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (pedido.acao === "criar" || pedido.acao === "criar_versao") {
      let linha: Record<string, unknown>;
      if (pedido.acao === "criar") {
        await exigirEscrita(usuario, pedido.area, pedido.recursoId);
        linha = { area: pedido.area, resource_id: pedido.recursoId };
      } else {
        // A versão é do original que o usuário vê e pode alterar; área, dono
        // e organização vêm dele, pelo gatilho da 0062.
        const original = await carregarArquivo(usuario, pedido.originalId);
        if (original.versao !== "original" || !AREAS_COM_VERSOES.includes(original.area)) {
          throw new Falha(400, "Este arquivo não tem versões.");
        }
        await exigirEscrita(usuario, original.area, original.resource_id);
        linha = { area: original.area, resource_id: original.resource_id, original_id: original.id, versao: pedido.versao };
      }
      // Organização e chave saem do gatilho, a partir da linha dona.
      const { data: criado, error } = await servidor
        .from("stored_files")
        .insert({
          ...linha,
          file_name: pedido.nome,
          mime_type: pedido.mime,
          declared_size_bytes: pedido.tamanho,
          status: "enviando",
          created_by: user.id,
          object_key: "",
        })
        .select(COLUNAS)
        .single();
      // Limite de armazenamento do plano (0065): a tela explica o bloqueio.
      const limite = erroDeLimite(error);
      if (limite) throw new Falha(409, limite.error, { hint: limite.hint, details: limite.details });
      if (error || !criado) {
        // 23505: a versão já existe para este original.
        throw new Falha(error?.code === "23505" ? 409 : 500, "Não foi possível registrar o arquivo.");
      }
      const arquivo = criado as Arquivo;
      logContexto(req, { user_id: user.id, organization_id: arquivo.organization_id, code: `arquivos_r2_${pedido.acao}` });

      // O R2 devolve no GET o Cache-Control gravado aqui (ADR-0018, item 2).
      const inicio = await s3(cfg, "POST", arquivo.object_key, { uploads: "" }, {
        headers: { "Content-Type": pedido.mime, "Cache-Control": CACHE_CONTROL_DO_OBJETO },
      });
      const uploadId = lerUploadId(await inicio.text());
      if (!inicio.ok || !uploadId) {
        await servidor.from("stored_files").update({ status: "erro" }).eq("id", arquivo.id);
        throw new Falha(502, "O armazenamento recusou o início do envio.");
      }
      await servidor.from("stored_files").update({ upload_id: uploadId }).eq("id", arquivo.id);
      return json({
        arquivo_id: arquivo.id,
        parte_minima_bytes: 5 * 1024 * 1024,
        max_bytes: limiteDo(arquivo),
      });
    }

    if (pedido.acao === "ler_varios") {
      // Mesma regra do `ler`, em lote: só as linhas que a RLS do usuário mostra.
      const { data } = await usuario
        .from("stored_files")
        .select("id, organization_id, object_key")
        .in("id", pedido.arquivoIds)
        .eq("versao", "original")
        .eq("status", "enviado");
      const visiveis = (data ?? []) as Array<{ id: string; organization_id: string; object_key: string }>;
      logContexto(req, { user_id: user.id, organization_id: visiveis[0]?.organization_id ?? null, code: "arquivos_r2_ler_varios" });
      const chaves = new Map(visiveis.map((f) => [f.id, f.object_key]));
      if (pedido.versao && visiveis.length > 0) {
        // Versão pedida, onde houver; o original fica no lugar da que falta.
        const { data: versoes } = await usuario
          .from("stored_files")
          .select("original_id, object_key")
          .in("original_id", [...chaves.keys()])
          .eq("versao", pedido.versao)
          .eq("status", "enviado");
        for (const v of (versoes ?? []) as Array<{ original_id: string; object_key: string }>) {
          if (chaves.has(v.original_id)) chaves.set(v.original_id, v.object_key);
        }
      }
      const urls: Record<string, string> = {};
      for (const [id, chave] of chaves) urls[id] = await urlNaJanela(cfg, chave);
      return json({ urls, expira_em_segundos: validadeRestante() });
    }

    const arquivo = await carregarArquivo(usuario, pedido.arquivoId);

    if (pedido.acao === "ler") {
      if (arquivo.status !== "enviado") throw new Falha(404, "Este arquivo ainda não foi enviado.");
      logContexto(req, { user_id: user.id, organization_id: arquivo.organization_id, code: "arquivos_r2_ler" });
      if (pedido.baixar) {
        const url = await urlAssinada(cfg, {
          metodo: "GET",
          chave: arquivo.object_key,
          query: { "response-content-disposition": nomeParaDownload(arquivo.file_name) },
          expiraEmSegundos: VALIDADE_LEITURA_ARQUIVO,
          publica: true,
        });
        return json({ url, expira_em_segundos: VALIDADE_LEITURA_ARQUIVO });
      }
      let chave = arquivo.object_key;
      if (pedido.versao && arquivo.versao === "original") {
        const { data: versao } = await usuario
          .from("stored_files")
          .select("object_key")
          .eq("original_id", arquivo.id)
          .eq("versao", pedido.versao)
          .eq("status", "enviado")
          .maybeSingle();
        if (versao) chave = (versao as { object_key: string }).object_key;
      }
      return json({ url: await urlNaJanela(cfg, chave), expira_em_segundos: validadeRestante() });
    }

    // As ações abaixo alteram o arquivo: exigem escrita na linha dona.
    await exigirEscrita(usuario, arquivo.area, arquivo.resource_id);
    logContexto(req, { user_id: user.id, organization_id: arquivo.organization_id, code: `arquivos_r2_${pedido.acao}` });

    if (pedido.acao === "excluir") {
      // A chave entra na fila de órfãos (0053) pelo gatilho; o multipart
      // pendente, se houver, é abortado pela limpeza.
      const { error } = await servidor.from("stored_files").delete().eq("id", arquivo.id);
      if (error) throw new Falha(500, "Não foi possível apagar o arquivo.");
      return json({ ok: true });
    }

    if (arquivo.status !== "enviando" || !arquivo.upload_id) throw new Falha(409, "Este envio não está em andamento.");
    const uploadId = arquivo.upload_id;

    if (pedido.acao === "assinar_partes") {
      const partes = await Promise.all(
        pedido.partes.map(async (numero) => ({
          numero,
          url: await urlAssinada(cfg, {
            metodo: "PUT",
            chave: arquivo.object_key,
            query: { partNumber: String(numero), uploadId },
            expiraEmSegundos: VALIDADE_ENVIO,
            publica: true,
          }),
        })),
      );
      return json({ partes, expira_em_segundos: VALIDADE_ENVIO });
    }

    if (pedido.acao === "listar_partes") {
      const partes: Array<{ numero: number; etag: string; tamanho: number }> = [];
      let marcador: number | null = 0;
      // Teto de páginas: 10.000 partes em páginas de 1.000.
      for (let pagina = 0; marcador !== null && pagina < 11; pagina++) {
        const query: Record<string, string> = { uploadId };
        if (marcador > 0) query["part-number-marker"] = String(marcador);
        const res = await s3(cfg, "GET", arquivo.object_key, query);
        const xml = await res.text();
        if (res.status === 404) throw new Falha(409, "O armazenamento já não tem este envio. Comece de novo.");
        if (!res.ok) throw new Falha(502, "Não foi possível ler as partes enviadas.");
        const lida = lerPartes(xml);
        partes.push(...lida.partes);
        marcador = lida.proximoMarcador;
      }
      return json({ partes });
    }

    if (pedido.acao === "concluir") {
      const res = await s3(cfg, "POST", arquivo.object_key, { uploadId }, {
        body: xmlDeConclusao(pedido.partes),
        headers: { "Content-Type": "application/xml" },
      });
      const xml = await res.text();
      const codigo = erroNoXml(xml);
      if (!res.ok || codigo) {
        const doCliente = res.status === 400 || (codigo !== null && /^(InvalidPart|InvalidPartOrder|EntityTooSmall)$/.test(codigo));
        throw new Falha(doCliente ? 409 : 502, `O armazenamento não aceitou concluir o envio${codigo ? ` (${codigo})` : ""}.`);
      }

      const cabeca = await s3(cfg, "HEAD", arquivo.object_key, {});
      await cabeca.body?.cancel();
      const tamanho = Number(cabeca.headers.get("content-length"));
      if (!cabeca.ok || !Number.isSafeInteger(tamanho) || tamanho < 0) {
        throw new Falha(502, "Envio concluído, mas o armazenamento não informou o tamanho. Tente concluir de novo.");
      }

      // O limite vale pelo tamanho real, não pelo declarado ao criar.
      const cabe = arquivo.versao === "original" ? cabeNaArea(arquivo.area, tamanho) : tamanho <= MAX_BYTES_DA_VERSAO;
      if (!cabe) {
        const apagado = await s3(cfg, "DELETE", arquivo.object_key, {});
        await apagado.body?.cancel();
        await servidor.from("stored_files").update({ status: "erro", upload_id: null }).eq("id", arquivo.id);
        throw new Falha(413, `Arquivo acima do limite de ${limiteDo(arquivo) / 1_000_000} MB.`);
      }

      const { error } = await servidor
        .from("stored_files")
        .update({ status: "enviado", size_bytes: tamanho, completed_at: new Date().toISOString(), upload_id: null })
        .eq("id", arquivo.id);
      if (error) throw new Falha(500, "Envio concluído, mas não foi possível registrá-lo.");
      return json({ tamanho_bytes: tamanho });
    }

    // abortar
    await abortarNoR2(cfg, arquivo.object_key, uploadId);
    await servidor.from("stored_files").update({ status: "erro", upload_id: null }).eq("id", arquivo.id);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof PedidoInvalido) return json({ error: e.message }, 400);
    if (e instanceof Falha) return json({ ...e.extra, error: e.message }, e.status);
    return json({ error: "erro interno" }, 500);
  }
});
