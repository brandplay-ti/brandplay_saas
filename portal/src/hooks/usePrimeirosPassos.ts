import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrganization } from "@/hooks/useOrganization";
import { montarGuia, type ContagensDosPassos, type GuiaDePrimeirosPassos, type IdDoPasso } from "@/lib/primeirosPassos";

/** Intervalo para recontar enquanto o passo da tela não se conclui. */
const RECONTAR_PASSO_MS = 15_000;

type Tabela =
  | "organization_brand_kits"
  | "sports_properties"
  | "sponsorship_tiers"
  | "sponsors"
  | "opportunities"
  | "proposals"
  | "contracts"
  | "deliveries"
  | "sponsor_portal_access";

/**
 * Guia de primeiros passos da organização ativa (lib/primeirosPassos.ts).
 * Só conta linhas: a RLS já limita ao que o membro pode ler, e uma tabela
 * que ele não lê só deixa o passo em aberto. Com erro em qualquer contagem o
 * guia não aparece (`guia` fica nulo), em vez de mostrar progresso errado.
 */
export function usePrimeirosPassos(
  opcoes: {
    /** Sem isso a consulta não roda (o painel de uma tela só precisa do guia quando veio dele). */
    habilitado?: boolean;
    /**
     * Reconta a cada `RECONTAR_PASSO_MS` até este passo se concluir, para ele
     * se marcar enquanto a pessoa cadastra na tela (BP-49).
     */
    recontarAteConcluir?: IdDoPasso | null;
  } = {},
): { guia: GuiaDePrimeirosPassos | null; carregando: boolean } {
  const { habilitado = true, recontarAteConcluir = null } = opcoes;
  const { orgId, clientType, isAdmin, can, loading } = useOrganization();
  const acesso = { clientType, isAdmin, can };

  const contagens = useQuery({
    queryKey: ["primeiros-passos", orgId],
    enabled: !!orgId && habilitado,
    refetchInterval: (query) => {
      if (!recontarAteConcluir) return false;
      const dados = query.state.data;
      const passo = dados && montarGuia(acesso, dados).passos.find((p) => p.id === recontarAteConcluir);
      return passo?.concluido ? false : RECONTAR_PASSO_MS;
    },
    queryFn: async (): Promise<ContagensDosPassos> => {
      const contagem = ({ count, error }: { count: number | null; error: unknown }) => {
        if (error) throw error;
        return count ?? 0;
      };
      const contar = async (tabela: Tabela) =>
        contagem(
          await supabase
            .from(tabela)
            .select("organization_id", { count: "exact", head: true })
            .eq("organization_id", orgId as string),
        );
      const contarMembrosAtivos = async () =>
        contagem(
          await supabase
            .from("organization_members")
            .select("organization_id", { count: "exact", head: true })
            .eq("organization_id", orgId as string)
            .eq("status", "ativo"),
        );
      // Projeto raiz mais antigo (não uma temporada): o passo das cotas leva
      // direto à aba Cotas dele.
      const primeiroProjeto = async () => {
        const { data, error } = await supabase
          .from("sports_properties")
          .select("id")
          .eq("organization_id", orgId as string)
          .is("parent_property_id", null)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        return data?.id ?? null;
      };
      const [kitDeMarca, projetos, cotas, patrocinadores, oportunidades, propostas, contratos, entregas, membros, acessosAoPortal, primeiroProjetoId] =
        await Promise.all([
          contar("organization_brand_kits"),
          contar("sports_properties"),
          contar("sponsorship_tiers"),
          contar("sponsors"),
          // A marca não lê o funil (bloqueio no banco); sem o passo, nem consulta.
          clientType === "marca" ? Promise.resolve(0) : contar("opportunities"),
          clientType === "marca" ? Promise.resolve(0) : contar("proposals"),
          contar("contracts"),
          contar("deliveries"),
          contarMembrosAtivos(),
          contar("sponsor_portal_access"),
          primeiroProjeto(),
        ]);
      return {
        kitDeMarca,
        projetos,
        cotas,
        patrocinadores,
        oportunidades,
        propostas,
        contratos,
        entregas,
        membros,
        acessosAoPortal,
        primeiroProjetoId,
      };
    },
  });

  const guia = contagens.data && !loading ? montarGuia(acesso, contagens.data) : null;
  return { guia, carregando: loading || contagens.isLoading };
}
