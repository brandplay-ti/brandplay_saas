import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { AdminActionError } from "@/hooks/usePlatformAdmin";
import {
  filtrosParaRpc,
  type EvolucaoDoArmazenamento,
  PERCENTUAL_DE_ALERTA,
  type AlertaDeArmazenamento,
  type ClienteDoArmazenamento,
  type NomesDoArmazenamento,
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
  alertas: (percentual: number) => ["admin", "armazenamento", "alertas", percentual] as const,
  evolucao: (orgId: string | null, meses: number) => ["admin", "armazenamento", "evolucao", orgId, meses] as const,
  nomes: (orgId: string, mediaIds: string[]) => ["admin", "armazenamento", "nomes", orgId, mediaIds] as const,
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

/** Clientes perto do limite do plano ou com envio com erro ou parado (0066). */
export function useAlertasDeArmazenamento(percentual = PERCENTUAL_DE_ALERTA) {
  return useQuery({
    queryKey: armazenamentoAdminKeys.alertas(percentual),
    staleTime: 60_000,
    queryFn: async (): Promise<AlertaDeArmazenamento[]> => {
      const { data, error } = await supabase.rpc("admin_armazenamento_alertas", { _percentual: percentual });
      if (error) throw error;
      return (data ?? []).map((a) => ({
        organization_id: a.organization_id,
        name: a.name,
        plan_name: a.plan_name ?? null,
        uso_bytes: num(a.uso_bytes),
        limite_bytes: a.limite_bytes == null ? null : num(a.limite_bytes),
        percentual: a.percentual == null ? null : num(a.percentual),
        arquivos_com_erro: num(a.arquivos_com_erro),
        envios_parados: num(a.envios_parados),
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

/**
 * Série mensal, crescimento no mês e custo estimado (0058), da plataforma
 * (`orgId` nulo) ou de um cliente. Custo e preço vêm nulos para o suporte.
 */
export function useArmazenamentoEvolucao(orgId: string | null, meses = 12) {
  return useQuery({
    queryKey: armazenamentoAdminKeys.evolucao(orgId, meses),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<EvolucaoDoArmazenamento> => {
      const { data, error } = await supabase.rpc("admin_armazenamento_evolucao", {
        ...(orgId ? { _org: orgId } : {}),
        _meses: meses,
      });
      if (error) throw error;
      // jsonb montado pela 0058; o formato está em SCHEMA_NOTES.md.
      return data as unknown as EvolucaoDoArmazenamento;
    },
  });
}

/** Preço do GB-mês em centavos (nulo limpa), só superadmin, auditado (0058). */
export function useDefinirPrecoArmazenamento() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ centavos, comentario }: { centavos: number | null; comentario: string }) => {
      const { error } = await supabase.rpc("admin_armazenamento_definir_preco", {
        // O tipo gerado não aceita null, mas a função aceita (limpa o preço).
        _centavos: centavos as number,
        _comentario: comentario,
      });
      if (error) throw new AdminActionError(error.message, error.code);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin", "armazenamento", "evolucao"] }),
  });
}

/** Motivo gravado na sessão aberta pela tela de armazenamento. */
export const MOTIVO_DOS_NOMES = "Ver nomes no armazenamento do /admin";
export const HORAS_DOS_NOMES = 2;

/**
 * Nomes de projeto, edição, pasta e arquivo e envios por usuário (0063, D-B).
 * Só com sessão de suporte vigente nesse cliente: `ativo` vem da sessão. O
 * banco confere de novo, recusa sem sessão e grava cada leitura na auditoria;
 * por isso o cache é longo e a consulta não repete ao focar a janela.
 */
export function useArmazenamentoNomes(orgId: string, mediaIds: string[], ativo: boolean) {
  const ids = [...new Set(mediaIds)].sort();
  return useQuery({
    queryKey: armazenamentoAdminKeys.nomes(orgId, ids),
    enabled: !!orgId && ativo,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async (): Promise<NomesDoArmazenamento> => {
      const { data, error } = await supabase.rpc("admin_armazenamento_nomes", { _org_id: orgId, _media_ids: ids });
      if (error) throw new AdminActionError(error.message, error.code);
      // jsonb montado pela 0063; o formato está em SCHEMA_NOTES.md.
      return data as unknown as NomesDoArmazenamento;
    },
  });
}

/** Abre uma sessão de suporte de 2 horas no cliente para ver os nomes (substitui a aberta, 0035). */
export function useAbrirSessaoParaNomes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (orgId: string) => {
      const { error } = await supabase.rpc("admin_abrir_sessao_suporte", {
        _org_id: orgId,
        _horas: HORAS_DOS_NOMES,
        _comentario: MOTIVO_DOS_NOMES,
      });
      if (error) throw new AdminActionError(error.message, error.code);
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "support-session"] });
      await queryClient.invalidateQueries({ queryKey: ["admin", "armazenamento", "nomes"] });
    },
  });
}
