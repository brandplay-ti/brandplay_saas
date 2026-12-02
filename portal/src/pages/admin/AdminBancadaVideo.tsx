import { useEffect, useState } from "react";
import { Copy, Cpu, Gauge, Loader2, Video } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/common/PageHeader";
import { toast } from "sonner";
import { formatarTamanho } from "@/lib/armazenamento";
import { infoDaMaquina, medirArquivo, type InfoDaMaquina, type Medicao, type ResultadoDaBancada } from "@/lib/bancadaDeVideo";
import { HORAS_POR_VEZ, MOTIVO_DO_PLANO_B } from "@/lib/capacidadeDeVideo";

function duracao(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined || !Number.isFinite(segundos)) return "—";
  const s = Math.round(segundos);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${s % 60} s`;
  return `${s} s`;
}

function fator(m: Medicao | null): string {
  if (!m) return "não medido";
  if (m.erro) return `erro: ${m.erro}`;
  return `${m.fator.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}× o tempo real`;
}

type Linha = { rotulo: string; valor: string };

function Linhas({ linhas }: { linhas: Linha[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      {linhas.map((l) => (
        <div key={l.rotulo} className="flex justify-between gap-3 border-b border-border/50 py-1">
          <dt className="text-muted-foreground">{l.rotulo}</dt>
          <dd className="text-right font-medium break-all">{l.valor}</dd>
        </div>
      ))}
    </dl>
  );
}

function CartaoDoResultado({ r }: { r: ResultadoDaBancada }) {
  const v = r.arquivo.video;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <span className="min-w-0 break-all">{r.arquivo.nome}</span>
          {r.destino.onde === "navegador" ? (
            <Badge variant="secondary">Navegador</Badge>
          ) : (
            <Badge variant="outline">Plano B</Badge>
          )}
        </CardTitle>
        {r.destino.onde === "plano_b" && (
          <p className="text-sm text-muted-foreground">{MOTIVO_DO_PLANO_B[r.destino.motivo]}</p>
        )}
        {r.arquivo.erroDeLeitura && (
          <p className="text-sm text-muted-foreground break-all">Leitura: {r.arquivo.erroDeLeitura}</p>
        )}
      </CardHeader>
      <CardContent>
        <Linhas
          linhas={[
            { rotulo: "Tamanho", valor: formatarTamanho(r.arquivo.tamanhoBytes) },
            { rotulo: "Duração", valor: duracao(r.arquivo.duracaoSegundos) },
            { rotulo: "Contêiner", valor: r.arquivo.conteiner },
            { rotulo: "Codec de vídeo", valor: v ? `${v.codec ?? "desconhecido"} (${v.codecCompleto ?? "—"})` : "sem vídeo" },
            { rotulo: "Resolução", valor: v ? `${v.largura} × ${v.altura}${v.hdr ? " HDR" : ""}` : "—" },
            { rotulo: "Quadros por segundo", valor: v?.quadrosPorSegundo?.toLocaleString("pt-BR") ?? "—" },
            { rotulo: "Taxa do vídeo", valor: v?.taxaBitsVideo ? `${(v.taxaBitsVideo / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} Mbps` : "—" },
            { rotulo: "Áudio", valor: r.arquivo.audio ? `${r.arquivo.audio.codec ?? "?"}, ${r.arquivo.audio.canais} canais` : "sem áudio" },
            { rotulo: "Decodifica no navegador", valor: r.arquivo.decodificavel ? "sim" : "não" },
            { rotulo: "Aceleração por hardware", valor: r.arquivo.aceleradoPorHardware === null ? "não informado" : r.arquivo.aceleradoPorHardware ? "provável" : "não" },
            { rotulo: "Decodificação", valor: fator(r.decodificacao) },
            { rotulo: "Versão de análise (480p)", valor: fator(r.versaoDeAnalise) },
            { rotulo: `Limite por vez (${HORAS_POR_VEZ} h)`, valor: r.limitePorVezBytes > 0 ? formatarTamanho(r.limitePorVezBytes) : "—" },
            { rotulo: "Tempo estimado do arquivo", valor: duracao(r.tempoEstimadoSegundos) },
          ]}
        />
      </CardContent>
    </Card>
  );
}

/**
 * Bancada de medição de vídeo no navegador (BP-7.02). Só a equipe da
 * plataforma usa, para medir máquinas e formatos dos clientes antes do teste
 * de capacidade (BP-7.06). O arquivo nunca sai da máquina.
 */
const AdminBancadaVideo = () => {
  const [maquina, setMaquina] = useState<InfoDaMaquina | null>(null);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [etapa, setEtapa] = useState<string | null>(null);
  const [resultados, setResultados] = useState<ResultadoDaBancada[]>([]);

  useEffect(() => {
    void infoDaMaquina().then(setMaquina);
  }, []);

  const medir = async () => {
    try {
      for (const [i, arquivo] of arquivos.entries()) {
        const r = await medirArquivo(arquivo, (e) => setEtapa(`${arquivo.name} (${i + 1} de ${arquivos.length}): ${e}`));
        setResultados((atuais) => [r, ...atuais]);
      }
    } catch (e) {
      toast.error("Não foi possível medir o arquivo", { description: String((e as Error)?.message ?? e).slice(0, 200) });
    } finally {
      setEtapa(null);
    }
  };

  const copiar = async () => {
    await navigator.clipboard.writeText(JSON.stringify(resultados, null, 2));
    toast.success("Resultado copiado", { description: `${resultados.length} arquivo(s), em JSON.` });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bancada de vídeo"
        icon={Gauge}
        description="Mede, nesta máquina e com arquivos de exemplo dos clientes, se o navegador decodifica cada formato e a que velocidade gera a versão de análise. O arquivo não é enviado."
      />

      {maquina && !maquina.webcodecs && (
        <Alert variant="destructive">
          <AlertDescription>Este navegador não tem WebCodecs: nenhum vídeo seria processado aqui.</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Cpu className="h-4 w-4" aria-hidden /> Esta máquina
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Linhas
            linhas={[
              { rotulo: "Núcleos", valor: maquina?.nucleos?.toString() ?? "não informado" },
              { rotulo: "Memória (deviceMemory)", valor: maquina?.memoriaGb ? `${maquina.memoriaGb} GB ou mais` : "não informada" },
              { rotulo: "Cota de disco do navegador", valor: formatarTamanho(maquina?.cotaDeDiscoBytes) },
              { rotulo: "WebCodecs", valor: maquina ? (maquina.webcodecs ? "sim" : "não") : "—" },
              { rotulo: "Navegador", valor: maquina?.navegador ?? "—" },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <Label htmlFor="bancada-arquivos">Arquivos de vídeo</Label>
          <Input
            id="bancada-arquivos"
            type="file"
            multiple
            accept="video/*,.mxf,.mov,.mts,.m2ts,.mkv"
            disabled={etapa !== null}
            onChange={(e) => setArquivos(Array.from(e.target.files ?? []))}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void medir()} disabled={arquivos.length === 0 || etapa !== null}>
              {etapa ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Video className="mr-2 h-4 w-4" aria-hidden />}
              Medir {arquivos.length > 0 ? `${arquivos.length} arquivo(s)` : ""}
            </Button>
            <Button variant="outline" onClick={() => void copiar()} disabled={resultados.length === 0}>
              <Copy className="mr-2 h-4 w-4" aria-hidden /> Copiar resultado (JSON)
            </Button>
          </div>
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {etapa ?? "Cada arquivo leva alguns segundos: são medidos 10 s do meio do vídeo."}
          </p>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {resultados.map((r) => (
          <CartaoDoResultado key={`${r.arquivo.nome}-${r.medidoEm}`} r={r} />
        ))}
      </div>
    </div>
  );
};

export default AdminBancadaVideo;
