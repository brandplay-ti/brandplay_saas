import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Film, ScanEye, Square } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/common/ResponsiveDialog";
import { ListaResponsiva } from "@/components/common/ListaResponsiva";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { useMidiasDaEdicao, type MidiaDaEdicaoRow } from "@/hooks/usePastasDaEdicao";
import {
  ErroDaAnalise,
  useAnaliseDeExposicao,
  useExposicaoDaEdicao,
  type AnaliseDoVideo,
  type Preparo,
  type Progresso,
} from "@/hooks/useExposicaoDeMarca";
import { formatarTempoEmTela } from "@/lib/brandtrackDoVideo";
import { avisarErroDeIA } from "@/lib/erroDeIA";
import { formatarNumero } from "@/lib/mascaras";

interface Props {
  propertyId: string;
  /** Só experiência: quem decide é a `brandtrack-detect-image` (módulo operacional). */
  podeAnalisar: boolean;
}

const brl = (valor: number) => valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function situacao(analise: AnaliseDoVideo | undefined): { rotulo: string; variante: "default" | "secondary" | "outline" | "destructive" } {
  if (!analise) return { rotulo: "Não analisado", variante: "outline" };
  if (analise.status === "completed") return { rotulo: "Analisado", variante: "default" };
  if (analise.status === "failed") return { rotulo: "Parou com erro", variante: "destructive" };
  if ((analise.analyzed_until_seconds ?? 0) > 0) {
    return { rotulo: `Parcial: até ${formatarTempoEmTela(analise.analyzed_until_seconds ?? 0)}`, variante: "secondary" };
  }
  return { rotulo: "Não analisado", variante: "outline" };
}

function textoDoProgresso(p: Progresso): string {
  if (p.etapa === "preparando") return "Preparando a análise…";
  if (p.etapa === "baixando") return "Baixando a versão de análise do vídeo…";
  return `Analisando o quadro ${formatarNumero(p.feitos)} de ${formatarNumero(p.total)}`;
}

/**
 * Exposição de marca nos vídeos da edição (BP-7.15, RF10): tempo em tela, %
 * da tela e BES por marca, somados nos vídeos analisados. Antes de começar,
 * a estimativa de consumo e qual chave de IA será usada (RF14). A revisão
 * das detecções continua nas Evidências do BrandTrack.
 *
 * Nada aqui anima durante a análise (BP-7.06): o progresso é texto e uma
 * barra sem transição.
 */
