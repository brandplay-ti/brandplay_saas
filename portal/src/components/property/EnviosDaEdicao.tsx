import { useRef, useState, type ChangeEvent } from "react";
import { Cpu, FileUp, Pause, Play, RotateCcw, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useConfirm } from "@/hooks/useConfirm";
import { useEnvioDeMidia, type Envio, type Preparo } from "@/hooks/useEnvioDeMidia";
import {
  ACEITE_DE_ARQUIVOS,
  impressaoBase,
  impressaoDoArquivo,
  mensagemDaSelecao,
  ROTULO_DA_VARIANTE,
  tipoDaMidia,
  type ResultadoDaSelecao,
} from "@/lib/envioMultipart";
import { formatarTamanho } from "@/lib/armazenamento";
import type { StatusDoEnvio } from "@/lib/enviosSalvos";
import type { StatusDoPreparo } from "@/lib/preparosSalvos";
import { ROTULO_DA_ETAPA } from "@/lib/processamentoNoNavegador";
import { DialogoDeCapacidade } from "@/components/property/TesteDeCapacidade";

// Envio do material da edição pelo navegador (BP-7.07, D4, RF2, RNF1). A fila
// em si vive no EnvioDeMidiaProvider, no layout do painel: sair da aba ou da
// página não para o envio. Aqui ficam o botão de escolher arquivos (com o
// teste de capacidade dos vídeos, BP-7.06) e a lista dos envios e preparos
// desta edição (BP-7.08).

const ROTULO_DO_STATUS: Record<StatusDoEnvio, string> = {
  na_fila: "Na fila",
  enviando: "Enviando",
  pausado: "Pausado",
  interrompido: "Interrompido",
  concluido: "Enviado",
  erro: "Erro",
};

