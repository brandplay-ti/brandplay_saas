import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables, TablesInsert } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { useOrganization } from "@/hooks/useOrganization";
import type { AtivoDoCatalogo } from "@/lib/ativos";

export type NovoAtivo = {
  name: string;
  category: string;
  unit_value: number;
  quantity: number;
  notes?: string | null;
  is_exclusive?: boolean;
  exclusivity_terms?: string[];
  exclusive_sponsor_id?: string | null;
};

export type AtivoCriado = {
  ativo: Tables<"assets">;
  /** Erro ao ligar o ativo ao projeto; o ativo foi criado mesmo assim. */
  erroDeAlocacao: unknown;
};

export const chaveDoCatalogoDeAtivos = (orgId: string | null) => ["catalogo-de-ativos", orgId] as const;

/**
 * Catálogo de ativos da organização ativa (BP-50). A RLS já limita aos
 * membros; o filtro por organização escolhe qual delas está na tela.
 */
export function useCatalogoDeAtivos(habilitado = true) {
  const { orgId } = useOrganization();
  return useQuery({
    queryKey: chaveDoCatalogoDeAtivos(orgId),
    enabled: habilitado && !!orgId,
    queryFn: async (): Promise<AtivoDoCatalogo[]> => {
      const { data, error } = await supabase
        .from("assets")
        .select("id, name, category, unit_value, quantity")
        .eq("organization_id", orgId as string)
        .order("name");
      if (error) throw error;
      return (data ?? []).map((a) => ({ ...a, unit_value: Number(a.unit_value) || 0, quantity: a.quantity ?? 1 }));
    },
  });
}

/**
 * Criar e alocar ativos da organização ativa, usado pela tela Ativos e pelo
 * diálogo da cota (BP-50). A organização e o dono vêm da sessão, nunca do
 * formulário; quem pode gravar é a RLS que decide (0017: CRM ou Entregas).
 */
export function useCadastroDeAtivo() {
  const { user } = useAuth();
  const { orgId } = useOrganization();

  /** Liga um ativo do catálogo a um projeto. Lança o erro do banco. */
  const alocarAtivo = async (assetId: string, propertyId: string): Promise<void> => {
    if (!orgId) throw new Error("Nenhuma organização ativa.");
    const { error } = await supabase
      .from("asset_allocations")
      .insert({ asset_id: assetId, property_id: propertyId, organization_id: orgId });
    if (error) throw error;
  };

  /**
   * Cria o ativo (disponível) e, com `propertyId`, já o aloca ao projeto.
   * Lança o erro se o ativo não for criado; se só a alocação falhar, devolve
   * o ativo com `erroDeAlocacao` para quem chamou avisar.
   */
  const criarAtivo = async (novo: NovoAtivo, propertyId?: string): Promise<AtivoCriado> => {
    if (!user || !orgId) throw new Error("Sessão ou organização ausente.");
    const linha: TablesInsert<"assets"> = {
      owner_id: user.id,
      organization_id: orgId,
      name: novo.name.trim(),
      category: novo.category,
      unit_value: novo.unit_value,
      quantity: novo.quantity,
      status: "disponivel",
      notes: novo.notes || null,
      is_exclusive: novo.is_exclusive ?? false,
      exclusivity_terms: novo.is_exclusive ? (novo.exclusivity_terms ?? []) : [],
      exclusive_sponsor_id: novo.is_exclusive ? (novo.exclusive_sponsor_id ?? null) : null,
    };
    const { data: ativo, error } = await supabase.from("assets").insert(linha).select().single();
    if (error) throw error;
    if (!ativo) throw new Error("Falha ao criar ativo");

    let erroDeAlocacao: unknown = null;
    if (propertyId) {
      try {
        await alocarAtivo(ativo.id, propertyId);
      } catch (e) {
        erroDeAlocacao = e;
      }
    }
    return { ativo, erroDeAlocacao };
  };

  return { criarAtivo, alocarAtivo };
}
