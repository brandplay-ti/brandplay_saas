import { useCallback, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  exposicaoPorMarca,
  indiceParaRetomar,
  planejarQuadros,
  trocasDosSinais,
  type DeteccaoDoVideo,
  type ExposicaoDaMarca,
  type QuadroPlanejado,
} from "@/lib/brandtrackDoVideo";

// Exposição de marca nos vídeos da edição (BP-7.15, 0068). Cada vídeo da
// edição ganha uma linha em `brandtrack_media` ligada a ele
// (`edition_media_id`), no BrandTrack do projeto. Os quadros saem da versão
// de análise no navegador e vão para a `brandtrack-detect-image`, a mesma das
// imagens: detecções, revisão e painel do BrandTrack continuam iguais.
//
// Quem pode analisar é decidido no servidor (módulo operacional); a RLS do
// BrandTrack é a do padrão 1 (membro da organização).

export interface AnaliseDoVideo {
  id: string;
  edition_media_id: string;
  status: string;
  progress: number;
  error_message: string | null;
  analyzed_until_seconds: number | null;
  duration_seconds: number | null;
}

export interface ExposicaoDaEdicao {
  analises: AnaliseDoVideo[];
  marcas: ExposicaoDaMarca[];
  deteccoes: number;
}

export const exposicaoKeys = {
  edicao: (propertyId: string | undefined) => ["exposicao-de-marca", propertyId] as const,
};

/** Análises dos vídeos da edição e a exposição somada por marca. */
export function useExposicaoDaEdicao(propertyId: string | undefined) {
  return useQuery({
    queryKey: exposicaoKeys.edicao(propertyId),
    enabled: !!propertyId,
    queryFn: async (): Promise<ExposicaoDaEdicao> => {
      const { data: eventos, error: e1 } = await supabase.from("brandtrack_events").select("id").eq("property_id", propertyId!);
      if (e1) throw e1;
      const eventIds = (eventos ?? []).map((e) => e.id);
      if (eventIds.length === 0) return { analises: [], marcas: [], deteccoes: 0 };

      const [{ data: midias, error: e2 }, { data: esperadas, error: e3 }] = await Promise.all([
        supabase
          .from("brandtrack_media")
          .select("id, edition_media_id, status, progress, error_message, analyzed_until_seconds, duration_seconds")
          .in("event_id", eventIds)
          .not("edition_media_id", "is", null),
        supabase
          .from("brandtrack_event_brands")
          .select("display_name")
          .in("event_id", eventIds)
          .not("sponsor_id", "is", null)
          .eq("is_active", true),
      ]);
      if (e2) throw e2;
      if (e3) throw e3;
      const analises = (midias ?? []) as AnaliseDoVideo[];
      if (analises.length === 0) return { analises, marcas: [], deteccoes: 0 };

      const { data: deteccoes, error: e4 } = await supabase
        .from("brandtrack_detections")
        .select("brand_name, corrected_brand_name, review_status, duration, screen_percentage, bes_score")
        .in("media_id", analises.map((a) => a.id));
      if (e4) throw e4;
      const lista = (deteccoes ?? []) as DeteccaoDoVideo[];
      return {
        analises,
        marcas: exposicaoPorMarca(lista, (esperadas ?? []).map((m) => m.display_name)),
        deteccoes: lista.filter((d) => d.review_status !== "rejeitada").length,
      };
    },
  });
}

export interface Estimativa {
  quadros: number;
  chave: "organizacao" | "plataforma";
  fornecedor: string;
  custo_por_quadro_brl: number | null;
  custo_estimado_brl: number | null;
}

/** Análise preparada: linha do BrandTrack, plano de quadros e estimativa (RF14). */
export interface Preparo {
  brandtrackMediaId: string;
  plano: QuadroPlanejado[];
  inicio: number;
  estimativa: Estimativa;
}

export type Etapa = "preparando" | "baixando" | "analisando";

export interface Progresso {
  etapa: Etapa;
  feitos: number;
  total: number;
}

export class ErroDaAnalise extends Error {
  constructor(mensagem: string, readonly resposta?: { error: unknown; data: unknown }) {
    super(mensagem);
  }
}

