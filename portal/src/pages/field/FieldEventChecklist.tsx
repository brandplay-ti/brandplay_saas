import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useOrganization } from "@/hooks/useOrganization";
import { SomenteLeitura } from "@/components/SomenteLeitura";
import { MODULOS_DA_OPERACAO, mensagemDeErroDeGravacao, mensagemSemEdicao } from "@/lib/permissoes";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { ArrowLeft, Camera, CheckCircle2, Loader2, Circle } from "lucide-react";
import { toast } from "sonner";
import { captureGeo, compressImage } from "@/lib/fieldUtils";
import { apagarArquivoAntigo, descartarArquivo, enviarArquivoR2, urlsDosArquivos } from "@/lib/arquivosR2";

type Item = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  evidence_path: string | null;
  evidence_url?: string | null;
  position: number;
};

type Event = { id: string; title: string; property_id: string };

const FieldEventChecklist = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { orgId, canWrite } = useOrganization();
  // Concluir item do checklist grava em property_checklist_items: Entregas ou CRM (BP-29).
  const podeEditar = MODULOS_DA_OPERACAO.some((m) => canWrite(m));
  const [event, setEvent] = useState<Event | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);

  const load = async () => {
    if (!id) return;
    const { data: ev } = await supabase
      .from("property_events")
      .select("id, title, property_id")
      .eq("id", id)
      .maybeSingle();
    setEvent(ev as Event | null);

    const { data } = await supabase
      .from("property_checklist_items")
      .select("id, title, description, status, evidence_path, position")
      .eq("event_id", id)
      .order("position", { ascending: true });

    const list = (data as Item[]) || [];
    // URLs das prévias, numa chamada só para as do R2.
    const comFoto = list.filter((it) => it.evidence_path);
    const urls = await urlsDosArquivos("delivery-evidence", comFoto.map((it) => it.evidence_path!), 3600);
    const porId = new Map(comFoto.map((it, i) => [it.id, urls[i]]));
    setItems(list.map((it) => (it.evidence_path ? { ...it, evidence_url: porId.get(it.id) ?? null } : it)));
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const triggerCamera = (itemId: string) => {
    setActiveItemId(itemId);
    setTimeout(() => fileRef.current?.click(), 50);
  };

  const handleFile = async (file: File) => {
    if (!activeItemId || !user || !event) return;
    if (!orgId) {
      toast.error("Organização não encontrada");
      return;
    }
    setSavingId(activeItemId);
    try {
      const [blob, geo] = await Promise.all([compressImage(file), captureGeo()]);
      const anterior = items.find((it) => it.id === activeItemId)?.evidence_path ?? null;
      const path = await enviarArquivoR2({
        area: "checklist",
        recursoId: activeItemId,
        arquivo: blob,
        nome: `evidencia-${Date.now()}.jpg`,
        mime: "image/jpeg",
      });

      const { data: concluidos, error } = await supabase
        .from("property_checklist_items")
        .update({
          status: "concluido",
          evidence_path: path,
          evidence_geo: geo,
          evidence_taken_at: new Date().toISOString(),
          evidence_taken_by: user.id,
        })
        .eq("id", activeItemId)
        .select("id");
      // A RLS recusa o UPDATE sem erro (0 linhas): a foto enviada não vale sem o item.
      if (error || !concluidos?.length) {
        await descartarArquivo("delivery-evidence", path);
        throw error ?? new Error(mensagemSemEdicao(MODULOS_DA_OPERACAO));
      }
      // A foto anterior no R2 o banco apaga ao trocar a referência (0059).
      await apagarArquivoAntigo("delivery-evidence", anterior);

      toast.success("Item concluído");
      await load();
    } catch (e) {
      toast.error(mensagemDeErroDeGravacao(e, MODULOS_DA_OPERACAO, "Erro"));
    } finally {
      setSavingId(null);
      setActiveItemId(null);
    }
  };

  const toggleStatus = async (item: Item) => {
    if (item.status === "concluido") {
      setSavingId(item.id);
      const { data: reabertos, error } = await supabase
        .from("property_checklist_items")
        .update({ status: "pendente" })
        .eq("id", item.id)
        .select("id");
      setSavingId(null);
      if (error || !reabertos?.length) {
        toast.error("Não foi possível reabrir o item", { description: error ? mensagemDeErroDeGravacao(error, MODULOS_DA_OPERACAO) : mensagemSemEdicao(MODULOS_DA_OPERACAO) });
      } else load();
    } else {
      triggerCamera(item.id);
    }
  };

  const done = items.filter((i) => i.status === "concluido").length;
  const total = items.length;
  const pct = total ? (done / total) * 100 : 0;

  return (
    <div className="pb-4">
      <div className="px-4 pt-3 pb-2">
        <Button variant="ghost" size="sm" onClick={() => navigate("/campo/eventos")} className="-ml-2">
          <ArrowLeft className="w-4 h-4 mr-1" /> Eventos
        </Button>
      </div>

      <div className="px-4 space-y-4">
        <Card className="p-4">
          <h2 className="font-bold leading-tight">{event?.title || "Checklist"}</h2>
          <div className="mt-3 flex items-center gap-3">
            <Progress value={pct} className="flex-1 h-2" />
            <span className="text-xs font-semibold text-muted-foreground">{done}/{total}</span>
          </div>
        </Card>

        {!podeEditar && <SomenteLeitura module={MODULOS_DA_OPERACAO} />}

        {loading ? (
          <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>
        ) : items.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-sm">
            Nenhum item de checklist para este evento.
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((item) => {
              const done = item.status === "concluido";
              return (
                <Card key={item.id} className={`p-3 ${done ? "bg-muted/30" : ""}`}>
                  <div className="flex items-start gap-3">
                    <button
                      onClick={() => toggleStatus(item)}
                      disabled={!podeEditar || savingId === item.id}
                      aria-label={done ? "Reabrir item" : "Concluir item"}
                      className="flex-shrink-0 mt-0.5"
                    >
                      {savingId === item.id ? (
                        <Loader2 className="w-6 h-6 animate-spin text-primary" />
                      ) : done ? (
                        <CheckCircle2 className="w-6 h-6 text-success-strong" />
                      ) : (
                        <Circle className="w-6 h-6 text-muted-foreground" />
                      )}
                    </button>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-medium leading-tight ${done ? "line-through text-muted-foreground" : ""}`}>
                        {item.title}
                      </p>
                      {item.description && <p className="text-xs text-muted-foreground mt-0.5">{item.description}</p>}
                      {item.evidence_url && (
                        <img src={item.evidence_url} alt="" className="mt-2 w-20 h-20 rounded-md object-cover" />
                      )}
                    </div>
                    {!done && podeEditar && (
                      <Button aria-label="Tirar foto" size="icon" variant="outline" className="flex-shrink-0" onClick={() => triggerCamera(item.id)}>
                        <Camera className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
          e.target.value = "";
        }}
      />
    </div>
  );
};

export default FieldEventChecklist;
