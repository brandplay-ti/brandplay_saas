import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { ORGANIZACAO_DO_GATILHO, pastasKeys } from "@/hooks/usePastasDaEdicao";
import { readEdgeFunctionError } from "@/lib/edgeFunctionError";
import {
  enviarArquivo,
  enviarParteXhr,
  EnvioCancelado,
  erroNoNomeDoArquivo,
  impressaoBase,
  impressaoDaVariante,
  impressaoDoArquivo,
  mimeAceito,
  SUFIXO_DO_RELATORIO,
  tipoDaMidia,
  type ApiDeEnvio,
  type ResultadoDaSelecao,
} from "@/lib/envioMultipart";
import { gerarVersaoDeRelatorio } from "@/lib/versaoDeRelatorio";
import { chaveDosEnvios, lerEnviosSalvos, serializarEnvios, type EnvioSalvo, type StatusDoEnvio } from "@/lib/enviosSalvos";
import { chaveDosPreparos, lerPreparosSalvos, serializarPreparos, type PreparoSalvo } from "@/lib/preparosSalvos";
import {
  apagarVersaoGuardada,
  ERRO_DO_PREPARO,
  limparVersoesAntigas,
  PreparoCancelado,
  prepararVideo,
  type EtapaDoPreparo,
  type VideoPreparado,
} from "@/lib/processamentoNoNavegador";

// Fila de envios da mídia da edição (BP-7.07). Fica acima das telas, no
// layout do painel: trocar de aba ou de página não para o envio. Um arquivo
// por vez, com as partes em paralelo; as versões geradas no navegador
// (análise, miniatura, sinais, relatório, BP-7.08) passam na frente do
// original, que sobe em segundo plano.
//
// Ao lado da fila de envio corre a de preparo (BP-7.08): um vídeo por vez é
// processado nesta máquina enquanto o original sobe. Quando o preparo
// termina, as versões geradas entram na fila e o original em andamento cede
// a vez a elas (retoma depois de onde parou, pelo multipart).

export type Envio = EnvioSalvo & {
  /** O arquivo escolhido. Depois de recarregar a página, `null` até a pessoa escolher de novo. */
  arquivo: File | null;
};

export type Preparo = PreparoSalvo & {
  /** O original. Depois de recarregar a página, `null` até a pessoa escolher de novo. */
  arquivo: File | null;
  etapa: EtapaDoPreparo | null;
};

export type { ResultadoDaSelecao };

type ContextoDeEnvio = {
  envios: Envio[];
  preparos: Preparo[];
  /**
   * Põe os arquivos na fila. Os vídeos em `processarNoNavegador` também são
   * preparados nesta máquina (BP-7.08); os demais sobem só com o original.
   */
  adicionar: (
    arquivos: File[],
    destino: { propertyId: string; folderId: string | null },
    processarNoNavegador?: ReadonlySet<File>,
  ) => Promise<ResultadoDaSelecao>;
  pausar: (id: string) => void;
  continuar: (id: string) => void;
  /** Para o envio, descarta o que subiu e tira da lista. A mídia fica aguardando envio. */
  cancelar: (id: string) => Promise<void>;
  remover: (id: string) => void;
  /** Para o preparo e tira da lista. O original segue; o processamento fica com o servidor. */
  cancelarPreparo: (id: string) => void;
  emAndamento: boolean;
};

const Contexto = createContext<ContextoDeEnvio | null>(null);

export class ErroDaApi extends Error {
  constructor(readonly status: number, mensagem: string) {
    super(mensagem);
  }
}

async function chamar<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("midia-r2", { body });
  if (error) {
    const corpo = await readEdgeFunctionError(error, data);
    const status = error instanceof FunctionsHttpError ? (error.context as Response).status : 0;
    throw new ErroDaApi(status, corpo.error ?? "Não foi possível falar com o armazenamento.");
  }
  return data as T;
}

