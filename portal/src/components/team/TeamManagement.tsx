import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { Loader2, Mail, UserPlus, Shield, Trash2, Copy, Check, RotateCcw, X, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { PasswordInput } from "@/components/PasswordInput";
import { useEquipesDeTrabalho } from "@/hooks/useEquipesDeTrabalho";
import { equipesPorPessoa } from "@/lib/equipes";
import { usePlanLimitNotice } from "@/hooks/usePlanLimitNotice";
import { readEdgeFunctionError } from "@/lib/edgeFunctionError";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
} from "@/components/common/ResponsiveDialog";
import { ListaResponsiva } from "@/components/common/ListaResponsiva";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useOrganization, type OrgRole } from "@/hooks/useOrganization";
import { useConfirm } from "@/hooks/useConfirm";

const ROLE_LABEL: Record<OrgRole, string> = {
  owner: "Proprietário",
  admin: "Administrador",
  comercial: "Comercial",
  operacional: "Operacional",
  financeiro: "Financeiro",
};

const ROLE_DESC: Record<OrgRole, string> = {
  owner: "Controle total da organização",
  admin: "Gerencia equipe e todos os módulos",
  comercial: "CRM, propostas, contratos e cotas",
  operacional: "Entregas, projetos e ativos",
  financeiro: "Contratos, parcelas e relatórios",
};

const ROLE_OPTIONS: OrgRole[] = ["admin", "comercial", "operacional", "financeiro"];

type Member = {
  id: string;
  user_id: string;
  role: OrgRole;
  status: string;
  created_at: string;
  profile?: { full_name: string | null } | null;
  email?: string;
};

type Invite = {
  id: string;
  email: string;
  role: OrgRole;
  status: string;
  expires_at: string;
  token: string;
  created_at: string;
};

export type ControleDeEdicao = {
  salvar: () => Promise<boolean>;
  descartar: () => void;
};

