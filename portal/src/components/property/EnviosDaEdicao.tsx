import { useRef, type ChangeEvent } from "react";
import { FileUp, Pause, Play, RotateCcw, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useConfirm } from "@/hooks/useConfirm";
import { useEnvioDeMidia, type Envio } from "@/hooks/useEnvioDeMidia";
import { ACEITE_DE_ARQUIVOS, impressaoBase, impressaoDoArquivo, mensagemDaSelecao, type ResultadoDaSelecao } from "@/lib/envioMultipart";
import { formatarTamanho } from "@/lib/armazenamento";
import type { StatusDoEnvio } from "@/lib/enviosSalvos";

// Envio do material da edição pelo navegador (BP-7.07, D4, RF2, RNF1). A fila
// em si vive no EnvioDeMidiaProvider, no layout do painel: sair da aba ou da
// página não para o envio. Aqui ficam o botão de escolher arquivos e a lista
// dos envios desta edição.

const ROTULO_DO_STATUS: Record<StatusDoEnvio, string> = {
  na_fila: "Na fila",
  enviando: "Enviando",
  pausado: "Pausado",
  interrompido: "Interrompido",
  concluido: "Enviado",
  erro: "Erro",
};

function avisar(r: ResultadoDaSelecao) {
  const m = mensagemDaSelecao(r);
  if (!m) return;
  if (m.tipo === "sucesso") toast.success(m.texto);
  else toast.error(m.texto);
}

interface BotaoEnviarMaterialProps {
  propertyId: string;
  /** Pasta aberta na tela; `null` é a raiz da edição. */
  pastaId: string | null;
  disabled?: boolean;
}

/** Escolhe um ou mais vídeos e fotos e põe na fila de envio, na pasta aberta. */
export const BotaoEnviarMaterial = ({ propertyId, pastaId, disabled }: BotaoEnviarMaterialProps) => {
  const { adicionar } = useEnvioDeMidia();
  const entrada = useRef<HTMLInputElement>(null);

  const aoEscolher = async (e: ChangeEvent<HTMLInputElement>) => {
    const arquivos = Array.from(e.target.files ?? []);
    // Limpa para que escolher o mesmo arquivo de novo dispare o evento.
    e.target.value = "";
    if (arquivos.length === 0) return;
    avisar(await adicionar(arquivos, { propertyId, folderId: pastaId }));
  };

  return (
    <>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => entrada.current?.click()}>
        <Upload className="mr-1.5 h-4 w-4" /> Enviar arquivos
      </Button>
      <input
        ref={entrada}
        type="file"
        multiple
        accept={ACEITE_DE_ARQUIVOS}
        className="hidden"
        aria-label="Escolher arquivos para enviar"
        data-testid="entrada-de-envio"
        onChange={aoEscolher}
      />
    </>
  );
};

interface ItemDoEnvioProps {
  envio: Envio;
  podeEditar: boolean;
}

