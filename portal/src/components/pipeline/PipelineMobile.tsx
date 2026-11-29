import { useState } from "react";
import { ArrowRightLeft, Building2, CalendarClock, Check, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/common/ResponsiveDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { clicavel, FOCO_CLICAVEL } from "@/lib/clicavel";
import { isoParaData } from "@/lib/mascaras";
import { cn } from "@/lib/utils";

export interface EtapaDoPipeline<S extends string> {
  id: S;
  label: string;
  color: string;
}

export interface OportunidadeNoCelular<S extends string> {
  id: string;
  brand: string;
  value: number;
  stage: S;
  property_id: string | null;
  assignee_id: string | null;
  expected_close_date: string | null;
}

interface PipelineMobileProps<S extends string, T extends OportunidadeNoCelular<S>> {
  etapas: EtapaDoPipeline<S>[];
  porEtapa: Record<S, T[]>;
  totais: Record<S, number>;
  etapa: S;
  onEtapa: (etapa: S) => void;
  onAbrir: (id: string) => void;
  /** Sem ele (quem só lê o funil), o cartão não mostra "Mover". */
  onMover?: (oportunidade: T, etapa: S) => void;
  nomeDoProjeto: (id: string) => string | null;
  nomeDoResponsavel: (id: string) => string | null;
  formatarValor: (valor: number) => string;
}

/**
 * Pipeline no celular (MOB-11, plano-versao-mobile.md): chips de etapa com
 * quantidade e total, a lista da etapa escolhida e a gaveta "Mover para…".
 * A gaveta chama o mesmo `moveOpportunityToStage` do arraste, então o
 * checklist da etapa e o motivo da perda continuam valendo. Sem arraste:
 * rolar a lista com o dedo não move cartão.
 */
export function PipelineMobile<S extends string, T extends OportunidadeNoCelular<S>>({
  etapas,
  porEtapa,
  totais,
  etapa,
  onEtapa,
  onAbrir,
  onMover,
  nomeDoProjeto,
  nomeDoResponsavel,
  formatarValor,
}: PipelineMobileProps<S, T>) {
  const [movendo, setMovendo] = useState<T | null>(null);
  const atual = etapas.find((e) => e.id === etapa) ?? etapas[0];
  const itens = porEtapa[atual.id] ?? [];

  return (
    <div className="space-y-3">
      <ul
        aria-label="Etapas do funil"
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {etapas.map((e) => {
          const ativa = e.id === atual.id;
          return (
            <li key={e.id} className="shrink-0">
              <button
                type="button"
                aria-pressed={ativa}
                onClick={() => onEtapa(e.id)}
                className={cn(
                  "flex min-h-11 flex-col items-start rounded-lg border px-3 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  ativa ? "border-primary bg-primary/10" : "border-border bg-background",
                )}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <span className={cn("h-2 w-2 rounded-full", e.color)} aria-hidden />
                  {e.label}
                  <span className="text-xs text-muted-foreground">{(porEtapa[e.id] ?? []).length}</span>
                </span>
                <span className="text-xs text-muted-foreground">{formatarValor(totais[e.id] ?? 0)}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {itens.length === 0 ? (
        <EmptyState title={`Nada em ${atual.label}`} description="Escolha outra etapa ou ajuste os filtros." />
      ) : (
        <ul className="space-y-2" aria-label={`Oportunidades em ${atual.label}`}>
          {itens.map((o) => {
            const projeto = o.property_id ? nomeDoProjeto(o.property_id) : null;
            const responsavel = o.assignee_id ? nomeDoResponsavel(o.assignee_id) : null;
            return (
              <li key={o.id}>
                <Card className="flex items-stretch">
                  <div className={cn("min-w-0 flex-1 rounded-lg p-3", FOCO_CLICAVEL)} {...clicavel(() => onAbrir(o.id))}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 break-words text-sm font-medium">{o.brand}</p>
                      <p className="shrink-0 text-sm font-semibold text-primary">{formatarValor(Number(o.value) || 0)}</p>
                    </div>
                    <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                      {projeto && (
                        <p className="flex items-center gap-1 truncate">
                          <Building2 className="h-3 w-3 shrink-0" aria-hidden /> {projeto}
                        </p>
                      )}
                      {responsavel && (
                        <p className="flex items-center gap-1 truncate">
                          <UserRound className="h-3 w-3 shrink-0" aria-hidden /> {responsavel}
                        </p>
                      )}
                      {o.expected_close_date && (
                        <p className="flex items-center gap-1">
                          <CalendarClock className="h-3 w-3 shrink-0" aria-hidden /> Fechamento{" "}
                          {isoParaData(o.expected_close_date)}
                        </p>
                      )}
                    </div>
                  </div>
                  {onMover && (
                    <Button
                      variant="ghost"
                      className="h-auto shrink-0 flex-col gap-0.5 rounded-l-none border-l border-border px-3 text-[11px]"
                      onClick={() => setMovendo(o)}
                      aria-label={`Mover ${o.brand} de etapa`}
                    >
                      <ArrowRightLeft className="h-4 w-4" aria-hidden />
                      Mover
                    </Button>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <ResponsiveDialog open={!!movendo} onOpenChange={(aberto) => !aberto && setMovendo(null)}>
        <ResponsiveDialogContent className="sm:max-w-sm">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Mover para…</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>{movendo?.brand}</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <ResponsiveDialogBody className="pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <ul className="space-y-1">
              {etapas.map((e) => {
                const daVez = movendo?.stage === e.id;
                return (
                  <li key={e.id}>
                    <Button
                      variant="ghost"
                      disabled={daVez}
                      className="h-12 w-full justify-start gap-3 text-base"
                      onClick={() => {
                        const alvo = movendo;
                        setMovendo(null);
                        if (alvo && onMover) onMover(alvo, e.id);
                      }}
                    >
                      <span className={cn("h-2.5 w-2.5 rounded-full", e.color)} aria-hidden />
                      {e.label}
                      {daVez && (
                        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                          <Check className="h-3.5 w-3.5" aria-hidden /> etapa atual
                        </span>
                      )}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </ResponsiveDialogBody>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </div>
  );
}
