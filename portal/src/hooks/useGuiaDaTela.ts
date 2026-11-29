import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useOrganization } from "@/hooks/useOrganization";
import { usePrimeirosPassos } from "@/hooks/usePrimeirosPassos";
import { guiaDaTela, painelAberto, type GuiaDaTela, type IdDaTela } from "@/lib/guiasDeTela";
import { lerIdDoPasso, situacaoDoPasso, type SituacaoDoPasso } from "@/lib/primeirosPassos";

const chaveDosGuiasDispensados = (orgId: string | null, userId: string | null) =>
  ["guias-de-tela-dispensados", orgId, userId] as const;

export type EstadoDoGuiaDaTela = {
  guia: GuiaDaTela;
  aberto: boolean;
  /** Passo do guia "Primeiros passos" pelo qual a pessoa chegou, se veio dele. */
  passo: SituacaoDoPasso | null;
  abrir: () => void;
  /** Fecha e grava que este membro já viu o guia desta tela. */
  fechar: () => void;
};

/**
 * Painel "Como funciona esta tela" (BP-49, lib/guiasDeTela.ts). Lê as telas
 * que o membro já dispensou na organização ativa (`user_page_guides`, 0050:
 * a RLS só devolve as linhas dele) e, quando a URL traz `?passo=`, a situação
 * daquele passo no guia de primeiros passos.
 */
export function useGuiaDaTela(tela: IdDaTela): EstadoDoGuiaDaTela {
  const { user } = useAuth();
  const { orgId, clientType } = useOrganization();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [pedidoPeloBotao, setPedidoPeloBotao] = useState(false);
  const userId = user?.id ?? null;

  const dispensados = useQuery({
    queryKey: chaveDosGuiasDispensados(orgId, userId),
    enabled: !!orgId && !!userId,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from("user_page_guides")
        .select("page")
        .eq("organization_id", orgId as string)
        .eq("user_id", userId as string);
      if (error) throw error;
      return (data ?? []).map((l) => l.page);
    },
  });

  const dispensar = useMutation({
    mutationFn: async () => {
      // user_id fica com o default do banco (auth.uid()); a RLS confere.
      const { error } = await supabase
        .from("user_page_guides")
        .upsert(
          { organization_id: orgId as string, page: tela, dismissed_at: new Date().toISOString() },
          { onConflict: "user_id,organization_id,page" },
        );
      if (error) throw error;
    },
  });

  const idDoPasso = lerIdDoPasso(searchParams.get("passo"));
  const { guia: primeirosPassos } = usePrimeirosPassos({
    habilitado: idDoPasso !== null,
    recontarAteConcluir: idDoPasso,
  });
  const passo = idDoPasso && primeirosPassos ? situacaoDoPasso(primeirosPassos, idDoPasso) : null;

  const dispensado = dispensados.data ? dispensados.data.includes(tela) : null;
  const aberto = painelAberto({ pedidoPeloBotao, veioDoGuia: idDoPasso !== null, dispensado });

  const fechar = () => {
    setPedidoPeloBotao(false);
    if (idDoPasso !== null) {
      const proximos = new URLSearchParams(searchParams);
      proximos.delete("passo");
      setSearchParams(proximos, { replace: true });
    }
    if (dispensado !== true && orgId) {
      // Fecha na hora, sem esperar o banco. Se a gravação falhar, o painel só
      // volta a abrir sozinho quando a lista for relida.
      queryClient.setQueryData<string[]>(chaveDosGuiasDispensados(orgId, userId), (atual) =>
        atual?.includes(tela) ? atual : [...(atual ?? []), tela],
      );
      dispensar.mutate();
    }
  };

  return {
    guia: guiaDaTela(tela, clientType),
    aberto,
    passo,
    abrir: () => setPedidoPeloBotao(true),
    fechar,
  };
}