/** A Edge Function `midia-r2` no formato que o motor espera. */
const apiDeEnvio: ApiDeEnvio = {
  iniciar: async ({ mediaId, variante, mime }) => {
    const r = await chamar<{ objeto_id: string }>({ acao: "iniciar", media_id: mediaId, variante, mime });
    return { objetoId: r.objeto_id };
  },
  assinarPartes: async (objetoId, partes) =>
    (await chamar<{ partes: Array<{ numero: number; url: string }> }>({ acao: "assinar_partes", objeto_id: objetoId, partes })).partes,
  listarPartes: async (objetoId) =>
    (await chamar<{ partes: Array<{ numero: number; etag: string; tamanho: number }> }>({ acao: "listar_partes", objeto_id: objetoId }))
      .partes,
  concluir: async (objetoId, partes) => {
    const r = await chamar<{ tamanho_bytes: number }>({ acao: "concluir", objeto_id: objetoId, partes });
    return { tamanhoBytes: r.tamanho_bytes };
  },
  abortar: async (objetoId) => {
    await chamar({ acao: "abortar", objeto_id: objetoId });
  },
};

/** Desiste de um envio que não terminou: o servidor descarta as partes. */
const apagarObjetoPendente = (objetoId: string) => apiDeEnvio.abortar(objetoId).catch(() => undefined);

/** Preparo cancelado depois de terminar, antes de as versões entrarem na fila. */
function conferirSeSegue(controle: AbortController) {
  if (controle.signal.aborted) throw new PreparoCancelado();
}

const ordemDeEnvio = (a: Envio, b: Envio) => Number(a.variante === "original") - Number(b.variante === "original");

function lerDoNavegador(chave: string): Envio[] {
  try {
    return lerEnviosSalvos(localStorage.getItem(chave)).map((e) => ({ ...e, arquivo: null }));
  } catch {
    return [];
  }
}

function gravarNoNavegador(chave: string, envios: Envio[]) {
  try {
    // O arquivo não vai: `arquivo` não é campo de EnvioSalvo.
    localStorage.setItem(chave, serializarEnvios(envios.map(({ arquivo: _arquivo, ...salvo }) => salvo)));
  } catch {
    // Sem storage (aba privada, cota): o envio segue, só não retoma depois de recarregar.
  }
}

function lerPreparosDoNavegador(chave: string): Preparo[] {
  try {
    return lerPreparosSalvos(localStorage.getItem(chave)).map((p) => ({ ...p, arquivo: null, etapa: null }));
  } catch {
    return [];
  }
}

function gravarPreparosNoNavegador(chave: string, preparos: Preparo[]) {
  try {
    localStorage.setItem(chave, serializarPreparos(preparos.map(({ arquivo: _arquivo, etapa: _etapa, ...salvo }) => salvo)));
  } catch {
    // Sem storage: o preparo segue, só não retoma depois de recarregar.
  }
}

/** Versão de análise guardada há mais de um dia é sobra de uma aba fechada. */
const IDADE_DAS_SOBRAS_MS = 24 * 3600 * 1000;
const VARIANTES_DO_PREPARO = ["analise", "miniatura", "sinais"] as const;

