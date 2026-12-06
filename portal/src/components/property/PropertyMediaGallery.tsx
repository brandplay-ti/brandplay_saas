import { useEffect, useState } from "react";
import { z } from "zod";
import { ImagePlus, Link2, Trash2, Upload, Video, ImageIcon, Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/common/ResponsiveDialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useOrganization } from "@/hooks/useOrganization";
import { SomenteLeitura } from "@/components/SomenteLeitura";
import { MODULOS_DA_OPERACAO, mensagemDeErroDeGravacao, mensagemSemEdicao } from "@/lib/permissoes";
import { useConfirm } from "@/hooks/useConfirm";
import { useUrlsDosArquivos } from "@/hooks/useUrlsDosArquivos";
import { apagarArquivoAntigo, descartarArquivo, enviarArquivoR2, enviarFotoR2, ErroDeArquivo, ehVideo } from "@/lib/arquivosR2";

interface MediaItem {
  id: string;
  property_id: string;
  owner_id: string;
  media_type: "photo" | "video" | "link";
  storage_path: string | null;
  external_url: string | null;
  thumbnail_url: string | null;
  caption: string | null;
  position: number;
  is_cover: boolean;
}

interface Props {
  propertyId: string;
  ownerId: string;
}

const linkSchema = z.object({
  external_url: z.string().trim().url("URL inválida").max(500),
  caption: z.string().trim().max(200).optional().or(z.literal("")),
});

const MAX_FILE_MB = 15;


