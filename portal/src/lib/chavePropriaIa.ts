// Chave de IA própria da organização (BP-7.19, ADR-0016): o que a tela de
// Configurações → IA mostra. A leitura vem de `ia_chave_propria` (0051) e a
// gravação, da Edge Function `ia-chave-propria`; a chave nunca volta ao portal.

import type { IaFornecedor } from "@/lib/adminAi";
import type { StatusTone } from "@/lib/statusTone";

export type EstadoDaChavePropria = "ativa" | "invalida" | "sem_saldo" | "revogada_suporte";

/** Resposta de `ia_chave_propria`: owner/admin recebem tudo; os demais, só `existe` e `fornecedor`. */
export type ChavePropriaIa = {
  existe: boolean;
  fornecedor?: IaFornecedor;
  final_da_chave?: string;
  estado?: EstadoDaChavePropria;
  validada_em?: string | null;
  cadastrada_em?: string | null;
  revogada_em?: string | null;
};

export type EventoDaChavePropria = {
  id: string;
  action: "cadastrada" | "trocada" | "removida";
  provider: IaFornecedor;
  key_hint: string;
  previous_key_hint: string | null;
  created_at: string;
};

export const ESTADO_DA_CHAVE: Record<
  EstadoDaChavePropria,
  { rotulo: string; explicacao: string; tom: StatusTone }
> = {
  ativa: {
    rotulo: "Ativa",
    explicacao: "Os recursos de IA da organização usam esta chave.",
    tom: "success",
  },
  invalida: {
    rotulo: "Inválida",
    explicacao: "O fornecedor recusou a chave. Os recursos de IA ficam parados até você trocá-la ou removê-la.",
    tom: "danger",
  },
  sem_saldo: {
    rotulo: "Sem saldo",
    explicacao: "O fornecedor recusou a chave por saldo ou limite. Recarregue a conta no fornecedor ou troque a chave.",
    tom: "warning",
  },
  revogada_suporte: {
    rotulo: "Revogada pelo suporte",
    explicacao: "A equipe Brandplay tirou esta chave de uso. A organização voltou a usar a chave da plataforma; cadastre outra se quiser.",
    tom: "danger",
  },
};

export const ACAO_DO_EVENTO: Record<EventoDaChavePropria["action"], string> = {
  cadastrada: "Chave cadastrada",
  trocada: "Chave trocada",
  removida: "Chave removida",
};

/** Chave em uso (ativa, inválida ou sem saldo): dá para trocar ou remover. */
export function chaveEmUso(chave: ChavePropriaIa | undefined): boolean {
  return !!chave?.existe && chave.estado !== "revogada_suporte";
}

/** Mesmo mínimo da Edge Function (`parseChaveApi`): evita uma ida ao servidor à toa. */
export function chaveParece(valor: string): boolean {
  return valor.trim().length >= 12;
}
