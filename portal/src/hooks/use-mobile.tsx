import * as React from "react";

const MOBILE_BREAKPOINT = 768;
const CONSULTA = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

/**
 * Celular abaixo de 768px. Lê o próprio media query (não `innerWidth`) para
 * concordar sempre com as classes `md:` do CSS: com zoom ou emulação de
 * aparelho, os dois podem divergir e a tela misturaria os dois layouts.
 */
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined);

  React.useEffect(() => {
    const mql = window.matchMedia(CONSULTA);
    const onChange = () => setIsMobile(mql.matches);
    mql.addEventListener("change", onChange);
    setIsMobile(mql.matches);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
}