async function urlDaVariante(mediaId: string, variante: "analise" | "sinais"): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke("midia-r2", { body: { acao: "ler", media_id: mediaId, variante } });
  const url = (data as { url?: unknown } | null)?.url;
  if (error || typeof url !== "string") return null;
  return url;
}

async function lerSinais(mediaId: string): Promise<{ duracao: number | null; trocas: number[] }> {
  const url = await urlDaVariante(mediaId, "sinais");
  if (!url) return { duracao: null, trocas: [] };
  const resposta = await fetch(url).catch(() => null);
  if (!resposta?.ok) return { duracao: null, trocas: [] };
  const sinais = (await resposta.json().catch(() => null)) as { duracaoSegundos?: unknown } | null;
  const duracao = Number(sinais?.duracaoSegundos);
  return { duracao: Number.isFinite(duracao) && duracao > 0 ? duracao : null, trocas: trocasDosSinais(sinais) };
}

async function baixarAnalise(mediaId: string, sinal: AbortSignal): Promise<Blob> {
  const url = await urlDaVariante(mediaId, "analise");
  if (!url) throw new ErroDaAnalise("A versão de análise deste vídeo ainda não foi enviada.");
  const resposta = await fetch(url, { signal: sinal });
  if (!resposta.ok) throw new ErroDaAnalise("Não foi possível baixar a versão de análise do vídeo.");
  return resposta.blob();
}

async function duracaoDoVideo(analise: Blob): Promise<number> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(analise) });
  try {
    return await input.computeDuration();
  } finally {
    input.dispose();
  }
}

async function telaParaDataUrl(tela: OffscreenCanvas | HTMLCanvasElement): Promise<string> {
  if ("toDataURL" in tela) return tela.toDataURL("image/jpeg", 0.85);
  const blob = await tela.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result));
    leitor.onerror = () => falha(leitor.error);
    leitor.readAsDataURL(blob);
  });
}

/** Linha do BrandTrack do projeto (criada se faltar), como a tela de envios faz. */
async function eventoDoProjeto(propertyId: string, userId: string): Promise<string> {
  const { data: existente } = await supabase.from("brandtrack_events").select("id").eq("property_id", propertyId).limit(1).maybeSingle();
  if (existente?.id) return existente.id;
  const { data: projeto, error: e1 } = await supabase
    .from("sports_properties")
    .select("name, organization_id")
    .eq("id", propertyId)
    .single();
  if (e1 || !projeto) throw new ErroDaAnalise("Projeto não encontrado.");
  const { data, error } = await supabase
    .from("brandtrack_events")
    .insert({ name: projeto.name, owner_id: userId, organization_id: projeto.organization_id, property_id: propertyId })
    .select("id")
    .single();
  if (error || !data) throw new ErroDaAnalise("Não foi possível abrir o BrandTrack deste projeto.");
  return data.id;
}

/**
 * Linha do vídeo no BrandTrack. A organização vem da mídia da edição pelo
 * gatilho da 0068; se outra aba criou a linha antes, usa a dela.
 */
async function analiseDoVideo(
  midia: { id: string; file_name: string },
  eventId: string,
  userId: string,
): Promise<{ id: string; status: string; analyzed_until_seconds: number | null }> {
  const ler = () =>
    supabase
      .from("brandtrack_media")
      .select("id, status, analyzed_until_seconds")
      .eq("edition_media_id", midia.id)
      .maybeSingle();
  const { data: existente } = await ler();
  if (existente) return existente;
  const { data, error } = await supabase
    .from("brandtrack_media")
    .insert({ title: midia.file_name, owner_id: userId, media_type: "video", event_id: eventId, edition_media_id: midia.id })
    .select("id, status, analyzed_until_seconds")
    .single();
  if (data) return data;
  if (error?.code === "23505") {
    const { data: outra } = await ler();
    if (outra) return outra;
  }
  throw new ErroDaAnalise("Não foi possível preparar a análise deste vídeo.");
}

/**
 * Prepara e roda a análise de um vídeo da edição. `preparar` não gasta IA:
 * monta o plano e pede a estimativa; `analisar` só roda depois que a pessoa
 * confirma. Sem animação na tela durante o trabalho (lição da BP-7.06: ela
 * disputa a GPU com a decodificação).
 */
