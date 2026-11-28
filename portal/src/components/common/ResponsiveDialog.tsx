import * as React from 'react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

/**
 * Diálogo que vira gaveta de baixo no celular (MOB-03, plano-versao-mobile.md).
 *
 * Tem as mesmas peças do `Dialog` do shadcn, então migrar um diálogo é trocar
 * os nomes e pôr o formulário dentro de `ResponsiveDialogBody`:
 *
 * - desktop: `Dialog` centrado, com altura máxima e só o corpo rolando;
 * - celular: `Drawer` (vaul) com alça, cabeçalho e rodapé fixos e o corpo
 *   rolando no meio, para o botão de salvar continuar à vista com o teclado
 *   aberto.
 *
 * Os dois prendem o foco e fecham com Esc (ambos são Radix Dialog por baixo).
 * Decide por `useIsMobile`, não por CSS, para montar uma árvore só.
 */

const ModoContext = React.createContext<boolean>(false);
const useModoMobile = () => React.useContext(ModoContext);

interface ResponsiveDialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export function ResponsiveDialog({ children, ...props }: ResponsiveDialogProps) {
  const isMobile = useIsMobile();
  return (
    <ModoContext.Provider value={isMobile}>
      {isMobile ? (
        // Arrastar só pela alça: arrastar o corpo fecharia a gaveta no meio de um
        // formulário (seleção de texto, Select, controles deslizantes).
        <Drawer shouldScaleBackground={false} handleOnly {...props}>
          {children}
        </Drawer>
      ) : (
        <Dialog {...props}>{children}</Dialog>
      )}
    </ModoContext.Provider>
  );
}

export const ResponsiveDialogTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof DialogTrigger>
>((props, ref) => {
  const Trigger = useModoMobile() ? DrawerTrigger : DialogTrigger;
  return <Trigger ref={ref} {...props} />;
});
ResponsiveDialogTrigger.displayName = 'ResponsiveDialogTrigger';

export const ResponsiveDialogClose = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof DialogClose>
>((props, ref) => {
  const Close = useModoMobile() ? DrawerClose : DialogClose;
  return <Close ref={ref} {...props} />;
});
ResponsiveDialogClose.displayName = 'ResponsiveDialogClose';

type ContentProps = React.ComponentPropsWithoutRef<typeof DialogContent>;

/**
 * Conteúdo. `className` vale nos dois modos (ex.: `sm:max-w-2xl` só pesa no
 * desktop). O padding fica nas peças (cabeçalho, corpo e rodapé) para só o
 * corpo rolar.
 */
export const ResponsiveDialogContent = React.forwardRef<HTMLDivElement, ContentProps>(
  ({ className, children, ...props }, ref) => {
    if (useModoMobile()) {
      return (
        <DrawerContent
          ref={ref}
          className={cn('max-h-[96dvh] outline-none', className, 'max-w-none')}
          {...props}
        >
          {children}
        </DrawerContent>
      );
    }
    return (
      <DialogContent
        ref={ref}
        className={cn('flex max-h-[90dvh] flex-col gap-0 p-0', className)}
        {...props}
      >
        {children}
      </DialogContent>
    );
  },
);
ResponsiveDialogContent.displayName = 'ResponsiveDialogContent';

export function ResponsiveDialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return useModoMobile() ? (
    <DrawerHeader className={cn('shrink-0 px-4 pb-3 pt-3 text-left', className)} {...props} />
  ) : (
    <DialogHeader className={cn('shrink-0 px-6 pb-4 pr-12 pt-6', className)} {...props} />
  );
}

export const ResponsiveDialogTitle = React.forwardRef<
  HTMLHeadingElement,
  React.ComponentPropsWithoutRef<typeof DialogTitle>
>((props, ref) => {
  const Title = useModoMobile() ? DrawerTitle : DialogTitle;
  return <Title ref={ref} {...props} />;
});
ResponsiveDialogTitle.displayName = 'ResponsiveDialogTitle';

export const ResponsiveDialogDescription = React.forwardRef<
  HTMLParagraphElement,
  React.ComponentPropsWithoutRef<typeof DialogDescription>
>((props, ref) => {
  const Description = useModoMobile() ? DrawerDescription : DialogDescription;
  return <Description ref={ref} {...props} />;
});
ResponsiveDialogDescription.displayName = 'ResponsiveDialogDescription';

/** Corpo rolável entre o cabeçalho e o rodapé fixos. */
export function ResponsiveDialogBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const mobile = useModoMobile();
  return (
    <div
      data-responsive-dialog-body=""
      className={cn(
        'min-h-0 flex-1 overflow-y-auto',
        mobile ? 'px-4 pb-2' : 'px-6 pb-2',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Rodapé fixo. No celular, as ações ocupam a largura toda, com a principal
 * por último (embaixo do polegar) e espaço para a área segura do iPhone.
 */
export function ResponsiveDialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return useModoMobile() ? (
    <DrawerFooter
      className={cn(
        'mt-0 shrink-0 flex-row border-t border-border px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] [&>*]:flex-1',
        className,
      )}
      {...props}
    />
  ) : (
    <DialogFooter
      className={cn('shrink-0 gap-2 border-t border-border px-6 py-4 sm:space-x-0', className)}
      {...props}
    />
  );
}
