import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  filtrosParaRpc,
  type ClienteDoArmazenamento,
  type FiltrosDosArquivos,
  type OrdemDosArquivos,
  type PaginaDeArquivos,
  type ResumoDoArmazenamento,
} from "@/lib/armazenamentoAdmin";
import type { TipoDeCliente } from "@/lib/permissoes";

// Armazenamento na área do administrador (BP-54.03–05). Funções
// `admin_armazenamento_*` da 0055: o banco recusa quem não é superadmin nem
// suporte. Este hook não é fronteira de segurança.

export const armazenamentoAdminKeys = {
  all: ["admin", "armazenamento"] as const,
  clientes: ["admin", "armazenamento", "clientes"] as const,
  cliente: (orgId: string) => ["admin", "armazenamento", "cliente", orgId] as const,
  arquivos: (orgId: string, filtros: FiltrosDosArquivos, ordem: OrdemDosArquivos, pagina: number, porPagina: number) =>
    ["admin", "armazenamento", "arquivos", orgId, filtros, ordem, pagina, porPagina] as const,
};

const num = (v: unknown) => Number(v ?? 0);

/** Todos os clientes com o armazenamento no R2. Os filtros da tela rodam sobre esta lista. */
export function useArmazenamentoClientes() {
  return useQuery({
    queryKey: armazenamentoAdminKeys.clientes,
    staleTime: 60_000,
    queryFn: async (): Promise<ClienteDoArmazenamento[]> => {
      const { data, error } = await supabase.rpc("admin_armazenamento_clientes", { _filtros: {} });
      if (error) throw error;
      return (data ?? []).map((c) => ({
        organization_id: c.organization_id,
        name: c.name,
        client_type: (c.client_type === "marca" ? "marca" : "agencia") as TipoDeCliente,
        plan_id: c.plan_id ?? null,
        plan_name: c.plan_name ?? null,
        subscription_status: c.subscription_status ?? null,
        total_bytes: num(c.total_bytes),
        video_bytes: num(c.video_bytes),
        foto_bytes: num(c.foto_bytes),
        arquivos: num(c.arquivos),
        objetos: num(c.objetos),
        projetos_com_arquivos: num(c.projetos_com_arquivos),
        ultimo_envio_em: c.ultimo_envio_em ?? null,
        arquivos_com_erro: num(c.arquivos_com_erro),
        envios_parados: num(c.envios_parados),
      }));
    },
  });
}

/** Resumo de um cliente. `null` quando a organização não existe. */
export function useArmazenamentoCliente(orgId: string) {
  return useQuery({
    queryKey: armazenamentoAdminKeys.cliente(orgId),
    enabled: !!orgId,
    staleTime: 60_000,
    queryFn: async (): Promise<ResumoDoArmazenamento | null> => {
      const { data, error } = await supabase.rpc("admin_armazenamento_cliente", { _org_id: orgId });
      if (error) throw error;
      // jsonb montado pela 0055; o formato está em SCHEMA_NOTES.md.
      return (data as unknown as ResumoDoArmazenamento | null) ?? null;
    },
  });
}

/** Página da lista de arquivos, filtrada e ordenada no servidor. */
export function useArmazenamentoArquivos(
  orgId: string,
  filtros: FiltrosDosArquivos,
  ordem: OrdemDosArquivos,
  pagina: number,
  porPagina = 50,
) {
  return useQuery({
    queryKey: armazenamentoAdminKeys.arquivos(orgId, filtros, ordem, pagina, porPagina),
    enabled: !!orgId,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<PaginaDeArquivos | null> => {
      const { data, error } = await supabase.rpc("admin_armazenamento_arquivos", {
        _org_id: orgId,
        _filtros: filtrosParaRpc(filtros) as Json,
        _ordem: ordem,
        _pagina: pagina,
        _por_pagina: porPagina,
      });
      if (error) throw error;
      return (data as unknown as PaginaDeArquivos | null) ?? null;
    },
  });
}
