import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useOrganization } from "@/hooks/useOrganization";
import { SomenteLeitura } from "@/components/SomenteLeitura";
import { mensagemDeErroDeGravacao } from "@/lib/permissoes";
import { descartarArquivo, enviarArquivoR2, urlDoArquivo } from "@/lib/arquivosR2";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/common/StatusBadge";
import { STATUS_TONE_CLASS, type StatusTone } from "@/lib/statusTone";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/DateInput";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
} from "@/components/common/ResponsiveDialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import {
  Phone, Mail, MessageSquare, StickyNote, Users as UsersIcon,
  FileText, FileSignature, Target, Package, DollarSign, Sparkles,
  Plus, Paperclip, Bell, Trash2, Check,
  type LucideIcon,
} from "lucide-react";

type Type =
  | "reuniao" | "ligacao" | "email" | "whatsapp" | "nota"
  | "proposta" | "contrato" | "oportunidade" | "entrega" | "parcela" | "sistema";

interface Interaction {
  id: string;
  sponsor_id: string;
  type: Type;
  source: "manual" | "auto";
  title: string;
  description: string | null;
  occurred_at: string;
  attachment_url: string | null;
  next_action: string | null;
  next_action_at: string | null;
  next_action_done: boolean;
  metadata: any;
}

const TYPE_UI: Record<Type, { label: string; icon: LucideIcon; tone: StatusTone }> = {
  reuniao:     { label: "Reunião",     icon: UsersIcon,     tone: "info" },
  ligacao:     { label: "Ligação",     icon: Phone,         tone: "success" },
  email:       { label: "E-mail",      icon: Mail,          tone: "brand" },
  whatsapp:    { label: "WhatsApp",    icon: MessageSquare, tone: "success" },
  nota:        { label: "Nota",        icon: StickyNote,    tone: "warning" },
  proposta:    { label: "Proposta",    icon: FileText,      tone: "brand" },
  contrato:    { label: "Contrato",    icon: FileSignature, tone: "info" },
  oportunidade:{ label: "Oportunidade",icon: Target,        tone: "brand" },
  entrega:     { label: "Entrega",     icon: Package,       tone: "warning" },
  parcela:     { label: "Parcela",     icon: DollarSign,    tone: "success" },
  sistema:     { label: "Sistema",     icon: Sparkles,      tone: "neutral" },
};

const MANUAL_TYPES: Type[] = ["reuniao", "ligacao", "email", "whatsapp", "nota"];

interface Props { sponsorId: string }