export default function PropertyMediaGallery({ propertyId, ownerId }: Props) {
  const confirm = useConfirm();
  // property_media grava com escrita em CRM ou Entregas (0040, BP-29).
  const { canWrite } = useOrganization();
  const podeEditar = MODULOS_DA_OPERACAO.some((m) => canWrite(m));
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkForm, setLinkForm] = useState({ external_url: "", caption: "" });
  const urlsDasFotos = useUrlsDosArquivos(
    "property-media",
    items.filter((m) => m.media_type === "photo").map((m) => m.storage_path),
    "miniatura",
  );
  const urlsDosVideos = useUrlsDosArquivos(
    "property-media",
    items.filter((m) => m.media_type === "video").map((m) => m.storage_path),
  );

  const load = async () => {
    setLoading(true);
    const { data } = await (supabase as any)
      .from("property_media")
      .select("*")
      .eq("property_id", propertyId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: false });
    setItems((data as MediaItem[]) ?? []);
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    let ok = 0;
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_MB * 1024 * 1024) {
        toast.error(`${file.name}: maior que ${MAX_FILE_MB}MB`);
        continue;
      }
      // No R2 (0062): foto com as versões miniatura e exibição; vídeo, só o original.
      const video = ehVideo(file);
      let path: string;
      try {
        path = video
          ? await enviarArquivoR2({ area: "projetos", recursoId: propertyId, arquivo: file })
          : await enviarFotoR2({ area: "projetos", recursoId: propertyId, arquivo: file });
      } catch (erro) {
        toast.error(`${file.name}: ${erro instanceof ErroDeArquivo ? erro.message : "falha no envio."}`);
        continue;
      }
      const { error: insErr } = await (supabase as any).from("property_media").insert({
        property_id: propertyId,
        owner_id: ownerId,
        media_type: video ? "video" : "photo",
        storage_path: path,
        caption: null,
        position: items.length + ok,
      });
      if (insErr) {
        await descartarArquivo("property-media", path);
        toast.error(`${file.name}: ${mensagemDeErroDeGravacao(insErr, MODULOS_DA_OPERACAO)}`);
        continue;
      }
      ok++;
    }
    setUploading(false);
    if (ok > 0) toast.success(`${ok} mídia(s) enviada(s)`);
    load();
  };

  const addLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = linkSchema.safeParse(linkForm);
    if (!parsed.success) {
      const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
      toast.error(first ?? "Verifique os campos");
      return;
    }
    const { error } = await (supabase as any).from("property_media").insert({
      property_id: propertyId,
      owner_id: ownerId,
      media_type: "link",
      external_url: linkForm.external_url.trim(),
      caption: linkForm.caption.trim() || null,
      position: items.length,
    });
    if (error) return toast.error(error.message);
    toast.success("Link adicionado");
    setLinkOpen(false);
    setLinkForm({ external_url: "", caption: "" });
    load();
  };

  const removeItem = async (item: MediaItem) => {
    const confirmado = await confirm({
      title: "Excluir esta mídia?",
      confirmLabel: "Excluir",
      destructive: true,
    });
    if (!confirmado) return;
    // Primeiro a linha: a RLS recusa o DELETE sem erro (0 linhas), e o arquivo
    // só sai do storage se a mídia saiu de fato.
    const { data: apagadas, error } = await (supabase as any)
      .from("property_media")
      .delete()
      .eq("id", item.id)
      .select("id");
    if (error || !apagadas?.length) {
      return toast.error("Não foi possível excluir", { description: error ? mensagemDeErroDeGravacao(error, MODULOS_DA_OPERACAO) : mensagemSemEdicao(MODULOS_DA_OPERACAO) });
    }
    // No R2 o banco apaga o arquivo junto com a linha (0062).
    await apagarArquivoAntigo("property-media", item.storage_path);
    toast.success("Mídia removida");
    load();
  };

  const toggleCover = async (item: MediaItem) => {
    if (item.media_type === "link") return;
    // unset existing covers, set this one
    await (supabase as any)
      .from("property_media")
      .update({ is_cover: false })
      .eq("property_id", propertyId);
    const { error } = await (supabase as any)
      .from("property_media")
      .update({ is_cover: !item.is_cover })
      .eq("id", item.id);
    if (error) return toast.error("Não foi possível alterar a capa", { description: mensagemDeErroDeGravacao(error, MODULOS_DA_OPERACAO) });
    toast.success(item.is_cover ? "Capa removida" : "Definida como capa");
    load();
  };

  const updateCaption = async (item: MediaItem, caption: string) => {
    const { error } = await (supabase as any)
      .from("property_media")
      .update({ caption: caption || null })
      .eq("id", item.id);
    if (error) toast.error("Não foi possível salvar a legenda", { description: mensagemDeErroDeGravacao(error, MODULOS_DA_OPERACAO) });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Fotos, vídeos curtos e links externos. Aparecem na página pública.
        </p>
        {!podeEditar && <div className="max-w-md"><SomenteLeitura module={MODULOS_DA_OPERACAO} /></div>}
        {podeEditar && <div className="flex gap-2">
          <Label className="cursor-pointer">
            <input
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              disabled={uploading}
              onChange={(e) => handleUpload(e.target.files)}
            />
            <Button type="button" variant="outline" size="sm" asChild disabled={uploading}>
              <span>
                {uploading ? (
                  <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4 mr-1" />
                )}
                Enviar arquivos
              </span>
            </Button>
          </Label>
          <Button size="sm" onClick={() => setLinkOpen(true)}>
            <Link2 className="h-4 w-4 mr-1" /> Adicionar link
          </Button>
        </div>}
      </div>

      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <ImagePlus className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">
              Nenhuma mídia ainda. Envie fotos ou cole links de YouTube/Drive.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {items.map((m) => {
            const url = m.storage_path
              ? (m.media_type === "video" ? urlsDosVideos : urlsDasFotos).get(m.storage_path) ?? null
              : m.external_url;
            return (
              <Card key={m.id} className="overflow-hidden group relative">
                <div className="aspect-video bg-muted relative overflow-hidden">
                  {m.media_type === "photo" && url && (
                    <img src={url} alt={m.caption ?? ""} className="w-full h-full object-cover" loading="lazy" />
                  )}
                  {m.media_type === "video" && url && (
                    <video src={url} className="w-full h-full object-cover" muted />
                  )}
                  {m.media_type === "link" && (
                    <a
                      href={m.external_url ?? "#"}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="flex flex-col items-center justify-center h-full text-muted-foreground hover:text-primary transition"
                    >
                      <Video className="h-8 w-8 mb-1" />
                      <span className="text-xs px-2 truncate max-w-full">
                        {m.external_url}
                      </span>
                    </a>
                  )}
                  {m.is_cover && (
                    <Badge className="absolute top-2 left-2 gap-1">
                      <Star className="h-3 w-3" /> Capa
                    </Badge>
                  )}
                  {podeEditar && <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition">
                    {m.media_type !== "link" && (
                      <Button
                        aria-label={m.is_cover ? "Remover capa" : "Definir como capa"}
                        size="icon"
                        variant="secondary"
                        className="h-7 w-7"
                        onClick={() => toggleCover(m)}
                        title={m.is_cover ? "Remover capa" : "Definir como capa"}
                      >
                        <Star className={`h-3.5 w-3.5 ${m.is_cover ? "fill-current" : ""}`} />
                      </Button>
                    )}
                    <Button
                      aria-label="Excluir mídia"
                      size="icon"
                      variant="destructive"
                      className="h-7 w-7"
                      onClick={() => removeItem(m)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>}
                </div>
                <CardContent className="p-2">
                  <Input
                    defaultValue={m.caption ?? ""}
                    disabled={!podeEditar}
                    aria-label="Legenda"
                    placeholder="Legenda..."
                    className="h-7 text-xs border-0 px-1 focus-visible:ring-1"
                    maxLength={200}
                    onBlur={(e) => {
                      if (e.target.value !== (m.caption ?? "")) {
                        updateCaption(m, e.target.value);
                      }
                    }}
                  />
                  <Badge variant="outline" className="text-[10px] mt-1 capitalize">
                    {m.media_type === "photo" ? (
                      <ImageIcon className="h-2.5 w-2.5 mr-1" />
                    ) : (
                      <Video className="h-2.5 w-2.5 mr-1" />
                    )}
                    {m.media_type}
                  </Badge>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <ResponsiveDialog open={linkOpen} onOpenChange={setLinkOpen}>
        <ResponsiveDialogContent>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Adicionar link externo</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              Cole o link de YouTube, Vimeo, Drive, álbum de fotos etc.
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <form onSubmit={addLink} className="flex min-h-0 flex-1 flex-col">
            <ResponsiveDialogBody className="space-y-3">
            <div className="space-y-1.5">
              <Label>URL *</Label>
              <Input
                required
                type="url"
                placeholder="https://youtube.com/..."
                value={linkForm.external_url}
                onChange={(e) => setLinkForm({ ...linkForm, external_url: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Legenda</Label>
              <Input
                maxLength={200}
                value={linkForm.caption}
                onChange={(e) => setLinkForm({ ...linkForm, caption: e.target.value })}
                placeholder="Aftermovie 2024"
              />
            </div>
            </ResponsiveDialogBody>
            <ResponsiveDialogFooter>
              <Button type="button" variant="outline" onClick={() => setLinkOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit">Adicionar</Button>
            </ResponsiveDialogFooter>
          </form>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </div>
  );
}
