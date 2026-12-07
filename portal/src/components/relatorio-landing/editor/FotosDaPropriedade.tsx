import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { mensagemDeErroDeGravacao } from "@/lib/permissoes";
import { MODULOS_DO_RELATORIO } from "@/lib/relatorioLanding";
import { ImageOff, ImagePlus, Loader2, ShieldAlert } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { supabase } from "@/integrations/supabase/client";
import {
  useEnviarFotos,
  useFotosDaPropriedade,
  useFotosDoR2,
  useSalvarFoto,
  useSalvarFotoDoR2,
  useUrlDaFotoDoR2,
  type FotoDoR2,
} from "@/hooks/useRelatorios";
import { cn } from "@/lib/utils";
import { ehArquivoR2 } from "@/lib/arquivosR2";
import { useUrlsDosArquivos } from "@/hooks/useUrlsDosArquivos";

const NENHUM = "nenhum";
const MAX_MB = 15;

/** Foto antiga do bucket público: miniatura pelo imgproxy, como antes. */
const urlDaFotoAntiga = (path: string) =>
  supabase.storage.from("property-media").getPublicUrl(path, { transform: { width: 480, quality: 70 } }).data.publicUrl;

const etiquetasDe = (texto: string) =>
  [...new Set(texto.split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 12).map((t) => t.slice(0, 40));

/** O que a galeria (property_media) e o R2 (edition_media, 0052) têm em comum. */
interface CamposDaFoto {
  caption: string | null;
  event_id: string | null;
  sponsor_id: string | null;
  tags: string[];
  contains_minors: boolean;
}

interface Props {
  propertyId: string;
  userId: string;
  patrocinadores: { id: string; name: string }[];
  momentos: { id: string; title: string }[];
  podeEditar: boolean;
}

type Opcoes = Pick<Props, "patrocinadores" | "momentos" | "podeEditar">;

function CartaoDaFoto({
  chave,
  imagem,
  foto,
  patrocinadores,
  momentos,
  podeEditar,
  salvar,
  topo,
  apagada = false,
}: Opcoes & {
  /** Prefixo único dos ids dos campos: as duas origens podem repetir uuid. */
  chave: string;
  imagem: { src: string | null; erro: boolean; alt: string };
  foto: CamposDaFoto;
  salvar: (campos: Partial<CamposDaFoto>) => void;
  topo?: ReactNode;
  /** Foto do R2 fora do relatório: fica mais clara, mas editável. */
  apagada?: boolean;
}) {
  const [legenda, setLegenda] = useState(foto.caption ?? "");
  const [etiquetas, setEtiquetas] = useState(foto.tags.join(", "));

  return (
    <Card className={cn("overflow-hidden", foto.contains_minors && "ring-2 ring-warning")}>
      <div className={cn("relative aspect-[4/3] bg-muted", apagada && "opacity-60")}>
        {imagem.src ? (
          <img src={imagem.src} alt={imagem.alt} loading="lazy" className="h-full w-full object-cover" />
        ) : imagem.erro ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
            <ImageOff className="h-5 w-5" aria-hidden /> Não foi possível carregar a foto
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando foto" />
          </div>
        )}
        {foto.contains_minors && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-warning px-2 py-0.5 text-xs font-semibold text-warning-foreground">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Menores: fora do público
          </span>
        )}
      </div>
      <CardContent className="space-y-3 p-4">
        {topo}
        <div className="space-y-1">
          <Label htmlFor={`legenda-${chave}`} className="text-xs">Legenda</Label>
          <Input
            id={`legenda-${chave}`}
            value={legenda}
            maxLength={300}
            disabled={!podeEditar}
            onChange={(e) => setLegenda(e.target.value)}
            onBlur={() => legenda !== (foto.caption ?? "") && salvar({ caption: legenda.trim() || null })}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor={`momento-${chave}`} className="text-xs">Momento</Label>
            <Select
              value={foto.event_id ?? NENHUM}
              disabled={!podeEditar}
              onValueChange={(v) => salvar({ event_id: v === NENHUM ? null : v })}
            >
              <SelectTrigger id={`momento-${chave}`} className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NENHUM}>Nenhum</SelectItem>
                {momentos.map((m) => <SelectItem key={m.id} value={m.id}>{m.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`patrocinador-${chave}`} className="text-xs">Patrocinador</Label>
            <Select
              value={foto.sponsor_id ?? NENHUM}
              disabled={!podeEditar}
              onValueChange={(v) => salvar({ sponsor_id: v === NENHUM ? null : v })}
            >
              <SelectTrigger id={`patrocinador-${chave}`} className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NENHUM}>Geral</SelectItem>
                {patrocinadores.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`etiquetas-${chave}`} className="text-xs">Etiquetas (separadas por vírgula)</Label>
          <Input
            id={`etiquetas-${chave}`}
            value={etiquetas}
            placeholder="Uniformes, Placas de campo"
            disabled={!podeEditar}
            onChange={(e) => setEtiquetas(e.target.value)}
            onBlur={() => {
              const novas = etiquetasDe(etiquetas);
              if (novas.join("|") !== foto.tags.join("|")) salvar({ tags: novas });
            }}
          />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md bg-muted/60 px-3 py-2">
          <Label htmlFor={`menores-${chave}`} className="text-xs leading-snug">
            Contém menores de idade
          </Label>
          <Switch
            id={`menores-${chave}`}
            checked={foto.contains_minors}
            disabled={!podeEditar}
            onCheckedChange={(v) => salvar({ contains_minors: v })}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function CartaoDaFotoDoR2({
  foto,
  salvar,
  ...opcoes
}: Opcoes & { foto: FotoDoR2; salvar: (campos: Partial<CamposDaFoto & { in_report: boolean }>) => void }) {
  const url = useUrlDaFotoDoR2(foto.id);
  const chave = `r2-${foto.id}`;
  return (
    <CartaoDaFoto
      {...opcoes}
      chave={chave}
      foto={foto}
      salvar={salvar}
      apagada={!foto.in_report}
      imagem={{ src: url.data ?? null, erro: url.isError, alt: foto.caption ?? foto.file_name }}
      topo={
        <div className="space-y-2">
          <p className="truncate text-xs text-muted-foreground" title={foto.file_name}>{foto.file_name}</p>
          <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
            <Label htmlFor={`relatorio-${chave}`} className="text-sm font-medium">
              Usar no relatório
            </Label>
            <Switch
              id={`relatorio-${chave}`}
              checked={foto.in_report}
              disabled={!opcoes.podeEditar}
              onCheckedChange={(v) => salvar({ in_report: v })}
            />
          </div>
        </div>
      }
    />
  );
}

export function FotosDaPropriedade({ propertyId, userId, patrocinadores, momentos, podeEditar }: Props) {
  const { data: fotos, isLoading } = useFotosDaPropriedade(propertyId);
  const fotosDoR2 = useFotosDoR2(propertyId);
  const salvarFoto = useSalvarFoto(propertyId);
  const salvarFotoDoR2 = useSalvarFotoDoR2(propertyId);
  const enviar = useEnviarFotos(propertyId, userId);
  const opcoes = { patrocinadores, momentos, podeEditar };
  // Foto no R2 (0062): a versão miniatura, assinada pela arquivos-r2.
  const urlsDoR2 = useUrlsDosArquivos(
    "property-media",
    (fotos ?? []).map((f) => f.storage_path).filter(ehArquivoR2),
    "miniatura",
  );
  const urlDaFoto = (path: string) => (ehArquivoR2(path) ? urlsDoR2.get(path) ?? null : urlDaFotoAntiga(path));

  const aoFalhar = (erro: unknown) =>
    toast.error("Não foi possível salvar a foto", { description: mensagemDeErroDeGravacao(erro, MODULOS_DO_RELATORIO) });
  const salvar = (id: string) => (campos: Partial<CamposDaFoto>) =>
    salvarFoto.mutate({ id, ...campos }, { onError: aoFalhar });
  const salvarDoR2 = (id: string) => (campos: Partial<CamposDaFoto & { in_report: boolean }>) =>
    salvarFotoDoR2.mutate({ id, ...campos }, { onError: aoFalhar });

  const aoEscolher = async (lista: FileList | null) => {
    if (!lista?.length) return;
    const arquivos = Array.from(lista).filter((f) => {
      if (f.size > MAX_MB * 1024 * 1024) {
        toast.error(`${f.name}: maior que ${MAX_MB} MB`);
        return false;
      }
      return f.type.startsWith("image/");
    });
    if (!arquivos.length) return;
    const r = await enviar.mutateAsync(arquivos);
    if (r.enviadas) toast.success(`${r.enviadas} foto(s) enviada(s)`);
    if (r.falhas.length) toast.error(`Não foi possível enviar: ${r.falhas.join(", ")}`);
  };

  const marcadas = fotosDoR2.data?.filter((f) => f.in_report).length ?? 0;

  return (
    <div className="space-y-10">
      <section aria-labelledby="fotos-galeria" className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl space-y-1">
            <h3 id="fotos-galeria" className="text-base font-semibold">Galeria do projeto</h3>
            <p className="text-sm text-muted-foreground">
              Toda foto da galeria entra no relatório. Ligue cada uma a um momento e a um patrocinador para montar a
              jornada e o acervo do relatório dele. Foto marcada com <strong>menores de idade</strong> nunca aparece num
              relatório público.
            </p>
          </div>
          <Label
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-within:ring-2 focus-within:ring-ring",
              (!podeEditar || enviar.isPending) && "pointer-events-none opacity-50",
            )}
          >
            <input
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              disabled={!podeEditar || enviar.isPending}
              onChange={(e) => {
                aoEscolher(e.target.files);
                e.target.value = "";
              }}
            />
            {enviar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            Enviar fotos
          </Label>
        </div>
        {isLoading ? (
          <LoadingSkeleton variant="cards" count={3} />
        ) : !fotos?.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma foto na galeria deste projeto.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {fotos.map((f) => (
              <CartaoDaFoto
                key={f.id}
                {...opcoes}
                chave={f.id}
                foto={f}
                imagem={{ src: urlDaFoto(f.storage_path!), erro: false, alt: f.caption ?? "" }}
                salvar={salvar(f.id)}
              />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="fotos-r2" className="space-y-6">
        <div className="max-w-3xl space-y-1">
          <h3 id="fotos-r2" className="text-base font-semibold">Fotos enviadas na mídia da edição</h3>
          <p className="text-sm text-muted-foreground">
            Só entram no relatório as fotos com <strong>Usar no relatório</strong> ligado, pela versão leve gerada no
            envio. A mesma regra de menores vale aqui. Para enviar mais, use a mídia da edição na tela do projeto.
          </p>
          {!!fotosDoR2.data?.length && (
            <p className="text-xs text-muted-foreground">
              {marcadas} de {fotosDoR2.data.length} no relatório.
            </p>
          )}
        </div>
        {fotosDoR2.isLoading ? (
          <LoadingSkeleton variant="cards" count={3} />
        ) : fotosDoR2.isError ? (
          <p className="py-6 text-center text-sm text-destructive">Não foi possível carregar as fotos da edição.</p>
        ) : !fotosDoR2.data?.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma foto enviada na mídia desta edição.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {fotosDoR2.data.map((f) => (
              <CartaoDaFotoDoR2 key={f.id} {...opcoes} foto={f} salvar={salvarDoR2(f.id)} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
