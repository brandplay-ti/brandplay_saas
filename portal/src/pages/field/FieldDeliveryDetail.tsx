import { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useOrganization } from "@/hooks/useOrganization";
import { SomenteLeitura } from "@/components/SomenteLeitura";
import { MODULOS_DA_OPERACAO, mensagemDeErroDeGravacao, mensagemSemEdicao } from "@/lib/permissoes";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  ArrowLeft,
  Camera,
  ImagePlus,
  Paperclip,
  MapPin,
  Loader2,
  CheckCircle2,
  Trash2,
  FileText,
  File as FileIcon,
  RotateCw,
  X,
  AlertCircle,
} from "lucide-react";
import { toast } from "sonner";
import { captureGeo, compressImage, detectKind } from "@/lib/fieldUtils";
import { dataLocal } from "@/lib/datas";
import { useConfirm } from "@/hooks/useConfirm";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { formatarNumero } from "@/lib/mascaras";

const MAX_ATTACHMENTS = 10;

type Delivery = {
  id: string;
  title: string;
  brand: string;
  description: string | null;
  status: string;
  approval: string;
  due_date: string | null;
  delivered_at: string | null;
  notes: string | null;
  quantity: number;
  organization_id: string | null;
  property_id: string | null;
};

/** Arquivo na fila de envio (MOB-16): enquanto envia ou depois de falhar. */
type EnvioNaFila = {
  id: string;
  arquivo: File;
  estado: "enviando" | "falhou";
  previa: string | null;
};

type Attachment = {
  id: string;
  storage_path: string;
  file_name: string | null;
  mime_type: string | null;
  kind: string;
  geo: { lat: number; lng: number } | null;
  taken_at: string | null;
  created_at: string;
  url?: string;
};