/** Equipes de trabalho que o convite leva (0042): a pessoa entra nelas ao aceitar. */
function EscolhaDeEquipes({
  equipes,
  valor,
  onChange,
  prefixo,
}: {
  equipes: { id: string; name: string }[];
  valor: string[];
  onChange: (ids: string[]) => void;
  prefixo: string;
}) {
  if (equipes.length === 0) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Equipes de trabalho (opcional)</legend>
      <div className="max-h-40 space-y-1.5 overflow-y-auto">
        {equipes.map((e) => (
          <div key={e.id} className="flex items-center gap-2">
            <Checkbox
              id={`${prefixo}-${e.id}`}
              checked={valor.includes(e.id)}
              onCheckedChange={(marcado) =>
                onChange(marcado === true ? [...valor, e.id] : valor.filter((id) => id !== e.id))
              }
            />
            <Label htmlFor={`${prefixo}-${e.id}`} className="font-normal">
              {e.name}
            </Label>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">A pessoa entra nessas equipes quando aceitar o convite.</p>
    </fieldset>
  );
}

export const TeamManagement = forwardRef<ControleDeEdicao, { editando: boolean }>(function TeamManagement(
  { editando },
  ref,
) {
  const confirm = useConfirm();
  const { orgId, isAdmin, role: myRole, loading: orgLoading } = useOrganization();
  const avisarLimiteDoPlano = usePlanLimitNotice();

  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Invite form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrgRole>("comercial");
  const [inviteOpen, setInviteOpen] = useState(false);

  // Create form
  const [createOpen, setCreateOpen] = useState(false);
  const [createEmail, setCreateEmail] = useState("");
  const [createName, setCreateName] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [createRole, setCreateRole] = useState<OrgRole>("comercial");

  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [papeis, setPapeis] = useState<Record<string, OrgRole>>({});

  // Equipes de trabalho: coluna, filtro e equipes do convite.
  const { data: dadosEquipes } = useEquipesDeTrabalho(orgId);
  const equipesAtivas = (dadosEquipes?.equipes ?? []).filter((e) => e.status === "ativo");
  const equipesDe = equipesPorPessoa(dadosEquipes?.equipes ?? [], dadosEquipes?.membros ?? []);
  const [filtroEquipe, setFiltroEquipe] = useState("todas");
  const [inviteTeams, setInviteTeams] = useState<string[]>([]);
  const [createTeams, setCreateTeams] = useState<string[]>([]);

  const load = async () => {
    if (!orgId) return;
    setLoading(true);
    const [m, i] = await Promise.all([
      supabase
        .from("organization_members")
        .select("id, user_id, role, status, created_at")
        .eq("organization_id", orgId)
        .order("created_at", { ascending: true }),
      supabase
        .from("organization_invites")
        .select("id, email, role, status, expires_at, token, created_at")
        .eq("organization_id", orgId)
        .eq("status", "pendente")
        .order("created_at", { ascending: false }),
    ]);
    const rawMembers = (m.data as any[]) ?? [];
    const userIds = rawMembers.map((r) => r.user_id);
    let profileMap: Record<string, { full_name: string | null }> = {};
    if (userIds.length) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", userIds);
      profileMap = Object.fromEntries((profs ?? []).map((p: any) => [p.id, { full_name: p.full_name }]));
    }
    setMembers(rawMembers.map((r) => ({ ...r, profile: profileMap[r.user_id] ?? null })));
    setInvites((i.data as any) ?? []);
    setLoading(false);
  };

  useEffect(() => {
    setPapeis({});
    if (orgId) load();
  }, [orgId]);

  const papelDe = (membro: Member) => (editando ? papeis[membro.id] ?? membro.role : membro.role);

  const callFn = async (payload: any) => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("manage-team-access", { body: payload });
    setBusy(false);
    if (error || data?.error) {
      // O corpo do erro traz a mensagem real da função; `error.message` é só
      // "non-2xx status code".
      const corpo = await readEdgeFunctionError(error, data);
      if (avisarLimiteDoPlano(corpo)) return false;
      toast.error("Erro", { description: corpo.error || "Falha na operação" });
      return false;
    }
    return true;
  };

  useImperativeHandle(ref, () => ({
    descartar: () => setPapeis({}),
    salvar: async () => {
      const pendentes = members.filter((membro) => papeis[membro.id] && papeis[membro.id] !== membro.role);
      if (pendentes.length === 0) {
        setPapeis({});
        return true;
      }
      const restantes = { ...papeis };
      let salvou = false;
      for (const membro of pendentes) {
        const papel = restantes[membro.id];
        const ok = await callFn({
          action: "update_role",
          member_id: membro.id,
          role: papel,
          organization_id: orgId,
        });
        if (!ok) {
          setPapeis(restantes);
          await load();
          return false;
        }
        delete restantes[membro.id];
        salvou = true;
      }
      setPapeis({});
      if (salvou) toast.success(pendentes.length === 1 ? "Papel atualizado" : "Papéis atualizados");
      await load();
      return true;
    },
  }));

  const handleInvite = async () => {
    if (!inviteEmail.trim()) return;
    const ok = await callFn({
      action: "invite",
      email: inviteEmail.trim(),
      role: inviteRole,
      organization_id: orgId,
      team_ids: inviteTeams,
    });
    if (ok) {
      toast.success("Convite enviado", { description: "A pessoa entra na organização quando aceitar." });
      setInviteEmail("");
      setInviteTeams([]);
      setInviteOpen(false);
      load();
    }
  };

  const handleCreate = async () => {
    if (!createEmail.trim() || createPassword.length < 6) {
      toast.error("Preencha e-mail e senha (mín. 6)");
      return;
    }
    const ok = await callFn({
      action: "create_user",
      email: createEmail.trim(),
      password: createPassword,
      full_name: createName,
      role: createRole,
      organization_id: orgId,
      team_ids: createTeams,
    });
    if (ok) {
      toast.success("Usuário criado", { description: "E-mail enviado com credenciais." });
      setCreateEmail("");
      setCreateTeams([]);
      setCreateName("");
      setCreatePassword("");
      setCreateOpen(false);
      load();
    }
  };

  const handleRevoke = async (memberId: string) => {
    const confirmado = await confirm({
      title: "Revogar acesso deste membro?",
      confirmLabel: "Revogar acesso",
      destructive: true,
    });
    if (!confirmado) return;
    const ok = await callFn({
      action: "revoke",
      member_id: memberId,
      organization_id: orgId,
    });
    if (ok) {
      toast.success("Acesso revogado");
      load();
    }
  };

  const handleReactivate = async (memberId: string) => {
    const ok = await callFn({
      action: "reactivate",
      member_id: memberId,
      organization_id: orgId,
    });
    if (ok) {
      toast.success("Acesso reativado");
      load();
    }
  };

  const handleResendInvite = async (inviteId: string) => {
    const ok = await callFn({
      action: "resend_invite",
      invite_id: inviteId,
      organization_id: orgId,
    });
    if (ok) {
      toast.success("Convite reenviado");
      load();
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    const confirmado = await confirm({
      title: "Cancelar este convite?",
      confirmLabel: "Cancelar convite",
      cancelLabel: "Voltar",
      destructive: true,
    });
    if (!confirmado) return;
    const ok = await callFn({
      action: "revoke_invite",
      invite_id: inviteId,
      organization_id: orgId,
    });
    if (ok) {
      toast.success("Convite cancelado");
      load();
    }
  };

  const copyInviteLink = (token: string, email: string) => {
    const link = `${window.location.origin}/auth?invite=${token}&email=${encodeURIComponent(email)}`;
    navigator.clipboard.writeText(link);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  };

  if (orgLoading || loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">
          <Shield className="h-8 w-8 mx-auto mb-2 opacity-50" />
          Apenas administradores podem gerenciar a equipe. Seu papel: <Badge variant="outline">{ROLE_LABEL[myRole!]}</Badge>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Membros da equipe</CardTitle>
            <CardDescription>{members.filter((m) => m.status === "ativo").length} membro(s) ativo(s)</CardDescription>
          </div>
          <div className="flex gap-2">
            <ResponsiveDialog open={inviteOpen} onOpenChange={setInviteOpen}>
              <ResponsiveDialogTrigger asChild>
                <Button variant="outline">
                  <Mail className="h-4 w-4 mr-2" /> Enviar convite
                </Button>
              </ResponsiveDialogTrigger>
              <ResponsiveDialogContent>
                <ResponsiveDialogHeader>
                  <ResponsiveDialogTitle>Convidar por e-mail</ResponsiveDialogTitle>
                  <ResponsiveDialogDescription>O membro receberá um link para criar a conta dele.</ResponsiveDialogDescription>
                </ResponsiveDialogHeader>
                <ResponsiveDialogBody>
                <div className="space-y-3">
                  <div>
                    <Label>E-mail</Label>
                    <Input
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="membro@empresa.com"
                    />
                  </div>
                  <div>
                    <Label>Papel</Label>
                    <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as OrgRole)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ROLE_OPTIONS.map((r) => (
                          <SelectItem key={r} value={r}>
                            <div>
                              <div>{ROLE_LABEL[r]}</div>
                              <div className="text-xs text-muted-foreground">{ROLE_DESC[r]}</div>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <EscolhaDeEquipes equipes={equipesAtivas} valor={inviteTeams} onChange={setInviteTeams} prefixo="convite-equipe" />
                </div>
                </ResponsiveDialogBody>
                <ResponsiveDialogFooter>
                  <Button onClick={handleInvite} disabled={busy}>
                    {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Enviar convite
                  </Button>
                </ResponsiveDialogFooter>
              </ResponsiveDialogContent>
            </ResponsiveDialog>

            <ResponsiveDialog open={createOpen} onOpenChange={setCreateOpen}>
              <ResponsiveDialogTrigger asChild>
                <Button>
                  <UserPlus className="h-4 w-4 mr-2" /> Criar conta
                </Button>
              </ResponsiveDialogTrigger>
              <ResponsiveDialogContent>
                <ResponsiveDialogHeader>
                  <ResponsiveDialogTitle>Criar conta de membro</ResponsiveDialogTitle>
                  <ResponsiveDialogDescription>Defina e-mail e senha temporária. O membro receberá por e-mail.</ResponsiveDialogDescription>
                </ResponsiveDialogHeader>
                <ResponsiveDialogBody>
                <div className="space-y-3">
                  <div>
                    <Label>Nome</Label>
                    <Input value={createName} onChange={(e) => setCreateName(e.target.value)} />
                  </div>
                  <div>
                    <Label>E-mail</Label>
                    <Input type="email" value={createEmail} onChange={(e) => setCreateEmail(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="create-password">Senha temporária (mín. 6 caracteres)</Label>
                    <PasswordInput
                      id="create-password"
                      value={createPassword}
                      onChange={(e) => setCreatePassword(e.target.value)}
                      placeholder="Ex: Bem-vindo123"
                      autoComplete="new-password"
                    />
                  </div>
                  <div>
                    <Label>Papel</Label>
                    <Select value={createRole} onValueChange={(v) => setCreateRole(v as OrgRole)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ROLE_OPTIONS.map((r) => (
                          <SelectItem key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <EscolhaDeEquipes equipes={equipesAtivas} valor={createTeams} onChange={setCreateTeams} prefixo="conta-equipe" />
                </div>
                </ResponsiveDialogBody>
                <ResponsiveDialogFooter>
                  <Button onClick={handleCreate} disabled={busy}>
                    {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Criar conta
                  </Button>
                </ResponsiveDialogFooter>
              </ResponsiveDialogContent>
            </ResponsiveDialog>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {equipesAtivas.length > 0 && (
            <Select value={filtroEquipe} onValueChange={setFiltroEquipe}>
              <SelectTrigger className="w-56 h-8" aria-label="Filtrar por equipe">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas as equipes</SelectItem>
                {equipesAtivas.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {/* Tabela no desktop, cartões no celular (MOB-18). */}
          <ListaResponsiva
            moldura={false}
            nomeDoItem="membro"
            itens={members.filter((m) => filtroEquipe === "todas" || equipesDe.get(m.user_id)?.some((e) => e.id === filtroEquipe))}
            chave={(m) => m.id}
            colunas={[
              { id: "nome", cabecalho: "Nome", papel: "titulo", celula: (m) => <div className="font-medium">{m.profile?.full_name || "—"}</div> },
              {
                id: "papel",
                cabecalho: "Papel",
                papel: "rodape",
                celula: (m) =>
                  m.role === "owner" || !editando ? (
                    <Badge variant={m.role === "owner" ? "secondary" : "outline"}>{ROLE_LABEL[papelDe(m)]}</Badge>
                  ) : (
                    <Select
                      value={papelDe(m)}
                      onValueChange={(v) => setPapeis((atual) => ({ ...atual, [m.id]: v as OrgRole }))}
                      disabled={busy}
                    >
                      <SelectTrigger className="w-40 h-8" aria-label={`Papel de ${m.profile?.full_name || "membro"}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ROLE_OPTIONS.map((r) => (
                          <SelectItem key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ),
              },
              {
                id: "equipes",
                cabecalho: "Equipes",
                celula: (m) => (
                  <div className="flex flex-wrap gap-1">
                    {(equipesDe.get(m.user_id) ?? []).map((e) => (
                      <Badge key={e.id} variant="secondary" className="font-normal">
                        {e.name}
                      </Badge>
                    ))}
                    {!equipesDe.get(m.user_id)?.length && <span className="text-muted-foreground">—</span>}
                  </div>
                ),
                celulaNoCartao: (m) => (equipesDe.get(m.user_id) ?? []).map((e) => e.name).join(", ") || null,
              },
              {
                id: "status",
                cabecalho: "Status",
                papel: "status",
                celula: (m) => <Badge variant={m.status === "ativo" ? "outline" : "destructive"}>{m.status}</Badge>,
              },
              {
                id: "acoes",
                cabecalho: "",
                cabecalhoClassName: "w-12",
                papel: "rodape",
                celula: (m) => (
                  <>
                    {m.role !== "owner" && m.status === "ativo" && (
                      <Button aria-label="Desativar acesso" size="icon" variant="ghost" onClick={() => handleRevoke(m.id)} disabled={busy} title="Desativar acesso">
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                    {m.role !== "owner" && m.status !== "ativo" && (
                      <Button aria-label="Reativar acesso" size="icon" variant="ghost" onClick={() => handleReactivate(m.id)} disabled={busy} title="Reativar acesso">
                        <RotateCcw className="h-4 w-4 text-primary" />
                      </Button>
                    )}
                  </>
                ),
              },
            ]}
          />
        </CardContent>
      </Card>

      {invites.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Convites pendentes</CardTitle>
            <CardDescription>{invites.length} aguardando aceite</CardDescription>
          </CardHeader>
          <CardContent>
            <ListaResponsiva
              moldura={false}
              nomeDoItem="convite"
              itens={invites}
              chave={(i) => i.id}
              colunas={[
                { id: "email", cabecalho: "E-mail", papel: "titulo", celula: (i) => i.email },
                { id: "papel", cabecalho: "Papel", celula: (i) => <Badge variant="outline">{ROLE_LABEL[i.role]}</Badge>, celulaNoCartao: (i) => ROLE_LABEL[i.role] },
                {
                  id: "expira",
                  cabecalho: "Expira",
                  rotulo: "Expira",
                  className: "text-xs text-muted-foreground",
                  celula: (i) => new Date(i.expires_at).toLocaleDateString("pt-BR"),
                },
                {
                  id: "acoes",
                  cabecalho: "Ações",
                  cabecalhoClassName: "w-64 text-right",
                  className: "text-right space-x-2",
                  papel: "rodape",
                  celula: (i) => (
                    <>
                      <Button size="sm" variant="outline" onClick={() => copyInviteLink(i.token, i.email)}>
                        {copiedToken === i.token ? (
                          <><Check className="h-3.5 w-3.5 mr-1" /> Copiado</>
                        ) : (
                          <><Copy className="h-3.5 w-3.5 mr-1" /> Link</>
                        )}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => handleResendInvite(i.id)} disabled={busy}>
                        <RefreshCw className="h-3.5 w-3.5 mr-1" /> Reenviar
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => handleRevokeInvite(i.id)} disabled={busy} aria-label={`Cancelar convite de ${i.email}`}>
                        <X className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </>
                  ),
                },
              ]}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
});
