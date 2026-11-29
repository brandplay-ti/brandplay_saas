import * as React from "react";
import { TabsList } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

/**
 * `TabsList` para telas com muitas abas (MOB-13, plano-versao-mobile.md).
 *
 * No celular as abas ficam numa faixa só, com rolagem lateral, em vez de
 * quebrar em 3–4 linhas antes do conteúdo; a aba ativa rola para a vista
 * quando muda (clique, teclado ou link). No desktop continua quebrando linha,
 * como antes. Uso: troque `<TabsList className="flex-wrap h-auto">` por
 * `<AbasRolaveis>`, com os mesmos `TabsTrigger` dentro.
 */
export const AbasRolaveis = React.forwardRef<
  React.ElementRef<typeof TabsList>,
  React.ComponentPropsWithoutRef<typeof TabsList>
>(({ className, ...props }, ref) => {
  const interno = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const lista = interno.current;
    if (!lista) return;
    const mostrarAtiva = () => {
      const ativa = lista.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (!ativa || lista.scrollWidth <= lista.clientWidth) return;
      // Rola só a faixa (scrollIntoView rolaria a página junto).
      // A lista é `relative`, então offsetLeft da aba já é medido a partir dela.
      const inicio = ativa.offsetLeft;
      const fim = inicio + ativa.offsetWidth;
      if (inicio < lista.scrollLeft) lista.scrollLeft = inicio - 8;
      else if (fim > lista.scrollLeft + lista.clientWidth) lista.scrollLeft = fim - lista.clientWidth + 8;
    };
    mostrarAtiva();
    const observador = new MutationObserver(mostrarAtiva);
    observador.observe(lista, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
    return () => observador.disconnect();
  }, []);

  return (
    <TabsList
      ref={(no) => {
        interno.current = no;
        if (typeof ref === "function") ref(no);
        else if (ref) ref.current = no;
      }}
      className={cn(
        "relative h-auto md:flex-wrap max-md:w-full max-md:justify-start",
        "max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden",
        "max-md:[&>[role=tab]]:min-h-10 max-md:[&>[role=tab]]:shrink-0",
        className,
      )}
      {...props}
    />
  );
});
AbasRolaveis.displayName = "AbasRolaveis";