export function SponsorTimeline({ sponsorId }: Props) {
  const { user } = useAuth();
  // Registrar, concluir e excluir pedem escrita no CRM (BP-29).
  const editable = useOrganization().canWrite("crm");
  const [items, setItems] = useState<Interaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "manual" | "auto">("all");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    type: "reuniao" as Type,
    title: "",
    description: "",
    occurred_at: new Date().toISOString().slice(0, 16),
    next_action: "",
    next_action_at: "",
  });
  const [file, setFile] = useState<File | null>(null);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("sponsor_interactions")
      .select("*")
      .eq("sponsor_id", sponsorId)
      .order("occurred_at", { ascending: false })
      .limit(200);
    if (error) toast.error("Falha ao carregar timeline");
    setItems((data ?? []) as Interaction[]);
    setLoading(false);
  };

  useEffect(() => { load(); }, [sponsorId]);

  const reset = () => {
    setForm({
      type: "reuniao", title: "", description: "",
      occurred_at: new Date().toISOString().slice(0, 16),
      next_action: "", next_action_at: "",
    });
    setFile(null);
  };

  const save = async () => {
    if (!user || !form.title.trim()) {
      toast.error("Informe um título");
      return;
    }
    setSaving(true);
    try {
      let attachment_url: string | null = null;
      if (file) {
        attachment_url = await enviarArquivoR2({ area: "patrocinadores", recursoId: sponsorId, arquivo: file });
      }

      const { error } = await supabase.from("sponsor_interactions").insert({
        sponsor_id: sponsorId,
        owner_id: user.id,
        created_by: user.id,
        type: form.type,
        source: "manual",
        title: form.title.trim(),
        description: form.description.trim() || null,
        occurred_at: new Date(form.occurred_at).toISOString(),
        attachment_url,
        next_action: form.next_action.trim() || null,
        next_action_at: form.next_action_at
          ? new Date(form.next_action_at).toISOString() : null,
      });
      if (error) {
        await descartarArquivo("sponsor-interactions", attachment_url);
        throw error;
      }

      toast.success("Interação registrada");
      setOpen(false);
      reset();
      load();
    } catch (e: any) {
      toast.error(mensagemDeErroDeGravacao(e, "crm", "Falha ao registrar"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    const { error } = await supabase.from("sponsor_interactions").delete().eq("id", id);
    if (error) toast.error("Falha ao excluir", { description: mensagemDeErroDeGravacao(error, "crm") });
    else { toast.success("Removido"); load(); }
  };

  const toggleNextAction = async (it: Interaction) => {
    const { error } = await supabase.from("sponsor_interactions")
      .update({ next_action_done: !it.next_action_done })
      .eq("id", it.id);
    if (error) return toast.error("Falha ao atualizar", { description: mensagemDeErroDeGravacao(error, "crm") });
    load();
  };

  const getAttachUrl = async (path: string) => {
    const url = await urlDoArquivo({ bucket: "sponsor-interactions", caminho: path, validade: 3600 });
    if (url) window.open(url, "_blank", "noopener,noreferrer");
    else toast.error("Não foi possível abrir o anexo");
  };

  const filtered = items.filter((i) =>
    filter === "all" ? true : i.source === filter,
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1">
          {(["all", "manual", "auto"] as const).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? "default" : "outline"}
              onClick={() => setFilter(f)}>
              {f === "all" ? "Tudo" : f === "manual" ? "Manuais" : "Automáticos"}
            </Button>
          ))}
        </div>
        {editable && <ResponsiveDialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); }}>
          <ResponsiveDialogTrigger asChild>
            <Button size="sm"><Plus className="h-4 w-4 mr-2" /> Registrar interação</Button>
          </ResponsiveDialogTrigger>
          <ResponsiveDialogContent className="max-w-lg">
            <ResponsiveDialogHeader><ResponsiveDialogTitle>Nova interação</ResponsiveDialogTitle></ResponsiveDialogHeader>
            <ResponsiveDialogBody>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label>Tipo</Label>
                  <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as Type })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MANUAL_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>{TYPE_UI[t].label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Quando</Label>
                  <DateInput withTime value={form.occurred_at}
                    onValueChange={(v) => setForm({ ...form, occurred_at: v })} />
                </div>
              </div>
              <div>
                <Label>Título</Label>
                <Input value={form.title} placeholder="Ex.: Call de alinhamento sobre ativações"
                  onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </div>
              <div>
                <Label>Descrição</Label>
                <Textarea rows={3} value={form.description}
                  placeholder="Resumo do que foi conversado, próximos passos…"
                  onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div>
                <Label className="flex items-center gap-1"><Paperclip className="h-3 w-3" /> Anexo (opcional)</Label>
                <Input ref={fileRef} type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </div>
              <div className="border-t pt-3 space-y-2">
                <Label className="flex items-center gap-1 text-sm font-medium">
                  <Bell className="h-3 w-3" /> Próxima ação (opcional)
                </Label>
                <Input value={form.next_action} placeholder="Ex.: Enviar proposta revisada"
                  onChange={(e) => setForm({ ...form, next_action: e.target.value })} />
                <DateInput withTime value={form.next_action_at}
                  onValueChange={(v) => setForm({ ...form, next_action_at: v })} />
              </div>
            </div>
            </ResponsiveDialogBody>
            <ResponsiveDialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button onClick={save} disabled={saving}>{saving ? "Salvando…" : "Registrar"}</Button>
            </ResponsiveDialogFooter>
          </ResponsiveDialogContent>
        </ResponsiveDialog>}
      </div>

      {!editable && <SomenteLeitura module="crm" />}

      {loading ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : filtered.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">
          Nenhuma interação registrada ainda.
        </Card>
      ) : (
        <div className="relative pl-6 space-y-3">
          <div className="absolute left-2 top-1 bottom-1 w-px bg-border" />
          {filtered.map((it) => {
            const Icon = TYPE_UI[it.type].icon;
            return (
              <div key={it.id} className="relative">
                <div className={`absolute -left-[18px] top-3 h-5 w-5 rounded-full border ${STATUS_TONE_CLASS[TYPE_UI[it.type].tone]} flex items-center justify-center`}>
                  <Icon className="h-3 w-3" />
                </div>
                <Card className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusBadge tone={TYPE_UI[it.type].tone} className="text-[10px]">
                          {TYPE_UI[it.type].label}
                        </StatusBadge>
                        {it.source === "auto" && (
                          <Badge variant="secondary" className="text-[10px]">auto</Badge>
                        )}
                        <span className="text-xs text-muted-foreground">
                          {new Date(it.occurred_at).toLocaleString("pt-BR")}
                        </span>
                      </div>
                      <p className="font-medium text-sm mt-1">{it.title}</p>
                      {it.description && (
                        <p className="text-sm text-muted-foreground whitespace-pre-wrap mt-1">
                          {it.description}
                        </p>
                      )}
                      {it.attachment_url && (
                        <Button variant="link" size="sm" className="px-0 h-auto mt-1"
                          onClick={() => getAttachUrl(it.attachment_url!)}>
                          <Paperclip className="h-3 w-3 mr-1" /> Ver anexo
                        </Button>
                      )}
                      {it.next_action && (
                        <div className="mt-2 rounded-md border border-dashed p-2 flex items-start gap-2">
                          <Checkbox checked={it.next_action_done} disabled={!editable}
                            aria-label="Próxima ação concluída"
                            onCheckedChange={() => toggleNextAction(it)} />
                          <div className="flex-1 min-w-0">
                            <p className={`text-sm ${it.next_action_done ? "line-through text-muted-foreground" : ""}`}>
                              {it.next_action}
                            </p>
                            {it.next_action_at && (
                              <p className="text-xs text-muted-foreground">
                                <Bell className="h-3 w-3 inline mr-1" />
                                {new Date(it.next_action_at).toLocaleString("pt-BR")}
                              </p>
                            )}
                          </div>
                          {it.next_action_done && <Check className="h-4 w-4 text-success-strong" />}
                        </div>
                      )}
                    </div>
                    {editable && it.source === "manual" && (
                      <Button aria-label="Excluir interação" size="icon" variant="ghost" className="h-7 w-7"
                        onClick={() => remove(it.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </Card>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
