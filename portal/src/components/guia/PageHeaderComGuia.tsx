import type { ComponentProps } from "react";
import { PageHeader } from "@/components/common/PageHeader";
import { BotaoDoGuiaDaTela, PainelDoGuiaDaTela } from "@/components/guia/PainelDoGuiaDaTela";
import { useGuiaDaTela } from "@/hooks/useGuiaDaTela";
import type { IdDaTela } from "@/lib/guiasDeTela";

type Props = ComponentProps<typeof PageHeader> & { guia: IdDaTela };

/**
 * `PageHeader` das telas do guia de primeiros passos (BP-49): acrescenta o
 * botão "Como funciona esta tela" às ações e o painel logo abaixo.
 */
export const PageHeaderComGuia = ({ guia: tela, actions, ...props }: Props) => {
  const { guia, aberto, passo, abrir, fechar } = useGuiaDaTela(tela);
  return (
    <>
      <PageHeader
        {...props}
        actions={
          <>
            {!aberto && <BotaoDoGuiaDaTela onAbrir={abrir} aberto={aberto} />}
            {actions}
          </>
        }
      />
      {aberto && <PainelDoGuiaDaTela guia={guia} passo={passo} onFechar={fechar} />}
    </>
  );
};
