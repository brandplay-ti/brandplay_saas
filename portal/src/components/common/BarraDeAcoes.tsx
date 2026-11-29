import type { LucideIcon } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

export interface AcaoDaBarra {
  rotulo: string;
  icone: LucideIcon;
  /** Link (tel:, mailto:, https://wa.me/…). Externo abre em outra aba. */
  href?: string;
  onClick?: () => void;
  /** Ação principal, em destaque. */
  principal?: boolean;
}

/**
 * Rodapé fixo com 2–4 ações da tela de detalhe, só no celular (MOB-13,
 * plano-versao-mobile.md). Fica acima da barra inferior e reserva o próprio
 * espaço no fim da página. `data-rodape-fixo` faz o botão do assistente subir
 * (index.css). No desktop não renderiza nada.
 */
export function BarraDeAcoes({ acoes, rotulo = "Ações rápidas" }: { acoes: AcaoDaBarra[]; rotulo?: string }) {
  const isMobile = useIsMobile();
  if (!isMobile || acoes.length === 0) return null;

  const classe = (principal?: boolean) =>
    cn(
      "flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      principal ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
    );

  return (
    <>
      {/* Espaço da barra no fim da página, para o último bloco não ficar embaixo dela. */}
      <div aria-hidden className="h-16" />
      <nav
        aria-label={rotulo}
        data-rodape-fixo=""
        className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-border bg-background/95 px-2 py-1.5 backdrop-blur"
      >
        <ul className="flex gap-1">
          {acoes.map((a) => (
            <li key={a.rotulo} className="flex flex-1">
              {a.href ? (
                <a
                  href={a.href}
                  className={classe(a.principal)}
                  {...(a.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                >
                  <a.icone className="h-4 w-4" aria-hidden />
                  {a.rotulo}
                </a>
              ) : (
                <button type="button" onClick={a.onClick} className={classe(a.principal)}>
                  <a.icone className="h-4 w-4" aria-hidden />
                  {a.rotulo}
                </button>
              )}
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
