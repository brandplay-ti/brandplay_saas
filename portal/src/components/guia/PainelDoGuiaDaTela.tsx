import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, CheckCircle2, CircleHelp, Compass, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { GuiaDaTela } from "@/lib/guiasDeTela";
import { urlDoPasso, type SituacaoDoPasso } from "@/lib/primeirosPassos";

type Props = {
  guia: GuiaDaTela;
  /** Passo do guia "Primeiros passos" pelo qual a pessoa chegou. */
  passo: SituacaoDoPasso | null;
  onFechar: () => void;
};

/**
 * Painel "Como funciona esta tela" (BP-49): para que a tela serve, por onde
 * começar e, quando a pessoa veio do guia de primeiros passos, em que passo
 * está e qual é o próximo.
 */
export const PainelDoGuiaDaTela = ({ guia, passo, onFechar }: Props) => (
  <section
    aria-labelledby="guia-da-tela-titulo"
    className="relative rounded-lg border border-primary/30 bg-primary/5 p-4 pr-11 sm:p-5 sm:pr-12"
  >
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="absolute right-2 top-2 h-8 w-8"
      onClick={onFechar}
    >
      <X className="h-4 w-4" />
      <span className="sr-only">Fechar guia da tela</span>
    </Button>

    <div className="flex items-start gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
        <CircleHelp className="h-4 w-4" aria-hidden />
      </div>
      <div className="min-w-0 space-y-3">
        <div>
          <h2 id="guia-da-tela-titulo" className="text-base font-semibold">
            Como funciona: {guia.titulo}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{guia.oQueE}</p>
        </div>

        <ol className="list-decimal space-y-1 pl-5 text-sm" aria-label="Por onde começar">
          {guia.comoComecar.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>

        {passo && <BarraDoPasso passo={passo} />}

        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={passo?.atual.concluido ? "outline" : "default"} onClick={onFechar}>
            Entendi
          </Button>
          {passo && (
            <Button asChild size="sm" variant="ghost" className="gap-1.5">
              <Link to="/dashboard">
                <ArrowLeft className="h-3.5 w-3.5" /> Voltar ao guia
              </Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  </section>
);

const BarraDoPasso = ({ passo }: { passo: SituacaoDoPasso }) => {
  const { atual, numero, total, proximo } = passo;
  return (
    <div
      className="flex flex-col gap-3 rounded-md border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
      aria-live="polite"
    >
      <div className="flex min-w-0 items-start gap-2">
        {atual.concluido ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        ) : (
          <Compass className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <div className="min-w-0 text-sm">
          <p className="font-medium">
            {numero !== null ? `Passo ${numero} de ${total}: ` : "Quando quiser: "}
            {atual.titulo}
          </p>
          <p className="text-xs text-muted-foreground">
            {atual.concluido
              ? proximo
                ? "Passo concluído. Siga para o próximo quando quiser."
                : "Passo concluído. Você terminou os primeiros passos."
              : "O passo se marca sozinho assim que o cadastro for salvo."}
          </p>
        </div>
      </div>
      {atual.concluido && proximo && (
        <Button asChild size="sm" className="shrink-0 gap-1.5 self-start sm:self-center">
          <Link to={urlDoPasso(proximo)}>
            Próximo: {proximo.titulo} <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
      )}
    </div>
  );
};

/** Botão que reabre o painel; fica nas ações do cabeçalho da tela. */
export const BotaoDoGuiaDaTela = ({ onAbrir, aberto }: { onAbrir: () => void; aberto: boolean }) => (
  <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={onAbrir} aria-expanded={aberto}>
    <CircleHelp className="h-4 w-4" /> Como funciona esta tela
  </Button>
);
