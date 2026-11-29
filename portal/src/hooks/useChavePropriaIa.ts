import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrganization } from "@/hooks/useOrganization";
import type { IaFornecedor } from "@/lib/adminAi";
import type { ChavePropriaIa, EventoDaChavePropria } from "@/lib/chavePropriaIa";
import { readEdgeFunctionError } from "@/lib/edgeFunctionError";

const chaves = {
  chave: (orgId: string | null) => ["org", "ia-chave-propria", orgId] as const,
  eventos: (orgId: string | null) => ["org", "ia-chave-propria", "eventos", orgId] as const,
};

/** Erro da `ia-chave-propria` com a mensagem dela para a tela. */
export class ErroDaChavePropria extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

async function chamar<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("ia-chave-propria", { body });
  if (error || (data && typeof data === "object" && "error" in data)) {
    const corpo = await readEdgeFunctionError(error, data);
    throw new ErroDaChavePropria(corpo.error ?? "Não foi possível concluir a operação.", corpo.code);
  }
  return data as T;
}

/** Chave própria da organização ativa (`ia_chave_propria`, 0051). Qualquer membro lê o resumo. */
export function useChavePropriaIa() {
  const { orgId } = useOrganization();
  return useQuery({
    queryKey: chaves.chave(orgId),
    enabled: !!orgId,
    staleTime: 30_000,
    queryFn: async (): Promise<ChavePropriaIa> => {
      const { data, error } = await supabase.rpc("ia_chave_propria", { _org_id: orgId as string });
      if (error) throw error;
      return (data ?? { existe: false }) as ChavePropriaIa;
    },
  });
}

/** Últimas ações na chave própria (`ai_credential_events`): só owner/admin leem. */
export function useEventosDaChavePropria(habilitado: boolean) {
  const { orgId } = useOrganization();
  return useQuery({
    queryKey: chaves.eventos(orgId),
    enabled: !!orgId && habilitado,
    staleTime: 30_000,
    queryFn: async (): Promise<EventoDaChavePropria[]> => {
      const { data, error } = await supabase
        .from("ai_credential_events")
        .select("id, action, provider, key_hint, previous_key_hint, created_at")
        .eq("organization_id", orgId as string)
        .order("created_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (data ?? []) as EventoDaChavePropria[];
    },
  });
}

type ChaveInformada = { fornecedor: IaFornecedor; chave: string };

/**
 * Testar, salvar e remover pela Edge Function `ia-chave-propria`. A
 * organização vai no corpo só para escolher entre as do usuário: a função
 * confere, com o token, que ele é owner/admin dela.
 */
export function useGestaoDaChavePropria() {
  const { orgId } = useOrganization();
  const queryClient = useQueryClient();
  const atualizar = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: chaves.chave(orgId) }),
      queryClient.invalidateQueries({ queryKey: chaves.eventos(orgId) }),
    ]);

  const testar = useMutation({
    mutationFn: ({ fornecedor, chave }: ChaveInformada) =>
      chamar<{ ok: true; final_da_chave: string }>({ acao: "testar", organization_id: orgId, fornecedor, chave }),
  });
  const salvar = useMutation({
    mutationFn: ({ fornecedor, chave }: ChaveInformada) =>
      chamar<ChavePropriaIa>({ acao: "salvar", organization_id: orgId, fornecedor, chave }),
    onSuccess: atualizar,
  });
  const remover = useMutation({
    mutationFn: () => chamar<ChavePropriaIa>({ acao: "remover", organization_id: orgId }),
    onSuccess: atualizar,
  });

  return { testar, salvar, remover };
}