const ExposicaoDeMarcaDaEdicao = ({ propertyId, podeAnalisar }: Props) => {
  const midiasQuery = useMidiasDaEdicao(propertyId);
  const exposicaoQuery = useExposicaoDaEdicao(propertyId);
  const { preparar, analisar, parar, progresso } = useAnaliseDeExposicao(propertyId);
  const [emAndamento, setEmAndamento] = useState<string | null>(null);
  const [confirmacao, setConfirmacao] = useState<{ midia: MidiaDaEdicaoRow; preparo: Preparo } | null>(null);

  const videos = useMemo(
    () =>
      (midiasQuery.data ?? [])
        .filter((m) => m.kind === "video" && !m.archived_at && m.status === "pronto")
        .sort((a, b) => a.file_name.localeCompare(b.file_name, "pt-BR", { numeric: true })),
    [midiasQuery.data],
  );
  const analisePorMidia = useMemo(
    () => new Map((exposicaoQuery.data?.analises ?? []).map((a) => [a.edition_media_id, a])),
    [exposicaoQuery.data],
  );
  const marcas = exposicaoQuery.data?.marcas ?? [];

  const avisar = async (erro: unknown, titulo: string) => {
    if (erro instanceof DOMException && erro.name === "AbortError") return;
    if (erro instanceof ErroDaAnalise && erro.resposta) {
      await avisarErroDeIA(erro.resposta.error, erro.resposta.data, titulo);
      return;
    }
    toast.error(erro instanceof Error ? erro.message : titulo);
  };

  const abrir = async (midia: MidiaDaEdicaoRow, recomecar: boolean) => {
    setEmAndamento(midia.id);
    try {
      const preparo = await preparar(midia, { recomecar });
      setConfirmacao({ midia, preparo });
    } catch (erro) {
      await avisar(erro, "Não foi possível preparar a análise");
    } finally {
      setEmAndamento(null);
    }
  };

  const confirmar = async () => {
    if (!confirmacao) return;
    const { midia, preparo } = confirmacao;
    setConfirmacao(null);
    setEmAndamento(midia.id);
    try {
      await analisar(midia.id, preparo);
      toast.success(`Análise de "${midia.file_name}" atualizada`);
    } catch (erro) {
      await avisar(erro, "A análise parou");
    } finally {
      setEmAndamento(null);
    }
  };

  if (midiasQuery.isLoading || exposicaoQuery.isLoading) return <LoadingSkeleton />;

  const estimativa = confirmacao?.preparo.estimativa;
  const retomando = !!confirmacao && confirmacao.preparo.inicio > 0;

  return (
    <Card role="region" aria-labelledby={`exposicao-de-marca-${propertyId}`}>
      <CardHeader>
        <CardTitle id={`exposicao-de-marca-${propertyId}`} className="text-lg">
          Exposição de marca
        </CardTitle>
        <CardDescription>
          Tempo em tela, % da tela e BES de cada marca nos vídeos desta edição, lidos pela IA na versão de análise. As
          detecções passam pela revisão humana em{" "}
          <Link to="/dashboard/brandtrack/evidencias" className="font-medium text-primary underline-offset-4 hover:underline">
            Evidências do BrandTrack
          </Link>
          ; rejeitadas não entram na conta.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {exposicaoQuery.isError ? (
          <p className="text-sm text-destructive">Não foi possível carregar a exposição de marca. Recarregue a página.</p>
        ) : marcas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {analisePorMidia.size === 0
              ? "Nenhum vídeo analisado ainda."
              : "Nenhuma marca encontrada nos vídeos analisados."}
          </p>
        ) : (
          <ListaResponsiva
            moldura={false}
            nomeDoItem="marca"
            itens={marcas}
            chave={(m) => m.marca}
            colunas={[
              {
                id: "marca",
                cabecalho: "Marca",
                papel: "titulo",
                className: "font-medium",
                celula: (m) => (
                  <span className="flex items-center gap-2">
                    {m.marca}
                    {m.patrocinador && <Badge variant="secondary">Patrocinador</Badge>}
                  </span>
                ),
              },
              { id: "tempo", cabecalho: "Tempo em tela", rotulo: "Tempo", celula: (m) => formatarTempoEmTela(m.tempoEmTela) },
              {
                id: "tela",
                cabecalho: "% da tela",
                rotulo: "Tela",
                celula: (m) => `${m.telaMedia.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`,
              },
              { id: "bes", cabecalho: "BES", rotulo: "BES", celula: (m) => m.bes.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) },
              {
                id: "revisao",
                cabecalho: "Revisão",
                papel: "status",
                celula: (m) =>
                  m.pendentes > 0 ? (
                    <Badge variant="outline">
                      {formatarNumero(m.pendentes)} de {formatarNumero(m.aparicoes)} a revisar
                    </Badge>
                  ) : (
                    <Badge variant="outline">Revisada</Badge>
                  ),
              },
            ]}
          />
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-medium">Vídeos da edição</h3>
          {videos.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Os vídeos aparecem aqui quando o envio termina e a versão de análise fica pronta.
            </p>
          ) : (
            <ul className="divide-y rounded-md border">
              {videos.map((midia) => {
                const analise = analisePorMidia.get(midia.id);
                const { rotulo, variante } = situacao(analise);
                const ocupado = emAndamento === midia.id;
                const parcial = !!analise && analise.status !== "completed" && (analise.analyzed_until_seconds ?? 0) > 0;
                return (
                  <li key={midia.id} className="space-y-2 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <Film className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{midia.file_name}</span>
                      <Badge variant={variante}>{rotulo}</Badge>
                      {podeAnalisar &&
                        (ocupado && progresso && progresso.etapa === "analisando" ? (
                          <Button size="sm" variant="outline" onClick={parar}>
                            <Square className="mr-1.5 h-4 w-4" /> Parar
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant={analise?.status === "completed" ? "outline" : "default"}
                            disabled={!!emAndamento}
                            onClick={() => abrir(midia, false)}
                          >
                            <ScanEye className="mr-1.5 h-4 w-4" />
                            {analise?.status === "completed" ? "Analisar de novo" : parcial ? "Continuar análise" : "Analisar marcas"}
                          </Button>
                        ))}
                    </div>
                    {analise?.status === "failed" && analise.error_message && !ocupado && (
                      <p className="text-xs text-destructive">{analise.error_message}</p>
                    )}
                    {ocupado && progresso && (
                      <div className="space-y-1" role="status" aria-live="polite">
                        <p className="text-xs text-muted-foreground">{textoDoProgresso(progresso)}</p>
                        {progresso.total > 0 && (
                          <div className="h-1.5 w-full overflow-hidden rounded bg-muted">
                            <div
                              className="h-full bg-primary"
                              style={{ width: `${Math.round((progresso.feitos / progresso.total) * 100)}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </CardContent>

      <ResponsiveDialog open={!!confirmacao} onOpenChange={(aberto) => !aberto && setConfirmacao(null)}>
        <ResponsiveDialogContent>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Analisar marcas em "{confirmacao?.midia.file_name}"</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {retomando
                ? "A análise continua de onde parou. O que já foi analisado fica."
                : "A IA lê um quadro a cada 10 segundos e um a cada troca de cena. A análise anterior deste vídeo, se houver, é substituída."}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          {estimativa && (
            <ResponsiveDialogBody>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Quadros a analisar</dt>
                  <dd className="font-medium">{formatarNumero(estimativa.quadros)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Chave de IA</dt>
                  <dd className="text-right font-medium">
                    {estimativa.chave === "organizacao" ? "Da sua organização" : "Da plataforma BrandPlay"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Consumo estimado</dt>
                  <dd className="text-right font-medium">
                    {estimativa.custo_estimado_brl !== null ? `cerca de ${brl(estimativa.custo_estimado_brl)}` : "sem histórico para estimar"}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                {estimativa.custo_estimado_brl !== null
                  ? "Pela média das últimas análises do BrandTrack na organização."
                  : "O valor aparece para owner e admin depois das primeiras análises."}{" "}
                Deixe esta aba aberta: a análise roda no navegador e, se parar, continua de onde parou.
              </p>
            </ResponsiveDialogBody>
          )}
          <ResponsiveDialogFooter>
            {retomando && confirmacao && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  const midia = confirmacao.midia;
                  setConfirmacao(null);
                  void abrir(midia, true);
                }}
              >
                Recomeçar do zero
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setConfirmacao(null)}>
              Cancelar
            </Button>
            <Button type="button" onClick={confirmar}>
              {retomando ? "Continuar" : "Analisar"}
            </Button>
          </ResponsiveDialogFooter>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </Card>
  );
};

export default ExposicaoDeMarcaDaEdicao;