const FieldDeliveryDetail = () => {
  const confirm = useConfirm();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { orgId, canWrite } = useOrganization();
  // Registrar a entrega grava em deliveries (Entregas ou CRM). Os anexos seguem a
  // mesma regra na tela, embora delivery_attachments ainda seja do tenant (BP-29).
  const podeEditar = MODULOS_DA_OPERACAO.some((m) => canWrite(m));
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [fila, setFila] = useState<EnvioNaFila[]>([]);
  const uploading = fila.some((f) => f.estado === "enviando");
  const [saving, setSaving] = useState(false);
  const [notes, setNotes] = useState("");
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadAttachments = useCallback(async (deliveryId: string) => {
    const { data } = await supabase
      .from("delivery_attachments")
      .select("id, storage_path, file_name, mime_type, kind, geo, taken_at, created_at")
      .eq("delivery_id", deliveryId)
      .order("created_at", { ascending: true });
    if (!data) return;
    const withUrls = await Promise.all(
      data.map(async (a) => {
        const { data: signed } = await supabase.storage
          .from("delivery-evidence")
          .createSignedUrl(a.storage_path, 60 * 60 * 24);
        return { ...(a as Attachment), url: signed?.signedUrl };
      }),
    );
    setAttachments(withUrls);
  }, []);

  useEffect(() => {
    if (!id) return;
    (async () => {
      const { data } = await supabase
        .from("deliveries")
        .select(
          "id, title, brand, description, status, approval, due_date, delivered_at, notes, quantity, organization_id, property_id",
        )
        .eq("id", id)
        .maybeSingle();
      if (data) {
        setDelivery(data as Delivery);
        setNotes(data.notes || "");
        await loadAttachments(data.id);
      }
      setLoading(false);
    })();
  }, [id, loadAttachments]);

  const enviarUm = async (file: File, geo: Awaited<ReturnType<typeof captureGeo>>, targetOrg: string) => {
    if (!delivery || !user) return;
    const kind = detectKind(file);
    let body: Blob = file;
    let contentType = file.type || "application/octet-stream";
    let ext = file.name.split(".").pop() || "bin";

    if (kind === "image") {
      body = await compressImage(file);
      contentType = "image/jpeg";
      ext = "jpg";
    }

    const path = `${targetOrg}/${delivery.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from("delivery-evidence")
      .upload(path, body, { contentType, upsert: false });
    if (upErr) throw upErr;

    const { error: insErr } = await supabase.from("delivery_attachments").insert([
      {
        delivery_id: delivery.id,
        owner_id: user.id,
        organization_id: targetOrg,
        uploaded_by: user.id,
        storage_path: path,
        file_name: file.name,
        mime_type: contentType,
        size_bytes: body.size,
        kind,
        geo: (geo as unknown) as never,
        taken_at: new Date().toISOString(),
      },
    ]);
    if (insErr) {
      // Sem o registro, o arquivo no storage ficaria órfão.
      await supabase.storage.from("delivery-evidence").remove([path]);
      throw insErr;
    }
  };

  const tirarDaFila = (id: string) =>
    setFila((atual) => {
      const item = atual.find((f) => f.id === id);
      if (item?.previa) URL.revokeObjectURL(item.previa);
      return atual.filter((f) => f.id !== id);
    });

  /** Envia um por um e mostra o estado de cada foto; o que falha fica na fila. */
  const enviarDaFila = async (itens: EnvioNaFila[]) => {
    if (!delivery) return;
    const targetOrg = delivery.organization_id || orgId;
    if (!targetOrg) {
      toast.error("Organização não encontrada");
      return;
    }
    const geo = await captureGeo();
    let enviados = 0;
    let falhas = 0;
    for (const item of itens) {
      setFila((atual) => atual.map((f) => (f.id === item.id ? { ...f, estado: "enviando" } : f)));
      try {
        await enviarUm(item.arquivo, geo, targetOrg);
        enviados++;
        tirarDaFila(item.id);
      } catch {
        falhas++;
        setFila((atual) => atual.map((f) => (f.id === item.id ? { ...f, estado: "falhou" } : f)));
      }
    }
    if (enviados > 0) {
      toast.success(`${enviados} arquivo(s) anexado(s)`);
      await loadAttachments(delivery.id);
    }
    if (falhas > 0) toast.error(`${falhas} arquivo(s) não foram enviados. Toque em "Tentar de novo".`);
  };

  const uploadFiles = async (files: FileList | File[]) => {
    if (!delivery || !user) return;
    const arr = Array.from(files);
    const remaining = MAX_ATTACHMENTS - attachments.length - fila.length;
    if (remaining <= 0) {
      toast.error(`Limite de ${MAX_ATTACHMENTS} anexos atingido`);
      return;
    }
    const toUpload = arr.slice(0, remaining);
    if (arr.length > remaining) {
      toast.warning(`Apenas ${remaining} arquivo(s) serão enviados (máx. ${MAX_ATTACHMENTS})`);
    }
    const novos: EnvioNaFila[] = toUpload.map((arquivo) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      arquivo,
      estado: "enviando",
      previa: detectKind(arquivo) === "image" ? URL.createObjectURL(arquivo) : null,
    }));
    setFila((atual) => [...atual, ...novos]);
    await enviarDaFila(novos);
  };

  const removeAttachment = async (att: Attachment) => {
    const confirmado = await confirm({
      title: "Remover este anexo?",
      confirmLabel: "Remover",
      destructive: true,
    });
    if (!confirmado) return;
    const { data: apagados, error } = await supabase.from("delivery_attachments").delete().eq("id", att.id).select("id");
    if (error || !apagados?.length) {
      toast.error("Não foi possível remover o anexo", { description: error ? mensagemDeErroDeGravacao(error, MODULOS_DA_OPERACAO) : mensagemSemEdicao(MODULOS_DA_OPERACAO) });
      return;
    }
    await supabase.storage.from("delivery-evidence").remove([att.storage_path]);
    setAttachments((prev) => prev.filter((a) => a.id !== att.id));
    toast.success("Anexo removido");
  };

  const handleSubmit = async (markDelivered: boolean) => {
    if (!delivery || !user) return;
    setSaving(true);
    try {
      const update: {
        notes: string;
        evidence_taken_by: string;
        status?: "entregue";
        delivered_at?: string;
      } = { notes, evidence_taken_by: user.id };
      if (markDelivered) {
        update.status = "entregue";
        update.delivered_at = new Date().toISOString().slice(0, 10);
      }
      const { data: salvas, error } = await supabase.from("deliveries").update(update).eq("id", delivery.id).select("id");
      if (error) throw error;
      // A RLS recusa o UPDATE sem erro (0 linhas): sem linha de volta, nada foi registrado.
      if (!salvas?.length) throw new Error(mensagemSemEdicao(MODULOS_DA_OPERACAO));
      toast.success(markDelivered ? "Entrega registrada!" : "Notas salvas");
      navigate("/campo");
    } catch (e) {
      toast.error(mensagemDeErroDeGravacao(e, MODULOS_DA_OPERACAO, "Erro ao salvar"));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingSkeleton variant="detalhe" className="p-4" />;
  if (!delivery) return <div className="p-8 text-center">Entrega não encontrada</div>;

  const isDone = delivery.status === "entregue" || delivery.status === "aprovada";
  const canAddMore = attachments.length + fila.length < MAX_ATTACHMENTS;

  return (
    <div className={podeEditar ? "pb-24" : "pb-4"}>
      <div className="px-4 pt-3 pb-2">
        <Button variant="ghost" size="sm" onClick={() => navigate("/campo")} className="-ml-2">
          <ArrowLeft className="w-4 h-4 mr-1" /> Voltar
        </Button>
      </div>

      <div className="px-4 space-y-4">
        <Card className="p-4">
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="flex-1">
              <h2 className="font-bold leading-tight">{delivery.title}</h2>
              <p className="text-sm text-muted-foreground mt-0.5">{delivery.brand}</p>
            </div>
            {isDone && (
              <Badge className="bg-success/10 text-success-strong">
                <CheckCircle2 className="w-3 h-3 mr-1" />
                Entregue
              </Badge>
            )}
          </div>
          {delivery.description && <p className="text-sm text-muted-foreground">{delivery.description}</p>}
          {delivery.due_date && (
            <p className="text-xs text-muted-foreground mt-2">
              Prazo: {dataLocal(delivery.due_date).toLocaleDateString("pt-BR")} · Quantidade: {formatarNumero(delivery.quantity)}
            </p>
          )}
        </Card>

        {!podeEditar && <SomenteLeitura module={MODULOS_DA_OPERACAO} />}

        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-medium">Anexos</h3>
            <span className="text-xs text-muted-foreground">
              {attachments.length + fila.length}/{MAX_ATTACHMENTS}
            </span>
          </div>

          {attachments.length + fila.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 mb-3" aria-label="Anexos da entrega">
              {attachments.map((att) => (
                <li key={att.id} className="relative group rounded-lg overflow-hidden border bg-muted/30 aspect-square">
                  {att.kind === "image" && att.url ? (
                    <a href={att.url} target="_blank" rel="noreferrer">
                      <img src={att.url} alt={att.file_name || ""} className="w-full h-full object-cover" />
                    </a>
                  ) : (
                    <a
                      href={att.url}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full h-full flex flex-col items-center justify-center gap-1 p-2 text-center"
                    >
                      {att.kind === "pdf" ? (
                        <FileText className="w-8 h-8 text-destructive" />
                      ) : att.kind === "doc" ? (
                        <FileText className="w-8 h-8 text-info-strong" />
                      ) : (
                        <FileIcon className="w-8 h-8 text-muted-foreground" />
                      )}
                      <span className="text-[10px] text-muted-foreground line-clamp-2 break-all">
                        {att.file_name || att.kind}
                      </span>
                    </a>
                  )}
                  {podeEditar && <button
                    onClick={() => removeAttachment(att)}
                    className="absolute top-1 right-1 grid h-8 w-8 place-items-center bg-background/90 hover:bg-destructive hover:text-destructive-foreground rounded-md shadow-sm transition-colors"
                    aria-label="Remover"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>}
                  <div className="absolute bottom-1 left-1 flex gap-1">
                    <span className="bg-success/90 text-success-foreground rounded px-1 py-0.5 text-[9px] flex items-center gap-0.5">
                      <CheckCircle2 className="w-2.5 h-2.5" aria-hidden />
                      Enviada
                    </span>
                    {att.geo && (
                      <span className="bg-background/80 backdrop-blur rounded px-1 py-0.5 text-[9px] flex items-center gap-0.5">
                        <MapPin className="w-2.5 h-2.5" />
                        GPS
                      </span>
                    )}
                  </div>
                </li>
              ))}
              {fila.map((item) => (
                <li
                  key={item.id}
                  className="relative rounded-lg overflow-hidden border bg-muted/30 aspect-square"
                  aria-label={`${item.arquivo.name}: ${item.estado === "enviando" ? "enviando" : "falhou"}`}
                >
                  {item.previa ? (
                    <img src={item.previa} alt="" className="w-full h-full object-cover opacity-60" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center p-2 text-center text-[10px] text-muted-foreground break-all">
                      {item.arquivo.name}
                    </div>
                  )}
                  {item.estado === "enviando" ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/50 text-xs font-medium">
                      <Loader2 className="w-5 h-5 animate-spin" aria-hidden />
                      Enviando…
                    </div>
                  ) : (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-destructive/15 p-1">
                      <span className="flex items-center gap-1 text-[11px] font-semibold text-destructive">
                        <AlertCircle className="w-3.5 h-3.5" aria-hidden /> Falhou
                      </span>
                      <Button size="sm" variant="secondary" className="h-8 px-2 text-xs" onClick={() => enviarDaFila([item])}>
                        <RotateCw className="w-3.5 h-3.5 mr-1" aria-hidden /> Tentar de novo
                      </Button>
                      <button
                        type="button"
                        onClick={() => tirarDaFila(item.id)}
                        className="absolute top-1 right-1 grid h-8 w-8 place-items-center rounded-md bg-background/90 shadow-sm"
                        aria-label={`Descartar ${item.arquivo.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!podeEditar ? null : canAddMore ? (
            <Button variant="outline" className="w-full" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <Paperclip className="w-4 h-4 mr-2" aria-hidden />
              Anexar arquivo (PDF ou Word)
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground text-center py-2">
              Limite de {MAX_ATTACHMENTS} anexos atingido
            </p>
          )}


          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,.pdf,.doc,.docx,.odt,.rtf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {podeEditar && <>
        <div>
          <label className="text-sm font-medium mb-1.5 block">Notas (opcional)</label>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Observações sobre a entrega…"
            rows={3}
          />
        </div>

        <div className="space-y-2 pt-2">
          <Button
            variant="outline"
            className="w-full h-11"
            disabled={saving}
            onClick={() => handleSubmit(false)}
          >
            Salvar sem concluir
          </Button>
        </div>

        {/* Rodapé fixo acima da barra do campo (MOB-16): a câmera fica sempre à mão. */}
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t bg-card/95 px-3 py-2 backdrop-blur supports-[backdrop-filter]:bg-card/80">
          <div className="mx-auto grid max-w-xl grid-cols-3 gap-2">
            <Button className="h-12 flex-col gap-0.5 text-xs" disabled={!canAddMore} onClick={() => cameraRef.current?.click()}>
              <Camera className="w-5 h-5" aria-hidden />
              Tirar foto
            </Button>
            <Button variant="outline" className="h-12 flex-col gap-0.5 text-xs" disabled={!canAddMore} onClick={() => galleryRef.current?.click()}>
              <ImagePlus className="w-5 h-5" aria-hidden />
              Da galeria
            </Button>
            <Button
              variant="outline"
              className="h-12 flex-col gap-0.5 text-xs"
              disabled={saving || uploading || attachments.length === 0}
              onClick={() => handleSubmit(true)}
              title={attachments.length === 0 ? "Envie ao menos uma evidência" : undefined}
            >
              {saving ? <Loader2 className="w-5 h-5 animate-spin" aria-hidden /> : <CheckCircle2 className="w-5 h-5" aria-hidden />}
              Marcar entregue
            </Button>
          </div>
        </div>
        </>}
      </div>
    </div>
  );
};

export default FieldDeliveryDetail;
