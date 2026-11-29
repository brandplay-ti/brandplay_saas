import { useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/common/ResponsiveDialog";
import { cn } from "@/lib/utils";

export interface ChipDeFiltro {
  id: string;
  rotulo: string;
  ativo: boolean;
  onToggle: () => void;
  /** Quantidade ao lado do rótulo (ex.: atrasadas). */
  contagem?: number;
}

interface FiltrosMobileProps {
  /** Filtros rápidos, em uma faixa com rolagem lateral. */
  chips?: ChipDeFiltro[];
  /** Campos dos filtros avançados, mostrados na gaveta. */
  avancados?: ReactNode;
  /** Quantos filtros avançados estão ativos (aparece no botão). */
  ativosAvancados?: number;
  onLimparAvancados?: () => void;
  /** Conteúdo extra à direita do botão (ex.: menu de relatórios). */
  extra?: ReactNode;
  className?: string;
}

/**
 * Filtros de listagem no celular (MOB-05, plano-versao-mobile.md): chips de
 * filtro rápido e um botão "Filtros (n)" que abre os avançados numa gaveta.
 * Não guarda estado: a página passa os valores e setters do `useFiltroSalvo`,
 * então o filtro escolhido no celular é o mesmo do desktop para a mesma
 * organização (`brandplay:filtros:<org>:<tela>`).
 */
export function FiltrosMobile({
  chips = [],
  avancados,
  ativosAvancados = 0,
  onLimparAvancados,
  extra,
  className,
}: FiltrosMobileProps) {
  const [aberto, setAberto] = useState(false);

  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      {chips.length > 0 && (
        <ul aria-label="Filtros rápidos" className="-mx-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {chips.map((chip) => (
            <li key={chip.id} className="shrink-0">
              <button
                type="button"
                aria-pressed={chip.ativo}
                onClick={chip.onToggle}
                className={cn(
                  "inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11",
                  chip.ativo
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-foreground hover:bg-muted",
                )}
              >
                {chip.rotulo}
                {chip.contagem !== undefined && chip.contagem > 0 && (
                  <span className={cn("text-xs", chip.ativo ? "opacity-90" : "text-muted-foreground")}>
                    {chip.contagem}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {avancados && (
        <Button
          type="button"
          variant={ativosAvancados > 0 ? "default" : "outline"}
          className="shrink-0"
          onClick={() => setAberto(true)}
          aria-haspopup="dialog"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          {ativosAvancados > 0 ? `Filtros (${ativosAvancados})` : "Filtros"}
        </Button>
      )}
      {extra}

      {avancados && (
        <ResponsiveDialog open={aberto} onOpenChange={setAberto}>
          <ResponsiveDialogContent className="sm:max-w-lg">
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>Filtros</ResponsiveDialogTitle>
              <ResponsiveDialogDescription>
                {ativosAvancados > 0
                  ? `${ativosAvancados} filtro${ativosAvancados > 1 ? "s" : ""} ativo${ativosAvancados > 1 ? "s" : ""}`
                  : "Nenhum filtro ativo"}
              </ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <ResponsiveDialogBody className="space-y-4 py-1">{avancados}</ResponsiveDialogBody>
            <ResponsiveDialogFooter>
              {onLimparAvancados && (
                <Button variant="outline" onClick={onLimparAvancados} disabled={ativosAvancados === 0}>
                  <X className="h-4 w-4" aria-hidden /> Limpar
                </Button>
              )}
              <Button onClick={() => setAberto(false)}>Ver resultados</Button>
            </ResponsiveDialogFooter>
          </ResponsiveDialogContent>
        </ResponsiveDialog>
      )}
    </div>
  );
}