const ItemDoEnvio = ({ envio, podeEditar }: ItemDoEnvioProps) => {
  const { adicionar, pausar, continuar, cancelar, remover } = useEnvioDeMidia();
  const confirm = useConfirm();
  const entrada = useRef<HTMLInputElement>(null);
  // Original e versão de relatório da mesma foto aparecem em linhas próprias:
  // o rótulo das ações distingue as duas para quem usa leitor de tela.
  const rotulo = envio.variante === "relatorio" ? `${envio.nome} (versão do relatório)` : envio.nome;
  const porcentagem = envio.tamanho > 0 ? Math.floor((envio.enviados / envio.tamanho) * 100) : envio.status === "concluido" ? 100 : 0;

  const aoEscolherDeNovo = async (e: ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    e.target.value = "";
    if (!arquivo) return;
    // Só retoma com o mesmo arquivo; outro viraria um envio novo sem a pessoa
    // pedir. A versão de relatório se retoma escolhendo o original dela.
    if (impressaoDoArquivo(arquivo) !== impressaoBase(envio.impressao)) {
      toast.error(`Este não é o arquivo "${envio.nome}". Escolha o mesmo arquivo, sem alterações.`);
      return;
    }
    avisar(await adicionar([arquivo], { propertyId: envio.propertyId, folderId: null }));
  };

  const confirmarCancelar = async () => {
    const ok = await confirm({
      title: `Cancelar o envio de "${rotulo}"?`,
      description: "O que já subiu é descartado. O arquivo continua na lista do material, aguardando envio.",
      confirmLabel: "Cancelar envio",
      destructive: true,
    });
    if (ok) await cancelar(envio.id);
  };

  const ativo = envio.status === "na_fila" || envio.status === "enviando";

  return (
    <li className="space-y-2 px-3 py-2">
      <div className="flex items-center gap-3">
        <FileUp className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate" title={envio.nome}>
          {envio.nome}
          {envio.variante === "relatorio" && <span className="ml-1.5 text-xs text-muted-foreground">versão do relatório</span>}
        </span>
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
          {formatarTamanho(envio.enviados)} de {formatarTamanho(envio.tamanho)}
        </span>
        <Badge variant={envio.status === "erro" ? "destructive" : "outline"}>{ROTULO_DO_STATUS[envio.status]}</Badge>
        {podeEditar && (
          <div className="flex shrink-0 items-center gap-1">
            {ativo && (
              <Button variant="ghost" size="icon" aria-label={`Pausar o envio de ${rotulo}`} onClick={() => pausar(envio.id)}>
                <Pause className="h-4 w-4" />
              </Button>
            )}
            {(envio.status === "pausado" || envio.status === "erro") && envio.arquivo && (
              <Button variant="ghost" size="icon" aria-label={`Continuar o envio de ${rotulo}`} onClick={() => continuar(envio.id)}>
                {envio.status === "erro" ? <RotateCcw className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </Button>
            )}
            {envio.status === "concluido" ? (
              <Button variant="ghost" size="icon" aria-label={`Tirar ${rotulo} da lista de envios`} onClick={() => remover(envio.id)}>
                <X className="h-4 w-4" />
              </Button>
            ) : (
              <Button variant="ghost" size="icon" aria-label={`Cancelar o envio de ${rotulo}`} onClick={confirmarCancelar}>
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        )}
      </div>
      {envio.status !== "concluido" && (
        <div className="flex items-center gap-3">
          <Progress value={porcentagem} className="h-2" aria-label={`Progresso do envio de ${rotulo}`} aria-valuetext={`${porcentagem}%`} />
          <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{porcentagem}%</span>
        </div>
      )}
      {envio.status === "erro" && envio.erro && <p className="text-sm text-destructive">{envio.erro}</p>}
      {!envio.arquivo && envio.status !== "concluido" && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>A página foi recarregada. Escolha o mesmo arquivo para continuar de onde parou.</span>
          {podeEditar && (
            <>
              <Button size="sm" variant="outline" onClick={() => entrada.current?.click()}>
                Escolher arquivo
              </Button>
              <input
                ref={entrada}
                type="file"
                accept={ACEITE_DE_ARQUIVOS}
                className="hidden"
                aria-label={`Escolher de novo o arquivo ${rotulo}`}
                onChange={aoEscolherDeNovo}
              />
            </>
          )}
        </div>
      )}
    </li>
  );
};

interface ListaDeEnviosProps {
  propertyId: string;
  podeEditar: boolean;
}

/** Envios desta edição, em andamento ou interrompidos, com progresso e ações. */
export const ListaDeEnvios = ({ propertyId, podeEditar }: ListaDeEnviosProps) => {
  const { envios, remover } = useEnvioDeMidia();
  const daEdicao = envios.filter((e) => e.propertyId === propertyId);
  if (daEdicao.length === 0) return null;
  const concluidos = daEdicao.filter((e) => e.status === "concluido");

  return (
    <section aria-label="Envios" className="mb-4 rounded-md border">
      <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
        <h3 className="text-sm font-medium">Envios</h3>
        {concluidos.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => concluidos.forEach((e) => remover(e.id))}>
            Limpar enviados
          </Button>
        )}
      </div>
      <ul className="divide-y">
        {daEdicao.map((envio) => (
          <ItemDoEnvio key={envio.id} envio={envio} podeEditar={podeEditar} />
        ))}
      </ul>
    </section>
  );
};