const ROTULO_DO_PREPARO: Record<StatusDoPreparo, string> = {
  na_fila: "Aguardando",
  preparando: "Processando",
  interrompido: "Interrompido",
  erro: "Vai para o servidor",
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
  // Seleção com vídeo: espera o teste de capacidade antes de ir para a fila.
  const [escolha, setEscolha] = useState<{ todos: File[]; videos: File[] } | null>(null);

  const aoEscolher = async (e: ChangeEvent<HTMLInputElement>) => {
    const arquivos = Array.from(e.target.files ?? []);
    // Limpa para que escolher o mesmo arquivo de novo dispare o evento.
    e.target.value = "";
    if (arquivos.length === 0) return;
    const videos = arquivos.filter((a) => tipoDaMidia(a) === "video");
    if (videos.length > 0) {
      setEscolha({ todos: arquivos, videos });
      return;
    }
    avisar(await adicionar(arquivos, { propertyId, folderId: pastaId }));
  };

  const aoConfirmar = async (enviar: File[], processar: Set<File>) => {
    if (!escolha) return;
    const vao = new Set(enviar);
    const arquivos = escolha.todos.filter((a) => tipoDaMidia(a) !== "video" || vao.has(a));
    setEscolha(null);
    avisar(await adicionar(arquivos, { propertyId, folderId: pastaId }, processar));
  };

  return (
    <>
      <DialogoDeCapacidade
        videos={escolha?.videos ?? null}
        outros={escolha ? escolha.todos.length - escolha.videos.length : 0}
        aoConfirmar={aoConfirmar}
        aoCancelar={() => setEscolha(null)}
      />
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
  // Original e versões geradas do mesmo arquivo aparecem em linhas próprias:
  // o rótulo das ações distingue as versões para quem usa leitor de tela.
  const rotuloDaVariante = ROTULO_DA_VARIANTE[envio.variante] ?? null;
  const rotulo = rotuloDaVariante ? `${envio.nome} (${rotuloDaVariante})` : envio.nome;
  const porcentagem = envio.tamanho > 0 ? Math.floor((envio.enviados / envio.tamanho) * 100) : envio.status === "concluido" ? 100 : 0;

  const aoEscolherDeNovo = async (e: ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    e.target.value = "";
    if (!arquivo) return;
    // Só retoma com o mesmo arquivo; outro viraria um envio novo sem a pessoa
    // pedir. As versões geradas se retomam escolhendo o original delas.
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
          {rotuloDaVariante && <span className="ml-1.5 text-xs text-muted-foreground">{rotuloDaVariante}</span>}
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

interface ItemDoPreparoProps {
  preparo: Preparo;
  podeEditar: boolean;
}

/** Vídeo sendo processado nesta máquina (BP-7.08), ao lado do envio do original. */
const ItemDoPreparo = ({ preparo, podeEditar }: ItemDoPreparoProps) => {
  const { adicionar, cancelarPreparo } = useEnvioDeMidia();
  const confirm = useConfirm();
  const entrada = useRef<HTMLInputElement>(null);
  const rotulo = `${preparo.nome} (processamento)`;
  const porcentagem = Math.floor(preparo.progresso * 100);

  const aoEscolherDeNovo = async (e: ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    e.target.value = "";
    if (!arquivo) return;
    if (impressaoDoArquivo(arquivo) !== preparo.impressao) {
      toast.error(`Este não é o arquivo "${preparo.nome}". Escolha o mesmo arquivo, sem alterações.`);
      return;
    }
    avisar(await adicionar([arquivo], { propertyId: preparo.propertyId, folderId: null }));
  };

  const confirmarCancelar = async () => {
    if (preparo.status === "erro") return cancelarPreparo(preparo.id);
    const ok = await confirm({
      title: `Parar o processamento de "${preparo.nome}"?`,
      description: "O original continua subindo. O processamento deste vídeo fica com o servidor.",
      confirmLabel: "Parar processamento",
      destructive: true,
    });
    if (ok) cancelarPreparo(preparo.id);
  };

  return (
    <li className="space-y-2 px-3 py-2">
      <div className="flex items-center gap-3">
        <Cpu className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate" title={preparo.nome}>
          {preparo.nome}
          <span className="ml-1.5 text-xs text-muted-foreground">
            {preparo.status === "preparando" && preparo.etapa ? ROTULO_DA_ETAPA[preparo.etapa] : "processamento nesta máquina"}
          </span>
        </span>
        <Badge variant="outline">{ROTULO_DO_PREPARO[preparo.status]}</Badge>
        {podeEditar && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={preparo.status === "erro" ? `Tirar ${rotulo} da lista` : `Parar o processamento de ${preparo.nome}`}
            onClick={confirmarCancelar}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      {(preparo.status === "preparando" || preparo.status === "na_fila") && (
        <div className="flex items-center gap-3">
          <Progress value={porcentagem} className="h-2" aria-label={`Progresso do processamento de ${preparo.nome}`} aria-valuetext={`${porcentagem}%`} />
          <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{porcentagem}%</span>
        </div>
      )}
      {preparo.status === "erro" && preparo.erro && <p className="text-sm text-muted-foreground">{preparo.erro}</p>}
      {preparo.status === "interrompido" && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>A página foi recarregada. Escolha o mesmo vídeo para processar de novo nesta máquina.</span>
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
  const { envios, preparos, remover } = useEnvioDeMidia();
  const daEdicao = envios.filter((e) => e.propertyId === propertyId);
  const preparosDaEdicao = preparos.filter((p) => p.propertyId === propertyId);
  if (daEdicao.length === 0 && preparosDaEdicao.length === 0) return null;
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
        {preparosDaEdicao.map((preparo) => (
          <ItemDoPreparo key={preparo.id} preparo={preparo} podeEditar={podeEditar} />
        ))}
        {daEdicao.map((envio) => (
          <ItemDoEnvio key={envio.id} envio={envio} podeEditar={podeEditar} />
        ))}
      </ul>
    </section>
  );
};