export function useAnaliseDeExposicao(propertyId: string) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [progresso, setProgresso] = useState<Progresso | null>(null);
  const controle = useRef<AbortController | null>(null);
  const analiseBaixada = useRef<{ mediaId: string; blob: Blob } | null>(null);

  const atualizar = useCallback(() => qc.invalidateQueries({ queryKey: exposicaoKeys.edicao(propertyId) }), [qc, propertyId]);

  const preparar = useCallback(
    async (midia: { id: string; file_name: string }, opcoes: { recomecar: boolean }): Promise<Preparo> => {
      if (!user) throw new ErroDaAnalise("Sessão expirada. Entre de novo.");
      setProgresso({ etapa: "preparando", feitos: 0, total: 0 });
      try {
        const eventId = await eventoDoProjeto(propertyId, user.id);
        const linha = await analiseDoVideo(midia, eventId, user.id);
        const sinais = await lerSinais(midia.id);
        let duracao = sinais.duracao;
        if (!duracao) {
          controle.current = new AbortController();
          setProgresso({ etapa: "baixando", feitos: 0, total: 0 });
          const blob = await baixarAnalise(midia.id, controle.current.signal);
          analiseBaixada.current = { mediaId: midia.id, blob };
          duracao = await duracaoDoVideo(blob);
        }
        const plano = planejarQuadros(duracao, sinais.trocas);
        if (plano.length === 0) throw new ErroDaAnalise("Não foi possível ler a duração do vídeo.");
        const inicio = opcoes.recomecar || linha.status === "completed" ? 0 : indiceParaRetomar(plano, linha.analyzed_until_seconds);
        const quadros = Math.max(1, plano.length - inicio);
        const { data, error } = await supabase.functions.invoke("brandtrack-detect-image", {
          body: { acao: "estimar", media_id: linha.id, quadros },
        });
        if (error || !data || (data as { error?: unknown }).error) {
          throw new ErroDaAnalise("Não foi possível estimar a análise.", { error, data });
        }
        return { brandtrackMediaId: linha.id, plano, inicio: inicio >= plano.length ? 0 : inicio, estimativa: data as Estimativa };
      } finally {
        setProgresso(null);
      }
    },
    [propertyId, user],
  );

  const analisar = useCallback(
    async (midiaId: string, preparo: Preparo) => {
      const abort = new AbortController();
      controle.current = abort;
      const { plano, inicio, brandtrackMediaId } = preparo;
      const restantes = plano.slice(inicio);
      setProgresso({ etapa: "baixando", feitos: 0, total: restantes.length });
      const mb = await import("mediabunny");
      let input: InstanceType<typeof mb.Input> | null = null;
      try {
        const blob =
          analiseBaixada.current?.mediaId === midiaId ? analiseBaixada.current.blob : await baixarAnalise(midiaId, abort.signal);
        analiseBaixada.current = null;
        input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(blob) });
        const video = await input.getPrimaryVideoTrack();
        if (!video) throw new ErroDaAnalise("A versão de análise não tem vídeo.");
        const sink = new mb.CanvasSink(video);
        setProgresso({ etapa: "analisando", feitos: 0, total: restantes.length });

        let i = 0;
        for await (const quadro of sink.canvasesAtTimestamps(restantes.map((q) => q.t))) {
          if (abort.signal.aborted) break;
          const planejado = restantes[i];
          const indice = inicio + i;
          i += 1;
          if (!quadro) continue;
          const frame = await telaParaDataUrl(quadro.canvas);
          const { data, error } = await supabase.functions.invoke("brandtrack-detect-image", {
            body: {
              media_id: brandtrackMediaId,
              frame_data_url: frame,
              timestamp: planejado.t,
              duracao: planejado.duracao,
              frame_index: indice,
              total_frames: plano.length,
              finalize: indice === plano.length - 1,
            },
          });
          if (error || (data as { error?: unknown } | null)?.error) {
            throw new ErroDaAnalise("A análise parou.", { error, data });
          }
          setProgresso({ etapa: "analisando", feitos: i, total: restantes.length });
        }
      } finally {
        input?.dispose();
        controle.current = null;
        setProgresso(null);
        void atualizar();
      }
    },
    [atualizar],
  );

  /** Para depois do quadro em andamento: a análise retoma de onde parou. */
  const parar = useCallback(() => controle.current?.abort(), []);

  return { preparar, analisar, parar, progresso };
}
