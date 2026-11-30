// Chave de IA própria cadastrada pelo cliente (BP-7.19, D9a, ADR-0016): regras
// puras da Edge Function `ia-chave-propria`, testadas sem rede nem banco.
//
//   POST { acao: "testar",  organization_id, fornecedor, chave }  → ok + final da chave
//   POST { acao: "salvar",  organization_id, fornecedor, chave }  → testa, cifra e grava
//   POST { acao: "remover", organization_id }                     → tira a chave de uso
//
// O `organization_id` do corpo só escolhe entre as organizações do usuário: a
// função confere, com o token dele, que é owner/admin ativo dela e que ela não
// está bloqueada pela cobrança. Nunca é aceito sem essa conferência.

import { ErroDeNegocio, type MetadadosCredencial, type ModelosInformados, parseChaveApi, parseFornecedor } from "./gestao_de_chave.ts";
import { MODELOS_PADRAO } from "./modelos.ts";
import type { Fornecedor } from "./tipos.ts";

export type AcaoDaChavePropria = "testar" | "salvar" | "remover";
const ACOES: readonly AcaoDaChavePropria[] = ["testar", "salvar", "remover"];

export type PedidoDaChavePropria =
  | { acao: "testar" | "salvar"; organizationId: string; fornecedor: Fornecedor; chave: string }
  | { acao: "remover"; organizationId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Valida o corpo. Lança `ErroDeNegocio` (400) com mensagem para a tela. */
export function lerPedidoDaChavePropria(corpo: unknown): PedidoDaChavePropria {
  if (!corpo || typeof corpo !== "object") throw new ErroDeNegocio("Corpo inválido.", 400);
  const c = corpo as Record<string, unknown>;
  const acao = c.acao;
  if (typeof acao !== "string" || !(ACOES as readonly string[]).includes(acao)) {
    throw new ErroDeNegocio("Ação inválida.", 400);
  }
  const organizationId = typeof c.organization_id === "string" ? c.organization_id.trim() : "";
  if (!UUID.test(organizationId)) throw new ErroDeNegocio("Informe a organização.", 400);

  if (acao === "remover") return { acao, organizationId };
  return {
    acao: acao as "testar" | "salvar",
    organizationId,
    fornecedor: parseFornecedor(c.fornecedor),
    chave: parseChaveApi(c.chave),
  };
}

/** Só owner e admin da organização gerem a chave própria (D9a). */
export function podeGerirChave(papel: string | null | undefined): boolean {
  return papel === "owner" || papel === "admin";
}

/**
 * A chave do cliente usa os modelos padrão do fornecedor, os mesmos da
 * plataforma (decisão da BP-7.19: o cliente escolhe só fornecedor e chave).
 */
export function modelosDaChavePropria(fornecedor: Fornecedor): ModelosInformados {
  const m = MODELOS_PADRAO[fornecedor];
  return { rapido: m.rapido, padrao: m.padrao, visao: m.visao };
}

export type EventoDaChave = "cadastrada" | "trocada" | "removida";

/** Linha de `ai_credential_events` (0051): nunca a chave, só o final. */
export function linhaDoEvento(
  organizationId: string,
  atorId: string,
  evento: EventoDaChave,
  atual: Pick<MetadadosCredencial, "provider" | "key_hint">,
  anterior: Pick<MetadadosCredencial, "key_hint"> | null,
) {
  return {
    organization_id: organizationId,
    actor_id: atorId,
    action: evento,
    provider: atual.provider,
    key_hint: atual.key_hint,
    previous_key_hint: evento === "trocada" ? (anterior?.key_hint ?? null) : null,
  };
}

const NOME_DO_FORNECEDOR: Record<Fornecedor, string> = {
  openai: "OpenAI",
  gemini: "Google Gemini",
  anthropic: "Anthropic",
};

/** Aviso in-app aos superadmins (D9a): o que mudou, sem a chave. */
export function avisoAosSuperadmins(
  evento: EventoDaChave,
  nomeDaOrganizacao: string,
  fornecedor: Fornecedor,
  finalDaChave: string,
  finalAnterior: string | null,
): { title: string; description: string } {
  const quem = `${nomeDaOrganizacao} (${NOME_DO_FORNECEDOR[fornecedor]}, ••••${finalDaChave})`;
  switch (evento) {
    case "cadastrada":
      return {
        title: `Chave de IA própria cadastrada — ${nomeDaOrganizacao}`,
        description: `O cliente passou a usar a própria chave: ${quem}.`,
      };
    case "trocada":
      return {
        title: `Chave de IA própria trocada — ${nomeDaOrganizacao}`,
        description: finalAnterior
          ? `A chave ••••${finalAnterior} saiu de uso e entrou ${quem}.`
          : `Entrou uma nova chave: ${quem}.`,
      };
    case "removida":
      return {
        title: `Chave de IA própria removida — ${nomeDaOrganizacao}`,
        description: `O cliente removeu a própria chave (${quem}). A organização volta a usar a chave da plataforma.`,
      };
  }
}

/** O que a tela recebe depois de salvar: nunca a chave. */
export function respostaDaChaveSalva(meta: MetadadosCredencial) {
  return {
    existe: true,
    fornecedor: meta.provider,
    final_da_chave: meta.key_hint,
    estado: "ativa" as const,
    validada_em: meta.last_validated_at,
  };
}
