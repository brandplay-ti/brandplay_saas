import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { OrganizationSwitcher } from '@/components/organization/OrganizationSwitcher';
import { ClientSelector } from '@/components/admin/ClientSelector';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useOrganization } from '@/hooks/useOrganization';
import { usePlatformRole } from '@/hooks/usePlatformAdmin';
import { gruposVisiveis, urlAtiva } from '@/lib/navegacao';
import { cn } from '@/lib/utils';

interface MenuMobileProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Tela do "Mais" no celular (MOB-02, plano-versao-mobile.md): organização
 * ativa no topo, todos os grupos do menu como chips e a conta no rodapé. Lê
 * `gruposVisiveis`, como a barra lateral, então mostra os mesmos itens para o
 * mesmo usuário. Esconder um item é só experiência: quem barra é a RLS.
 */
export function MenuMobile({ open, onOpenChange }: MenuMobileProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { can, clientType, isAdmin, loading } = useOrganization();
  const { isPlatformStaff } = usePlatformRole();

  const grupos = gruposVisiveis({
    can,
    clientType,
    isAdmin,
    loading,
    isPlatformAdmin: isPlatformStaff,
  });
  const ativa = urlAtiva(grupos, pathname);
  const nome = user?.user_metadata?.full_name || 'Usuário';

  const sair = async () => {
    onOpenChange(false);
    await supabase.auth.signOut();
    toast.success('Sessão encerrada');
    navigate('/', { replace: true });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="flex h-[100dvh] flex-col gap-0 p-0 pb-[env(safe-area-inset-bottom)]"
      >
        <SheetHeader className="space-y-1 border-b border-border px-4 py-3 text-left">
          <SheetTitle className="text-base">Menu</SheetTitle>
          <SheetDescription className="sr-only">
            Todas as áreas do painel e a sua conta
          </SheetDescription>
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <OrganizationSwitcher mostrarNome />
            {isPlatformStaff && <ClientSelector className="max-w-full" />}
          </div>
        </SheetHeader>

        <nav aria-label="Menu completo" className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          {grupos.map((grupo) => (
            <section key={grupo.label} aria-labelledby={`menu-grupo-${grupo.label}`}>
              <h2
                id={`menu-grupo-${grupo.label}`}
                className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                {grupo.label}
              </h2>
              <ul className="flex flex-wrap gap-2">
                {grupo.items.map((item) => {
                  const atual = item.url === ativa;
                  return (
                    <li key={item.url}>
                      <Link
                        to={item.url}
                        onClick={() => onOpenChange(false)}
                        aria-current={atual ? 'page' : undefined}
                        className={cn(
                          'inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          atual
                            ? 'border-primary bg-primary/10 font-semibold text-primary'
                            : 'border-border bg-background text-foreground hover:bg-muted',
                        )}
                      >
                        <item.icon className="h-4 w-4" aria-hidden />
                        {item.title}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>

        <footer className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{nome}</p>
            <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
          </div>
          <Button variant="outline" onClick={sair} className="shrink-0 text-destructive">
            <LogOut className="h-4 w-4" aria-hidden /> Sair
          </Button>
        </footer>
      </SheetContent>
    </Sheet>
  );
}