export const EnvioDeMidiaProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const qc = useQueryClient();
  const chave = user ? chaveDosEnvios(user.id) : null;
  const chaveDePreparos = user ? chaveDosPreparos(user.id) : null;
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [preparos, setPreparos] = useState<Preparo[]>([]);
  // Cópia síncrona das listas, para decisões fora do render (retomada, cancelar).
  const enviosRef = useRef(envios);
  enviosRef.current = envios;
  const preparosRef = useRef(preparos);
  preparosRef.current = preparos;
  const controles = useRef(
    new Map<string, { controle: AbortController; variante: string; motivo: "pausa" | "cancelar" | "ceder" | null }>(),
  );
  const preparoAtual = useRef<{ id: string; controle: AbortController } | null>(null);
  const ultimoAviso = useRef(new Map<string, number>());

  // Troca de usuário: carrega os envios e preparos salvos dele.
  useEffect(() => {
    setEnvios(chave ? lerDoNavegador(chave) : []);
  }, [chave]);

  useEffect(() => {
    setPreparos(chaveDePreparos ? lerPreparosDoNavegador(chaveDePreparos) : []);
  }, [chaveDePreparos]);

  useEffect(() => {
    if (chave) gravarNoNavegador(chave, envios);
  }, [chave, envios]);

  useEffect(() => {
    if (chaveDePreparos) gravarPreparosNoNavegador(chaveDePreparos, preparos);
  }, [chaveDePreparos, preparos]);

  useEffect(() => {
    void limparVersoesAntigas(IDADE_DAS_SOBRAS_MS);
  }, []);

  const atualizar = useCallback((id: string, mudanca: Partial<Envio>) => {
    setEnvios((lista) => lista.map((e) => (e.id === id ? { ...e, ...mudanca } : e)));
  }, []);

  const atualizarPreparo = useCallback((id: string, mudanca: Partial<Preparo>) => {
    setPreparos((lista) => lista.map((p) => (p.id === id ? { ...p, ...mudanca } : p)));
  }, []);

  const emAndamento =
    envios.some((e) => e.arquivo && (e.status === "na_fila" || e.status === "enviando")) ||
    preparos.some((p) => p.arquivo && (p.status === "na_fila" || p.status === "preparando"));

  // Aviso ao fechar a aba com envio em andamento (D4).
  useEffect(() => {
    if (!emAndamento) return;
    const avisar = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = "";
    };
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [emAndamento]);

  const executar = useCallback(
    async (envio: Envio) => {
      const controle = new AbortController();
      controles.current.set(envio.id, { controle, variante: envio.variante, motivo: null });
      atualizar(envio.id, { status: "enviando", erro: null });
      const opcoesBase = {
        arquivo: envio.arquivo!,
        mediaId: envio.mediaId,
        variante: envio.variante,
        mime: envio.mime,
        api: apiDeEnvio,
        enviarParte: enviarParteXhr,
        sinal: controle.signal,
        aoIniciar: ({ objetoId, parteBytes }: { objetoId: string; parteBytes: number }) =>
          atualizar(envio.id, { objetoId, parteBytes }),
        aoProgresso: (enviados: number, total: number) => {
          const agora = Date.now();
          if (enviados < total && agora - (ultimoAviso.current.get(envio.id) ?? 0) < 250) return;
          ultimoAviso.current.set(envio.id, agora);
          atualizar(envio.id, { enviados });
        },
      };
      try {
        try {
          await enviarArquivo({ ...opcoesBase, objetoId: envio.objetoId, parteBytes: envio.parteBytes ?? undefined });
        } catch (erro) {
          // Envio que o servidor já não reconhece (abortado, expirado): começa de novo.
          if (envio.objetoId && erro instanceof ErroDaApi && erro.status === 409) {
            atualizar(envio.id, { objetoId: null, parteBytes: null, enviados: 0 });
            await enviarArquivo({ ...opcoesBase, objetoId: null });
          } else {
            throw erro;
          }
        }
        atualizar(envio.id, { status: "concluido", enviados: envio.tamanho, erro: null });
        if (envio.variante === "analise") void apagarVersaoGuardada(envio.mediaId);
        qc.invalidateQueries({ queryKey: pastasKeys.midias(envio.propertyId) });
        qc.invalidateQueries({ queryKey: ["armazenamento"] });
      } catch (erro) {
        const motivo = controles.current.get(envio.id)?.motivo;
        if (erro instanceof EnvioCancelado || motivo) {
          // Ceder: volta para a fila e retoma depois das versões geradas.
          if (motivo === "ceder") atualizar(envio.id, { status: "na_fila" });
          else if (motivo !== "cancelar") atualizar(envio.id, { status: "pausado" });
        } else {
          atualizar(envio.id, {
            status: "erro",
            erro: erro instanceof Error ? erro.message : "Falha no envio.",
          });
        }
      } finally {
        controles.current.delete(envio.id);
      }
    },
    [atualizar, qc],
  );

  // Um por vez: com nada enviando, começa o próximo da fila que tem arquivo.
  useEffect(() => {
    // A trava é a ref, não o estado: o modo estrito roda o efeito duas vezes
    // antes de o status "enviando" chegar à lista.
    if (controles.current.size > 0 || envios.some((e) => e.status === "enviando")) return;
    const proximo = envios.filter((e) => e.status === "na_fila" && e.arquivo).sort(ordemDeEnvio)[0];
    if (proximo) void executar(proximo);
  }, [envios, executar]);

  /** Original em andamento dá a vez às versões geradas que acabaram de entrar na fila. */
  const cederAVez = useCallback(() => {
    for (const atual of controles.current.values()) {
      if (atual.variante === "original" && !atual.motivo) {
        atual.motivo = "ceder";
        atual.controle.abort();
      }
    }
  }, []);

  /** Põe na fila as versões que o preparo gerou e que ainda não estão no servidor. */
  const enfileirarGeradas = useCallback(
    async (preparo: Preparo, pronto: VideoPreparado) => {
      const { data } = await supabase
        .from("edition_media_objects")
        .select("variant")
        .eq("media_id", preparo.mediaId)
        .eq("status", "enviado");
      const jaEnviadas = new Set((data ?? []).map((o) => o.variant));
      const novos: Envio[] = [];
      for (const variante of VARIANTES_DO_PREPARO) {
        const arquivo = pronto[variante];
        if (!arquivo || jaEnviadas.has(variante)) continue;
        novos.push({
          id: crypto.randomUUID(),
          organizationId: preparo.organizationId,
          propertyId: preparo.propertyId,
          mediaId: preparo.mediaId,
          objetoId: null,
          parteBytes: null,
          variante,
          mime: arquivo.type,
          nome: preparo.nome,
          tamanho: arquivo.size,
          impressao: impressaoDaVariante(preparo.impressao, variante),
          status: "na_fila",
          enviados: 0,
          erro: null,
          arquivo,
        });
      }
      if (novos.length === 0) return;
      setEnvios((lista) => [
        ...lista.filter((e) => !(e.mediaId === preparo.mediaId && novos.some((n) => n.variante === e.variante))),
        ...novos,
      ]);
      cederAVez();
    },
    [cederAVez],
  );

  const preparar = useCallback(
    async (preparo: Preparo) => {
      const controle = new AbortController();
      preparoAtual.current = { id: preparo.id, controle };
      atualizarPreparo(preparo.id, { status: "preparando", progresso: 0, etapa: "versao_de_analise", erro: null });
      let ultimo = { etapa: "versao_de_analise" as EtapaDoPreparo, quando: 0 };
      try {
        const pronto = await prepararVideo(preparo.arquivo!, {
          chave: preparo.mediaId,
          sinal: controle.signal,
          aoProgresso: (etapa, geral) => {
            const agora = Date.now();
            if (etapa === ultimo.etapa && agora - ultimo.quando < 250) return;
            ultimo = { etapa, quando: agora };
            atualizarPreparo(preparo.id, { etapa, progresso: geral });
          },
        });
        conferirSeSegue(controle);
        await enfileirarGeradas(preparo, pronto);
        setPreparos((lista) => lista.filter((p) => p.id !== preparo.id));
      } catch (erro) {
        void apagarVersaoGuardada(preparo.mediaId);
        // Cancelado: `cancelarPreparo` já tirou da lista.
        if (!(erro instanceof PreparoCancelado) && !controle.signal.aborted) {
          atualizarPreparo(preparo.id, { status: "erro", etapa: null, erro: ERRO_DO_PREPARO });
        }
      } finally {
        preparoAtual.current = null;
      }
    },
    [atualizarPreparo, enfileirarGeradas],
  );

  // Um preparo por vez, independente do envio (um usa a máquina, o outro a rede).
  useEffect(() => {
    if (preparoAtual.current || preparos.some((p) => p.status === "preparando")) return;
    const proximo = preparos.find((p) => p.status === "na_fila" && p.arquivo);
    if (proximo) void preparar(proximo);
  }, [preparos, preparar]);

  const adicionar = useCallback<ContextoDeEnvio["adicionar"]>(
    async (arquivos, destino, processarNoNavegador) => {
      const resultado: ResultadoDaSelecao = { adicionados: 0, retomados: 0, recusados: [], semVersaoDeRelatorio: 0 };
      const jaRetomados = new Set<string>();
      for (const arquivo of arquivos) {
        const impressao = impressaoDoArquivo(arquivo);
        // Mesmo arquivo de um envio (ou preparo) interrompido no mesmo projeto:
        // retoma de onde parou. Vale para o original e para as versões geradas dele.
        const interrompidos = enviosRef.current.filter(
          (e) =>
            !jaRetomados.has(e.id) &&
            !e.arquivo &&
            impressaoBase(e.impressao) === impressao &&
            e.propertyId === destino.propertyId &&
            (["interrompido", "pausado", "erro"] as StatusDoEnvio[]).includes(e.status),
        );
        const preparosParados = preparosRef.current.filter(
          (p) =>
            !jaRetomados.has(p.id) && !p.arquivo && p.impressao === impressao && p.propertyId === destino.propertyId && p.status === "interrompido",
        );
        if (interrompidos.length > 0 || preparosParados.length > 0) {
          const refazerPreparo = new Map<string, Envio>();
          for (const interrompido of interrompidos) {
            jaRetomados.add(interrompido.id);
            if (interrompido.variante === "original") {
              atualizar(interrompido.id, { arquivo, status: "na_fila", erro: null });
              continue;
            }
            if (interrompido.variante === "relatorio") {
              // A versão de relatório é refeita do original. Ela é pequena e
              // pode não sair byte a byte igual: começa o envio de novo.
              const gerada = await gerarVersaoDeRelatorio(arquivo, arquivo.name);
              atualizar(
                interrompido.id,
                gerada
                  ? { arquivo: gerada, tamanho: gerada.size, mime: gerada.type, objetoId: null, parteBytes: null, enviados: 0, status: "na_fila", erro: null }
                  : { status: "erro", erro: "Não foi possível gerar a versão de relatório desta foto." },
              );
              continue;
            }
            // Análise, miniatura e sinais: o preparo é refeito e manda as que faltam.
            setEnvios((lista) => lista.filter((e) => e.id !== interrompido.id));
            if (interrompido.objetoId) void apagarObjetoPendente(interrompido.objetoId);
            refazerPreparo.set(interrompido.mediaId, interrompido);
          }
          for (const parado of preparosParados) {
            jaRetomados.add(parado.id);
            refazerPreparo.delete(parado.mediaId);
            atualizarPreparo(parado.id, { arquivo, status: "na_fila", progresso: 0, erro: null, etapa: null });
          }
          for (const [mediaId, base] of refazerPreparo) {
            if (preparosRef.current.some((p) => p.mediaId === mediaId)) continue;
            setPreparos((lista) => [
              ...lista,
              {
                id: crypto.randomUUID(),
                organizationId: base.organizationId,
                propertyId: base.propertyId,
                mediaId,
                nome: base.nome,
                impressao,
                status: "na_fila",
                progresso: 0,
                erro: null,
                arquivo,
                etapa: null,
              },
            ]);
          }
          resultado.retomados++;
          continue;
        }

        const kind = tipoDaMidia(arquivo);
        const erroNoNome = erroNoNomeDoArquivo(arquivo.name);
        if (!kind || erroNoNome) {
          resultado.recusados.push({ nome: arquivo.name, motivo: erroNoNome ?? "Formato que o material não aceita." });
          continue;
        }
        const mime = mimeAceito(arquivo.type);
        const { data, error } = await supabase
          .from("edition_media")
          .insert({
            organization_id: ORGANIZACAO_DO_GATILHO,
            property_id: destino.propertyId,
            folder_id: destino.folderId,
            kind,
            file_name: arquivo.name,
            mime_type: mime,
            declared_size_bytes: arquivo.size,
          })
          .select("id, organization_id")
          .single();
        if (error || !data) {
          resultado.recusados.push({
            nome: arquivo.name,
            motivo: error?.code === "42501" ? "Sem permissão para enviar material neste projeto." : "Não foi possível registrar o arquivo.",
          });
          continue;
        }
        const novo: Envio = {
          id: crypto.randomUUID(),
          organizationId: data.organization_id,
          propertyId: destino.propertyId,
          mediaId: data.id,
          objetoId: null,
          parteBytes: null,
          variante: "original",
          mime,
          nome: arquivo.name,
          tamanho: arquivo.size,
          impressao,
          status: "na_fila",
          enviados: 0,
          erro: null,
          arquivo,
        };
        // Foto: a versão de relatório sai do original aqui no navegador e passa
        // na frente dele na fila (BP-7.09). Sem ela (formato que o navegador
        // não abre), a foto sobe só com o original.
        const novos: Envio[] = [novo];
        if (kind === "foto") {
          const gerada = await gerarVersaoDeRelatorio(arquivo, arquivo.name);
          if (gerada) {
            novos.unshift({
              ...novo,
              id: crypto.randomUUID(),
              variante: "relatorio",
              mime: gerada.type,
              tamanho: gerada.size,
              impressao: impressao + SUFIXO_DO_RELATORIO,
              arquivo: gerada,
            });
          } else {
            resultado.semVersaoDeRelatorio = (resultado.semVersaoDeRelatorio ?? 0) + 1;
          }
        }
        setEnvios((lista) => [...lista, ...novos]);
        // Vídeo que cabe nesta máquina (BP-7.06): prepara aqui enquanto o original sobe.
        if (kind === "video" && processarNoNavegador?.has(arquivo)) {
          setPreparos((lista) => [
            ...lista,
            {
              id: crypto.randomUUID(),
              organizationId: data.organization_id,
              propertyId: destino.propertyId,
              mediaId: data.id,
              nome: arquivo.name,
              impressao,
              status: "na_fila",
              progresso: 0,
              erro: null,
              arquivo,
              etapa: null,
            },
          ]);
        }
        resultado.adicionados++;
      }
      if (resultado.adicionados > 0) qc.invalidateQueries({ queryKey: pastasKeys.midias(destino.propertyId) });
      return resultado;
    },
    [atualizar, atualizarPreparo, qc],
  );

  const pausar = useCallback((id: string) => {
    const atual = controles.current.get(id);
    if (atual) {
      atual.motivo = "pausa";
      atual.controle.abort();
    } else {
      setEnvios((lista) => lista.map((e) => (e.id === id && e.status === "na_fila" ? { ...e, status: "pausado" } : e)));
    }
  }, []);

  const continuar = useCallback((id: string) => {
    setEnvios((lista) =>
      lista.map((e) => (e.id === id && e.arquivo && ["pausado", "erro"].includes(e.status) ? { ...e, status: "na_fila", erro: null } : e)),
    );
  }, []);

  const remover = useCallback((id: string) => {
    setEnvios((lista) => lista.filter((e) => e.id !== id));
  }, []);

  const cancelarPreparo = useCallback((id: string) => {
    const preparo = preparosRef.current.find((p) => p.id === id);
    if (preparoAtual.current?.id === id) preparoAtual.current.controle.abort();
    setPreparos((lista) => lista.filter((p) => p.id !== id));
    if (preparo) void apagarVersaoGuardada(preparo.mediaId);
  }, []);

  const cancelar = useCallback(
    async (id: string) => {
      const envio = enviosRef.current.find((e) => e.id === id);
      const atual = controles.current.get(id);
      if (atual) {
        atual.motivo = "cancelar";
        atual.controle.abort();
      }
      remover(id);
      if (envio?.variante === "analise") void apagarVersaoGuardada(envio.mediaId);
      // Sem o original, não há o que preparar.
      if (envio?.variante === "original") {
        for (const p of preparosRef.current.filter((p) => p.mediaId === envio.mediaId)) cancelarPreparo(p.id);
      }
      if (envio?.objetoId) await apagarObjetoPendente(envio.objetoId);
      if (envio) qc.invalidateQueries({ queryKey: pastasKeys.midias(envio.propertyId) });
    },
    [qc, remover, cancelarPreparo],
  );

  const valor = useMemo(
    () => ({ envios, preparos, adicionar, pausar, continuar, cancelar, remover, cancelarPreparo, emAndamento }),
    [envios, preparos, adicionar, pausar, continuar, cancelar, remover, cancelarPreparo, emAndamento],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
};

export function useEnvioDeMidia(): ContextoDeEnvio {
  const ctx = useContext(Contexto);
  if (!ctx) throw new Error("useEnvioDeMidia fora do EnvioDeMidiaProvider");
  return ctx;
}
