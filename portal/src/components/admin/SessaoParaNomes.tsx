import { Eye, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { HORAS_DOS_NOMES, useAbrirSessaoParaNomes } from "@/hooks/useArmazenamentoAdmin";
import type { ActiveSupportSession } from "@/hooks/usePlatformAdmin";

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * Aviso da D-B (BP-54.17) no detalhe do armazenamento: sem sessão de suporte
 * no cliente, projeto, edição e arquivo aparecem por número e id; o botão abre
 * uma sessão de 2 horas, auditada. Com a sessão, diz até quando os nomes
 * aparecem. A regra vale no banco (`admin_armazenamento_nomes`), não aqui.
 */
export function SessaoParaNomes({
  orgId,
  orgNome,
  sessao,
  erroDosNomes,
}: {
  orgId: string;
  orgNome: string;
  sessao: ActiveSupportSession | null;
  erroDosNomes: boolean;
}) {
  const abrir = useAbrirSessaoParaNomes();
  const aqui = sessao?.organization_id === orgId ? sessao : null;
  const outra = sessao && !aqui ? sessao : null;

  if (aqui) {
    return (
      <Card>
        <CardContent className="flex items-start gap-3 py-4 text-sm">
          <Eye className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p>
            {erroDosNomes
              ? "Não foi possível carregar os nomes. A lista segue por número e id."
              : `Nomes visíveis pela sessão de suporte até ${hora(aqui.expires_at)}. Cada leitura fica na auditoria.`}
          </p>
        </CardContent>
      </Card>
    );
  }

  const confirmar = async () => {
    try {
      await abrir.mutateAsync(orgId);
      toast.success(`Sessão de suporte aberta por ${HORAS_DOS_NOMES} horas.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível abrir a sessão de suporte.");
    }
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 py-4 text-sm md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3">
          <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p>
            Projeto, edição e arquivo aparecem por número e id. Os nomes e os envios por usuário só aparecem com
            sessão de suporte neste cliente.
          </p>
        </div>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" disabled={abrir.isPending} className="shrink-0">
              {abrir.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Ver nomes
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Abrir sessão de suporte em {orgNome}?</AlertDialogTitle>
              <AlertDialogDescription>
                A sessão dura {HORAS_DOS_NOMES} horas e dá acesso aos dados deste cliente como admin. A abertura e cada
                leitura dos nomes ficam na auditoria da plataforma.
                {outra ? ` A sessão aberta em ${outra.organization_name} será encerrada.` : ""}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={confirmar}>Abrir sessão</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
