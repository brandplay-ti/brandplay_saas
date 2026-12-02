import { Link, Outlet, useNavigate } from "react-router-dom";
import { Suspense } from "react";
import { PageLoader } from "@/components/PageLoader";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, Building2, Gauge, HardDrive, LayoutDashboard, Loader2, LogOut, Package, ShieldAlert, Sparkles, Users } from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/Logo";
import { NavLink } from "@/components/NavLink";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { usePlatformRole } from "@/hooks/usePlatformAdmin";
import { ClientSelector } from "@/components/admin/ClientSelector";
import { PLATFORM_ROLE_LABEL } from "@/lib/platformAdmin";

// `somenteSuperadmin`: o Suporte (0046) não vê faturamento, planos, IA nem a
// equipe. Esconder é experiência; as funções do banco recusam.
const NAV = [
  { title: "Visão geral", to: "/admin", icon: LayoutDashboard, end: true, somenteSuperadmin: true },
  { title: "Clientes", to: "/admin/clientes", icon: Building2, end: false, somenteSuperadmin: false },
  { title: "Armazenamento", to: "/admin/armazenamento", icon: HardDrive, end: false, somenteSuperadmin: false },
  { title: "Planos", to: "/admin/planos", icon: Package, end: false, somenteSuperadmin: true },
  { title: "Faturamento", to: "/admin/faturamento", icon: BarChart3, end: false, somenteSuperadmin: true },
  { title: "IA", to: "/admin/ia", icon: Sparkles, end: false, somenteSuperadmin: true },
  { title: "Logs de falhas", to: "/admin/logs-falhas", icon: AlertTriangle, end: false, somenteSuperadmin: true },
  { title: "Equipe", to: "/admin/equipe", icon: Users, end: false, somenteSuperadmin: true },
  { title: "Bancada de vídeo", to: "/admin/bancada-video", icon: Gauge, end: false, somenteSuperadmin: true },
];

/**
 * Área administrativa da plataforma (ADR-0008). A guarda aqui é experiência:
 * quem não é superadmin vê o aviso em vez de telas vazias. A fronteira é o
 * banco — as funções `admin_*` recusam e as policies não devolvem nada.
 */
const AdminLayout = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { role, isPlatformAdmin, isPlatformStaff, loading, error } = usePlatformRole();
  const itens = NAV.filter((item) => isPlatformAdmin || !item.somenteSuperadmin);

  // O link para o painel só aparece para quem também é membro de alguma
  // organização; o superadmin da plataforma não precisa ser.
  const temOrganizacao = useQuery({
    queryKey: ["admin", "has-organization", user?.id ?? null],
    enabled: !!user && isPlatformStaff,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { count, error: erro } = await supabase
        .from("organization_members")
        .select("organization_id", { count: "exact", head: true })
        .eq("user_id", user!.id)
        .eq("status", "ativo");
      if (erro) throw erro;
      return (count ?? 0) > 0;
    },
  });

  const sair = async () => {
    await supabase.auth.signOut();
    toast.success("Sessão encerrada");
    navigate("/", { replace: true });
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-soft">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Verificando acesso" />
      </div>
    );
  }

  if (error || !isPlatformStaff) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-soft p-4">
        <Card className="max-w-md w-full">
          <CardHeader>
            <ShieldAlert className="h-8 w-8 text-destructive mb-2" />
            <CardTitle>Acesso restrito</CardTitle>
            <CardDescription>
              {error
                ? "Não foi possível verificar o acesso. Tente recarregar a página."
                : "A administração da plataforma é exclusiva da equipe do Brandplay."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link to="/dashboard">Ir para o painel</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface-soft">
      <header className="sticky top-0 z-30 border-b border-border bg-background">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 md:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <Logo showWordmark={false} sizeClassName="h-8" />
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-tight">Administração da plataforma</p>
              <p className="text-xs text-muted-foreground truncate">
                {user?.email}
                {role && ` · ${PLATFORM_ROLE_LABEL[role]}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 min-w-0">
            <ClientSelector className="max-w-[16rem]" labelClassName="hidden sm:inline" />
            {temOrganizacao.data && (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/dashboard">Painel da organização</Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={sair} className="gap-2">
              <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Sair</span>
            </Button>
          </div>
        </div>
        <nav aria-label="Administração" className="mx-auto max-w-7xl overflow-x-auto px-2 md:px-4">
          <ul className="flex gap-1">
            {itens.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className="flex items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  activeClassName="border-primary text-foreground font-medium"
                >
                  <item.icon className="h-4 w-4" />
                  {item.title}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="mx-auto max-w-7xl p-4 md:p-8">
        <Suspense fallback={<PageLoader />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
};

export default AdminLayout;
