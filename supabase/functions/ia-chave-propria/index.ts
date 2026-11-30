// Chave de IA própria cadastrada pelo cliente (BP-7.19, D9a, ADR-0016).
//
//   POST { acao: "testar",  organization_id, fornecedor, chave }
//   POST { acao: "salvar",  organization_id, fornecedor, chave }
//   POST { acao: "remover", organization_id }
//
// Ordem: JWT → usuário do token → com o token dele, confere que é owner/admin
// ativo da organização pedida e que ela não está bloqueada pela cobrança →
// valida → testa a chave no fornecedor (salvar e testar) → cifra → grava com
// service role → audita em `ai_credential_events` → avisa os superadmins.
//
// A chave nunca volta na resposta, na auditoria, no aviso nem no log (só o
// final, `key_hint`). Regras puras em `_shared/ai/chave_propria.ts`.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { ErroDeCifra, finalDaChave } from "../_shared/ai-crypto.ts";
import { avisarSuperadmins, nomeOrganizacao } from "../_shared/ai/alertas.ts";
import {
  avisoAosSuperadmins,
  type EventoDaChave,
  lerPedidoDaChavePropria,
  linhaDoEvento,
  modelosDaChavePropria,
  podeGerirChave,
  respostaDaChaveSalva,
} from "../_shared/ai/chave_propria.ts";
import {
  ErroDeNegocio,
  gravarCredencial,
  lerAtiva,
  type MetadadosCredencial,
  revogarAtivas,
  testarConexao,
} from "../_shared/ai/gestao_de_chave.ts";
import { adminClient, corsHeaders, json } from "../_shared/billing.ts";
import { logContexto } from "../_shared/observabilidade.ts";

/** Owner/admin ativo da organização, e organização com acesso (lido com o token do usuário). */
export async function conferirAcesso(usuario: SupabaseClient, userId: string, orgId: string): Promise<void> {
  const [{ data: vinculo, error: erroVinculo }, { data: bloqueadas, error: erroBloqueio }] = await Promise.all([
    usuario
      .from("organization_members")
      .select("role")
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .eq("status", "ativo")
      .maybeSingle(),
    usuario.rpc("billing_blocked_orgs"),
  ]);
  if (erroVinculo || erroBloqueio) throw new Error("leitura do vínculo falhou");
  if (!vinculo || !podeGerirChave(vinculo.role as string)) {
    throw new ErroDeNegocio("Só owner ou admin da organização gerencia a chave de IA.", 403, "sem_permissao");
  }
  if (Array.isArray(bloqueadas) && (bloqueadas as string[]).includes(orgId)) {
    throw new ErroDeNegocio("Organização sem acesso. Regularize o plano para gerenciar a IA.", 403, "cobranca_bloqueada");
  }
}

async function registrarEAvisar(
  db: SupabaseClient,
  orgId: string,
  userId: string,
  evento: EventoDaChave,
  atual: MetadadosCredencial,
  anterior: MetadadosCredencial | null,
) {
  const { data, error } = await db
    .from("ai_credential_events")
    .insert(linhaDoEvento(orgId, userId, evento, atual, anterior))
    .select("id")
    .single();
  // A chave já está gravada: falha de auditoria não desfaz, mas fica no log.
  if (error) console.error(`[ia-chave-propria] auditoria de ${evento} falhou: ${error.code ?? "?"}`);

  try {
    const nome = await nomeOrganizacao(db, orgId);
    const aviso = avisoAosSuperadmins(evento, nome, atual.provider, atual.key_hint, anterior?.key_hint ?? null);
    await avisarSuperadmins(db, orgId, {
      category: "ia_chave_propria",
      ...aviso,
      action_url: `/admin/ia/clientes/${orgId}`,
      dedupe_key: `ia_chave_propria_${data?.id ?? crypto.randomUUID()}`,
    });
  } catch (e) {
    console.error(`[ia-chave-propria] aviso aos superadmins falhou: ${e instanceof Error ? e.name : "?"}`);
  }
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Não autenticado." }, 401);

    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await usuario.auth.getUser();
    if (userErr || !userData.user) return json({ error: "Não autenticado." }, 401);
    const userId = userData.user.id;

    let corpo: unknown;
    try {
      corpo = await req.json();
    } catch {
      return json({ error: "Corpo inválido." }, 400);
    }

    let acao = "?";
    try {
      const pedido = lerPedidoDaChavePropria(corpo);
      acao = pedido.acao;
      await conferirAcesso(usuario, userId, pedido.organizationId);
      logContexto(req, { user_id: userId, organization_id: pedido.organizationId, code: `ia_chave_propria_${acao}` });

      const db = adminClient();
      const orgId = pedido.organizationId;

      if (pedido.acao === "testar") {
        await testarConexao(pedido.fornecedor, pedido.chave, modelosDaChavePropria(pedido.fornecedor));
        return json({ ok: true, fornecedor: pedido.fornecedor, final_da_chave: finalDaChave(pedido.chave) });
      }

      if (pedido.acao === "salvar") {
        // Chave que não funciona não é gravada.
        await testarConexao(pedido.fornecedor, pedido.chave, modelosDaChavePropria(pedido.fornecedor));
        const anterior = await lerAtiva(db, orgId);
        if (anterior) await revogarAtivas(db, orgId, userId, "troca");
        const atual = await gravarCredencial(
          db,
          userId,
          orgId,
          pedido.fornecedor,
          pedido.chave,
          modelosDaChavePropria(pedido.fornecedor),
        );
        await registrarEAvisar(db, orgId, userId, anterior ? "trocada" : "cadastrada", atual, anterior);
        return json(respostaDaChaveSalva(atual));
      }

      // remover
      const anterior = await lerAtiva(db, orgId);
      if (!anterior) throw new ErroDeNegocio("A organização não tem chave própria em uso.", 404, "sem_chave");
      await revogarAtivas(db, orgId, userId, "cliente");
      await registrarEAvisar(db, orgId, userId, "removida", anterior, null);
      return json({ existe: false });
    } catch (e) {
      if (e instanceof ErroDeNegocio) return json({ error: e.message, code: e.code }, e.status);
      if (e instanceof ErroDeCifra) {
        console.error(`[ia-chave-propria] ${acao} falhou (cifra): ${e.codigo}`);
        return json({ error: "Não foi possível proteger a chave. Avise o suporte." }, 500);
      }
      // Só o nome do erro: a mensagem de uma falha inesperada não vai ao log
      // para não arriscar ecoar o corpo do pedido.
      console.error(`[ia-chave-propria] ${acao} falhou: ${e instanceof Error ? e.name : "?"}`);
      return json({ error: "Não foi possível concluir a operação. Tente de novo em instantes." }, 500);
    }
  });
}
