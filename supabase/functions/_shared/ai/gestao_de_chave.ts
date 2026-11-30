// Gestão de credenciais de IA: validar, testar no fornecedor, cifrar, gravar e
// revogar. Usada pela `admin-ai` (superadmin, ADR-0010) e pela
// `ia-chave-propria` (owner/admin da organização, BP-7.19, ADR-0016).
//
// A chave nunca sai daqui inteira: a resposta e a auditoria levam só o
// `key_hint` e os metadados.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { cifrarChave } from "../ai-crypto.ts";
import { chamarAnthropic } from "./anthropic.ts";
import { ErroDeIA } from "./erros.ts";
import { chamarOpenAICompat } from "./openai.ts";
import { FORNECEDORES, type Fornecedor, type PedidoDeIA } from "./tipos.ts";

/** Erro que vira resposta ao usuário com a mensagem dele (nunca a do fornecedor). */
export class ErroDeNegocio extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export interface ModelosInformados {
  rapido: string;
  padrao: string;
  visao: string | null;
}

/** Por que uma chave saiu de uso (`ai_credentials.revoked_origin`, 0051). */
export type OrigemDaRevogacao = "cliente" | "suporte" | "troca";

/** Metadados da credencial: nunca a cifra nem a chave. */
export interface MetadadosCredencial {
  id: string;
  organization_id: string | null;
  provider: Fornecedor;
  model_rapido: string;
  model_padrao: string;
  model_visao: string | null;
  key_hint: string;
  status: string;
  last_validated_at: string | null;
  last_error: string | null;
}

export function parseFornecedor(valor: unknown): Fornecedor {
  const p = typeof valor === "string" ? valor.trim() : "";
  if (!(FORNECEDORES as readonly string[]).includes(p)) {
    throw new ErroDeNegocio("Fornecedor inválido. Use openai, gemini ou anthropic.", 400);
  }
  return p as Fornecedor;
}

export function parseChaveApi(valor: unknown): string {
  const chave = typeof valor === "string" ? valor.trim() : "";
  if (chave.length < 12) {
    throw new ErroDeNegocio("Chave de API inválida ou curta demais.", 400);
  }
  return chave;
}

function pedidoDeTeste(): PedidoDeIA {
  return {
    funcionalidade: "admin_ai_teste",
    nivel: "rapido",
    sistema: "Responda com uma única palavra em português.",
    mensagens: [{ papel: "usuario", conteudo: "Diga: ok" }],
    maxTokens: 32,
  };
}

/** Chamada mínima ao fornecedor; não grava nada. */
export async function testarConexao(
  fornecedor: Fornecedor,
  chave: string,
  modelos: ModelosInformados,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const pedido = pedidoDeTeste();
  const modelo = modelos.rapido;
  try {
    if (fornecedor === "anthropic") {
      await chamarAnthropic({ fornecedor, chave, modelo, pedido, fetch: fetchImpl, timeoutMs: 45_000 });
    } else {
      await chamarOpenAICompat({ fornecedor, chave, modelo, pedido, fetch: fetchImpl, timeoutMs: 45_000 });
    }
  } catch (e) {
    if (e instanceof ErroDeIA) {
      throw new ErroDeNegocio(`Teste de conexão falhou: ${e.mensagemAoUsuario}`, 400, e.codigo);
    }
    throw e;
  }
}

export function metadadosDeLinha(row: Record<string, unknown>): MetadadosCredencial {
  return {
    id: String(row.id),
    organization_id: row.organization_id == null ? null : String(row.organization_id),
    provider: row.provider as Fornecedor,
    model_rapido: String(row.model_rapido),
    model_padrao: String(row.model_padrao),
    model_visao: row.model_visao == null ? null : String(row.model_visao),
    key_hint: String(row.key_hint),
    status: String(row.status),
    last_validated_at: row.last_validated_at == null ? null : String(row.last_validated_at),
    last_error: row.last_error == null ? null : String(row.last_error),
  };
}

/** Credencial ativa da organização (ou a padrão, com `orgId` nulo). */
export async function lerAtiva(db: SupabaseClient, orgId: string | null): Promise<MetadadosCredencial | null> {
  let q = db.from("ai_credentials").select("*").eq("status", "ativa");
  if (orgId === null) q = q.is("organization_id", null);
  else q = q.eq("organization_id", orgId);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(`ai_credentials: ${error.message}`);
  return data ? metadadosDeLinha(data as Record<string, unknown>) : null;
}

/** Tira de uso a(s) credencial(is) ativa(s), registrando quem e por quê. */
export async function revogarAtivas(
  db: SupabaseClient,
  orgId: string | null,
  por: string,
  origem: OrigemDaRevogacao,
) {
  let q = db
    .from("ai_credentials")
    .update({ status: "revogada", revoked_at: new Date().toISOString(), revoked_by: por, revoked_origin: origem })
    .eq("status", "ativa");
  if (orgId === null) q = q.is("organization_id", null);
  else q = q.eq("organization_id", orgId);
  const { error } = await q;
  if (error) throw new Error(`ai_credentials (revogar): ${error.message}`);
}

/** Cifra com `AI_KEYS_MASTER_KEY` e grava a credencial como ativa. */
export async function gravarCredencial(
  db: SupabaseClient,
  por: string,
  orgId: string | null,
  fornecedor: Fornecedor,
  chave: string,
  modelos: ModelosInformados,
): Promise<MetadadosCredencial> {
  const cifrada = await cifrarChave(chave, orgId);
  const agora = new Date().toISOString();
  const { data, error } = await db
    .from("ai_credentials")
    .insert({
      organization_id: orgId,
      provider: fornecedor,
      key_ciphertext: cifrada.ciphertext,
      key_iv: cifrada.iv,
      key_version: cifrada.version,
      key_hint: cifrada.hint,
      model_rapido: modelos.rapido,
      model_padrao: modelos.padrao,
      model_visao: modelos.visao,
      status: "ativa",
      last_validated_at: agora,
      last_error: null,
      last_error_at: null,
      created_by: por,
    })
    .select("*")
    .single();
  if (error) throw new Error(`ai_credentials (insert): ${error.message}`);
  return metadadosDeLinha(data as Record<string, unknown>);
}
