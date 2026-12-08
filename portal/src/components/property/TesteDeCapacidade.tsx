import { useEffect, useState } from "react";
import { Cpu, Gauge, Server, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/common/ResponsiveDialog";
import { formatarTamanho } from "@/lib/armazenamento";
import { arquivoNaoLido, infoDaMaquina, type InfoDaMaquina } from "@/lib/bancadaDeVideo";
import { formatarDuracao, HORAS_POR_VEZ, MOTIVO_DO_PLANO_B, planejarEnvio } from "@/lib/capacidadeDeVideo";
import { descreverFormato, testarVideo, type ResultadoDoTeste } from "@/lib/testeDeCapacidade";

// Teste de capacidade antes do envio (BP-7.06, D5a, D5c, RF13). Para cada
// vídeo escolhido mostra o formato, onde ele vai ser processado e quanto
// tempo leva nesta máquina. O que passa das 2 horas por envio fica para o
// próximo; o que a máquina não processa sobe só com o original e o servidor
// processa (BP-7.10). A decisão é só de experiência: o servidor confere o que
// recebe (RNF5).

type Linha = { arquivo: File; resultado: ResultadoDoTeste | null; marcado: boolean };

/** Resultado de quando nem o teste roda: o vídeo vai para o servidor. */
function semTeste(arquivo: File, erro: unknown): ResultadoDoTeste {
  return {
    info: arquivoNaoLido(arquivo, erro),
    fator: 0,
    destino: { onde: "plano_b", motivo: "sem_medicao" },
    segundosEstimados: null,
    limitePorVezBytes: 0,
    reaproveitado: false,
  };
}

const MAQUINA_DESCONHECIDA: InfoDaMaquina = { navegador: "desconhecido", nucleos: null, memoriaGb: null, cotaDeDiscoBytes: null, webcodecs: false };

interface DialogoDeCapacidadeProps {
  /** Vídeos escolhidos; `null` fecha o diálogo. */
  videos: File[] | null;
  /** Arquivos que não são vídeo e vão junto (só para a contagem do botão). */
  outros: number;
  /** `enviar`: vídeos que sobem agora; `processar`: os que esta máquina prepara. */
  aoConfirmar: (enviar: File[], processar: Set<File>) => void;
  aoCancelar: () => void;
}

export const DialogoDeCapacidade = ({ videos, outros, aoConfirmar, aoCancelar }: DialogoDeCapacidadeProps) => {
  const [linhas, setLinhas] = useState<Linha[]>([]);

  useEffect(() => {
    if (!videos) return;
    let vivo = true;
    setLinhas(videos.map((arquivo) => ({ arquivo, resultado: null, marcado: true })));
    void (async () => {
      const maquina = await infoDaMaquina().catch(() => MAQUINA_DESCONHECIDA);
      // Um por vez: medir dois vídeos ao mesmo tempo falsearia a velocidade.
      for (const [i, arquivo] of videos.entries()) {
        if (!vivo) return;
        const resultado = await testarVideo(arquivo, maquina).catch((e: unknown) => semTeste(arquivo, e));
        if (!vivo) return;
        setLinhas((atual) => atual.map((l, j) => (j === i ? { ...l, resultado } : l)));
      }
    })();
    return () => {
      vivo = false;
    };
  }, [videos]);

  const testados = linhas.filter((l) => l.resultado).length;
  const testando = testados < linhas.length;
  const chaveDe = (i: number) => String(i);
  const plano = planejarEnvio(
    linhas.flatMap((l, i) =>
      l.marcado && l.resultado ? [{ chave: chaveDe(i), destino: l.resultado.destino, segundosEstimados: l.resultado.segundosEstimados }] : [],
    ),
  );
  const agora = new Set(plano.agora);
  const proximaVez = new Set(plano.proximaVez);
  const vaoAgora = linhas.filter((l, i) => l.marcado && l.resultado && !proximaVez.has(chaveDe(i)));
  const total = vaoAgora.length + outros;
  // O limite por envio depende do formato: mostra o do formato mais pesado
  // entre os que esta máquina processa.
  const limites = linhas
    .map((l) => l.resultado)
    .filter((r): r is ResultadoDoTeste => !!r && r.destino.onde === "navegador" && r.limitePorVezBytes > 0)
    .map((r) => r.limitePorVezBytes);
  const limite = limites.length > 0 ? Math.min(...limites) : null;

  const confirmar = () => {
    const processar = new Set(linhas.filter((_, i) => agora.has(chaveDe(i))).map((l) => l.arquivo));
    aoConfirmar(
      vaoAgora.map((l) => l.arquivo),
      processar,
    );
  };

  const marcar = (i: number, marcado: boolean) => setLinhas((atual) => atual.map((l, j) => (j === i ? { ...l, marcado } : l)));

  return (
    <ResponsiveDialog open={videos !== null} onOpenChange={(aberto) => !aberto && aoCancelar()}>
      <ResponsiveDialogContent className="max-w-2xl">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Teste dos vídeos nesta máquina</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            {testando
              ? `Testando ${Math.min(testados + 1, linhas.length)} de ${linhas.length}. O arquivo não sai desta máquina durante o teste.`
              : `Cada envio processa até ${HORAS_POR_VEZ} horas de trabalho nesta máquina. O original de todos sobe para o armazenamento.`}
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody>
          <ul className="divide-y rounded-md border" aria-label="Vídeos escolhidos">
            {linhas.map((linha, i) => {
              const r = linha.resultado;
              const chave = chaveDe(i);
              return (
                <li key={chave} className="flex items-start gap-3 px-3 py-2">
                  <Checkbox
                    className="mt-1"
                    checked={linha.marcado}
                    onCheckedChange={(v) => marcar(i, v === true)}
                    aria-label={`Enviar ${linha.arquivo.name} agora`}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="truncate text-sm font-medium" title={linha.arquivo.name}>
                      {linha.arquivo.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatarTamanho(linha.arquivo.size)}
                      {r && ` · ${descreverFormato(r.info)}`}
                    </p>
                    <p className="flex items-center gap-1.5 text-sm" data-testid="destino-do-video">
                      {!r ? (
                        <>
                          {/* Sem animação: um ícone girando sobre o fundo do diálogo
                              faz o navegador redesenhar a tela a cada quadro e
                              disputa a GPU com o codificador. Medido em 2026-12-08:
                              a medição caía de ~6× para ~1,8× o tempo real. */}
                          <Gauge className="h-3.5 w-3.5" aria-hidden /> Testando…
                        </>
                      ) : !linha.marcado ? (
                        <span className="text-muted-foreground">Não vai neste envio</span>
                      ) : agora.has(chave) ? (
                        <>
                          <Cpu className="h-3.5 w-3.5" aria-hidden /> Processa nesta máquina, cerca de {formatarDuracao(r.segundosEstimados)}
                        </>
                      ) : proximaVez.has(chave) ? (
                        <>
                          <Timer className="h-3.5 w-3.5" aria-hidden /> Fica para o próximo envio
                        </>
                      ) : (
                        <>
                          <Server className="h-3.5 w-3.5" aria-hidden /> Processa no servidor
                        </>
                      )}
                    </p>
                    {r && linha.marcado && r.destino.onde === "plano_b" && (
                      <p className="text-xs text-muted-foreground">{MOTIVO_DO_PLANO_B[r.destino.motivo]}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {!testando && (
            <div className="mt-3 space-y-1 text-sm text-muted-foreground" aria-live="polite">
              <p>
                Tempo nesta máquina: {formatarDuracao(plano.segundosAgora)} de {HORAS_POR_VEZ} h.
                {limite !== null && ` Neste formato, cabem cerca de ${formatarTamanho(limite)} de vídeo por envio.`}
              </p>
              {proximaVez.size > 0 && (
                <p>
                  {proximaVez.size === 1 ? "1 vídeo passaria" : `${proximaVez.size} vídeos passariam`} das {HORAS_POR_VEZ} horas: envie depois que este
                  terminar.
                </p>
              )}
            </div>
          )}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={aoCancelar}>
            Cancelar
          </Button>
          <Button onClick={confirmar} disabled={testando || total === 0}>
            {total === 1 ? "Enviar 1 arquivo" : `Enviar ${total} arquivos`}
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
};
