import { useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, Archive, ChevronLeft, ChevronRight, FileWarning, Files, HardDrive, Scale, Users } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EvolucaoDoArmazenamento } from "@/components/admin/EvolucaoDoArmazenamento";
import { SessaoParaNomes } from "@/components/admin/SessaoParaNomes";
import { StatTile } from "@/components/admin/StatTile";
import { Breadcrumbs } from "@/components/common/Breadcrumbs";
import { FiltrosMobile } from "@/components/common/FiltrosMobile";
import { ListaResponsiva, type ColunaDaLista } from "@/components/common/ListaResponsiva";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { DateInput } from "@/components/DateInput";
import { useArmazenamentoArquivos, useArmazenamentoCliente, useArmazenamentoNomes } from "@/hooks/useArmazenamentoAdmin";
import { useActiveSupportSession, usePlatformRole } from "@/hooks/usePlatformAdmin";
import { useFiltroSalvo } from "@/hooks/useFiltroSalvo";
import { useIsMobile } from "@/hooks/use-mobile";
import { fatiaDoTotal, formatarTamanho } from "@/lib/armazenamento";
import {
  arvoreDeProjetos,
  FAIXAS_DE_ARQUIVO,
  idCurto,
  limitesDaFaixaDeArquivo,
  nomeDoUsuario,
  pastasDaEdicao,
  ORDENS_DOS_ARQUIVOS,
  ROTULO_DA_FAIXA,
  ROTULO_DA_ORDEM,
  ROTULO_DO_STATUS,
  ROTULO_DO_TIPO,
  rotuloDoFormato,
  rotuloDaEdicao,
  rotuloDoProjetoComNome,
  STATUS_DE_MIDIA,
  type ArquivoDoArmazenamento,
  type FaixaDeArquivo,
  type FiltrosDosArquivos,
  type OrdemDosArquivos,
  type StatusDeMidia,
  type TipoDeMidia,
} from "@/lib/armazenamentoAdmin";
import { formatDate } from "@/lib/billing";
import { formatarNumero } from "@/lib/mascaras";
import { formatMonth } from "@/lib/platformAdmin";
import { TIPOS_DE_CLIENTE } from "@/lib/permissoes";

const POR_PAGINA = 50;
const TODOS = "todos";
const SIM_NAO = ["todos", "sim", "nao"] as const;
type SimNao = (typeof SIM_NAO)[number];

const ESTILO_DO_TOOLTIP = {
  cursor: { fill: "hsl(var(--muted))", opacity: 0.5 },
  contentStyle: {
    background: "hsl(var(--popover))",
    border: "1px solid hsl(var(--border))",
    borderRadius: 8,
    fontSize: 12,
  },
} as const;
const EIXO = { tickLine: false, axisLine: false, tick: { fontSize: 11, fill: "hsl(var(--muted-foreground))" } } as const;

const simNaoParaBool = (v: SimNao) => (v === "sim" ? true : v === "nao" ? false : undefined);

/**
 * Armazenamento de um cliente no R2 (BP-54.05): resumo, árvore projeto →
 * edição, histograma, envios por mês e a lista de arquivos paginada no
 * servidor. Sem sessão de suporte, só métricas e ids (D7): projeto e edição
 * por número, arquivo pelo id curto. Com sessão de suporte no cliente (D-B,
 * BP-54.17), também os nomes e os envios por usuário. Nunca miniatura nem link
 * para o arquivo (D6).
 */
const AdminArmazenamentoCliente = () => {
  const { orgId = "" } = useParams<{ orgId: string }>();
  const isMobile = useIsMobile();
  const resumo = useArmazenamentoCliente(orgId);

  // Filtros da lista: por cliente, porque projeto e edição são ids dele.
  const tela = `armazenamento-cliente:${orgId}`;
  const opcoes = { escopo: "plataforma" } as const;
  const [ordem, setOrdem] = useFiltroSalvo<OrdemDosArquivos>(tela, "ordem", "mais_pesados", {
    ...opcoes,
    permitidos: ORDENS_DOS_ARQUIVOS,
  });
  const [projeto, setProjeto] = useFiltroSalvo(tela, "projeto", TODOS, opcoes);
  const [edicao, setEdicao] = useFiltroSalvo(tela, "edicao", TODOS, opcoes);
  const [pasta, setPasta] = useFiltroSalvo(tela, "pasta", TODOS, opcoes);
  const [tipo, setTipo] = useFiltroSalvo<TipoDeMidia | "todos">(tela, "tipo", TODOS, {
    ...opcoes,
    permitidos: [TODOS, "video", "foto", "arquivo"],
  });
  const [formato, setFormato] = useFiltroSalvo(tela, "formato", TODOS, opcoes);
  const [status, setStatus] = useFiltroSalvo<StatusDeMidia | "todos">(tela, "status", TODOS, {
    ...opcoes,
    permitidos: [TODOS, ...STATUS_DE_MIDIA],
  });
  const [variante, setVariante] = useFiltroSalvo(tela, "variante", TODOS, opcoes);
  const [faixa, setFaixa] = useFiltroSalvo<FaixaDeArquivo>(tela, "faixa", "todas", { ...opcoes, permitidos: FAIXAS_DE_ARQUIVO });
  const [de, setDe] = useFiltroSalvo(tela, "de", "", opcoes);
  const [ate, setAte] = useFiltroSalvo(tela, "ate", "", opcoes);
  const [arquivados, setArquivados] = useFiltroSalvo<SimNao>(tela, "arquivados", TODOS, { ...opcoes, permitidos: SIM_NAO });
  const [noRelatorio, setNoRelatorio] = useFiltroSalvo<SimNao>(tela, "noRelatorio", TODOS, { ...opcoes, permitidos: SIM_NAO });
  const [pagina, setPagina] = useState(1);

  const filtros = useMemo<FiltrosDosArquivos>(
    () => ({
      projeto_id: projeto !== TODOS ? projeto : undefined,
      edicao_id: edicao !== TODOS ? edicao : undefined,
      pasta_id: pasta !== TODOS ? pasta : undefined,
      tipo: tipo !== TODOS ? tipo : undefined,
      formato: formato !== TODOS ? formato : undefined,
      status: status !== TODOS ? status : undefined,
      variante: variante !== TODOS ? variante : undefined,
      enviado_de: de || undefined,
      enviado_ate: ate || undefined,
      ...limitesDaFaixaDeArquivo(faixa),
      arquivados: simNaoParaBool(arquivados),
      no_relatorio: simNaoParaBool(noRelatorio),
    }),
    [projeto, edicao, pasta, tipo, formato, status, variante, de, ate, faixa, arquivados, noRelatorio],
  );

  // Mudou filtro ou ordem, volta à primeira página (ajuste durante o render,
  // sem efeito).
  const assinatura = JSON.stringify([filtros, ordem]);
  const [assinaturaAnterior, setAssinaturaAnterior] = useState(assinatura);
  if (assinatura !== assinaturaAnterior) {
    setAssinaturaAnterior(assinatura);
    setPagina(1);
  }

  const arquivos = useArmazenamentoArquivos(orgId, filtros, ordem, pagina, POR_PAGINA);
  const r = resumo.data;
  const arvore = useMemo(() => arvoreDeProjetos(r?.por_projeto ?? []), [r]);
  const edicoesDoProjeto = arvore.find((p) => p.raiz_id === projeto)?.edicoes ?? [];

  // Nomes (D-B): só com sessão de suporte vigente neste cliente. O banco
  // confere de novo e audita cada leitura.
  const { isPlatformStaff } = usePlatformRole();
  const sessao = useActiveSupportSession(isPlatformStaff);
  const sessaoAqui = sessao.data?.organization_id === orgId;
  const idsDaPagina = arquivos.data?.itens.map((a) => a.media_id) ?? [];
  const nomesQ = useArmazenamentoNomes(orgId, idsDaPagina, sessaoAqui);
  const nomes = sessaoAqui ? nomesQ.data ?? null : null;
  const raizDe = useMemo(() => new Map((r?.por_projeto ?? []).map((p) => [p.property_id, p.raiz_id])), [r]);
  const edicoesDoFiltro = edicao !== TODOS ? [edicao] : projeto !== TODOS ? edicoesDoProjeto.map((e) => e.property_id) : null;
  const pastasDoFiltro = pastasDaEdicao(nomes, null).filter((p) => !edicoesDoFiltro || edicoesDoFiltro.includes(p.property_id));
  const nomeDaPasta = new Map((nomes?.pastas ?? []).map((p) => [p.id, p.nome]));

  const escolherProjeto = (raizId: string | null, propertyId?: string) => {
    setProjeto(raizId ?? TODOS);
    setEdicao(propertyId ?? TODOS);
    setPasta(TODOS);
  };

  const avancadosAtivos = [
    projeto !== TODOS,
    edicao !== TODOS,
    pasta !== TODOS,
    formato !== TODOS,
    status !== TODOS,
    variante !== TODOS,
    faixa !== "todas",
    !!de,
    !!ate,
    arquivados !== TODOS,
    noRelatorio !== TODOS,
  ].filter(Boolean).length;
  const limparFiltros = () => {
    setProjeto(TODOS);
    setEdicao(TODOS);
    setPasta(TODOS);
    setTipo(TODOS);
    setFormato(TODOS);
    setStatus(TODOS);
    setVariante(TODOS);
    setFaixa("todas");
    setDe("");
    setAte("");
    setArquivados(TODOS);
    setNoRelatorio(TODOS);
  };

  if (resumo.isLoading) return <LoadingSkeleton />;
  if (resumo.isError) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Não foi possível carregar o armazenamento</AlertTitle>
        <AlertDescription>Tente recarregar a página em instantes.</AlertDescription>
      </Alert>
    );
  }
  if (!r) {
    return (
      <div className="space-y-4">
        <Breadcrumbs items={[{ label: "Armazenamento", to: "/admin/armazenamento" }, { label: "Cliente" }]} />
        <p className="text-sm text-muted-foreground">Organização não encontrada.</p>
      </div>
    );
  }

  const tipoDoCliente = TIPOS_DE_CLIENTE.find((t) => t.key === r.organizacao.tipo_cliente)?.label;
  const pagina_ = arquivos.data;
  const totalDePaginas = pagina_ ? Math.max(1, Math.ceil(pagina_.total / POR_PAGINA)) : 1;
  const maiorFaixa = Math.max(1, ...r.histograma.map((h) => h.arquivos));

  const camposDoFiltro = (
    <>
      <Campo id="arq-projeto" rotulo="Projeto">
        <Select value={projeto} onValueChange={(v) => escolherProjeto(v === TODOS ? null : v)}>
          <SelectTrigger id="arq-projeto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos</SelectItem>
            {arvore
              .filter((p) => p.raiz_id)
              .map((p) => (
                <SelectItem key={p.chave} value={p.raiz_id!}>
                  {rotuloDoProjetoComNome(p.projeto_numero, null, { raiz_id: p.raiz_id }, nomes)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="arq-edicao" rotulo="Edição">
        <Select
          value={edicao}
          onValueChange={(v) => {
            setEdicao(v);
            setPasta(TODOS);
          }}
          disabled={projeto === TODOS}
        >
          <SelectTrigger id="arq-edicao">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todas</SelectItem>
            {edicoesDoProjeto.map((e) => (
              <SelectItem key={e.property_id} value={e.property_id}>
                {rotuloDaEdicao(arvore.find((p) => p.raiz_id === projeto)?.projeto_numero, e.edicao_numero, e.property_id, nomes)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      {(nomes || pasta !== TODOS) && (
        <Campo id="arq-pasta" rotulo="Pasta">
          <Select value={pasta} onValueChange={setPasta}>
            <SelectTrigger id="arq-pasta">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todas</SelectItem>
              {pasta !== TODOS && !nomeDaPasta.has(pasta) && <SelectItem value={pasta}>Pasta escolhida</SelectItem>}
              {pastasDoFiltro.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.arquivada ? `${p.nome} (arquivada)` : p.nome}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Campo>
      )}
      <Campo id="arq-tipo" rotulo="Tipo">
        <Select value={tipo} onValueChange={(v) => setTipo(v as TipoDeMidia | "todos")}>
          <SelectTrigger id="arq-tipo">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos</SelectItem>
            <SelectItem value="video">Vídeo</SelectItem>
            <SelectItem value="foto">Foto</SelectItem>
            <SelectItem value="arquivo">Documento</SelectItem>
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="arq-formato" rotulo="Formato">
        <Select value={formato} onValueChange={setFormato}>
          <SelectTrigger id="arq-formato">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos</SelectItem>
            {r.por_formato
              .filter((f) => f.formato)
              .map((f) => (
                <SelectItem key={f.formato} value={f.formato!}>
                  {rotuloDoFormato(f.formato)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="arq-status" rotulo="Status">
        <Select value={status} onValueChange={(v) => setStatus(v as StatusDeMidia | "todos")}>
          <SelectTrigger id="arq-status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos</SelectItem>
            {STATUS_DE_MIDIA.map((s) => (
              <SelectItem key={s} value={s}>
                {ROTULO_DO_STATUS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="arq-variante" rotulo="Versão">
        <Select value={variante} onValueChange={setVariante}>
          <SelectTrigger id="arq-variante">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todas</SelectItem>
            {r.por_variante.map((v) => (
              <SelectItem key={v.variante} value={v.variante}>
                {v.variante}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="arq-faixa" rotulo="Tamanho">
        <Select value={faixa} onValueChange={(v) => setFaixa(v as FaixaDeArquivo)}>
          <SelectTrigger id="arq-faixa">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Qualquer</SelectItem>
            {FAIXAS_DE_ARQUIVO.filter((f) => f !== "todas").map((f) => (
              <SelectItem key={f} value={f}>
                {ROTULO_DA_FAIXA[f]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="arq-de" rotulo="Enviado de">
        <DateInput id="arq-de" value={de} onValueChange={setDe} />
      </Campo>
      <Campo id="arq-ate" rotulo="Enviado até">
        <DateInput id="arq-ate" value={ate} onValueChange={setAte} />
      </Campo>
      <Campo id="arq-arquivados" rotulo="Arquivados">
        <Select value={arquivados} onValueChange={(v) => setArquivados(v as SimNao)}>
          <SelectTrigger id="arq-arquivados">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos</SelectItem>
            <SelectItem value="nao">Só ativos</SelectItem>
            <SelectItem value="sim">Só arquivados</SelectItem>
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="arq-relatorio" rotulo="No relatório">
        <Select value={noRelatorio} onValueChange={(v) => setNoRelatorio(v as SimNao)}>
          <SelectTrigger id="arq-relatorio">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos</SelectItem>
            <SelectItem value="sim">Marcados</SelectItem>
            <SelectItem value="nao">Não marcados</SelectItem>
          </SelectContent>
        </Select>
      </Campo>
    </>
  );

  const colunas: ColunaDaLista<ArquivoDoArmazenamento>[] = [
    {
      id: "id",
      cabecalho: "Arquivo",
      papel: "titulo",
      celula: (a) => {
        const nome = nomes?.arquivos[a.media_id];
        const daPasta = a.pasta_id ? nomeDaPasta.get(a.pasta_id) : undefined;
        return (
          <div className="min-w-0">
            {nome ? (
              <p className="truncate text-sm font-medium" title={`${nome} · ${a.media_id}`}>
                {nome}
              </p>
            ) : (
              <code className="text-xs" title={a.media_id}>
                {idCurto(a.media_id)}
              </code>
            )}
            <p className="text-xs text-muted-foreground">
              {rotuloDoProjetoComNome(a.projeto_numero, a.edicao_numero, a, nomes)}
              {daPasta ? ` › ${daPasta}` : ""}
            </p>
          </div>
        );
      },
    },
    {
      id: "tamanho",
      cabecalho: "Tamanho",
      papel: "status",
      celula: (a) => <span className="font-medium tabular-nums">{formatarTamanho(a.bytes)}</span>,
      cabecalhoClassName: "text-right",
      className: "text-right",
    },
    { id: "tipo", cabecalho: "Tipo", rotulo: "Tipo", celula: (a) => `${ROTULO_DO_TIPO[a.tipo] ?? a.tipo} · ${rotuloDoFormato(a.formato)}` },
    { id: "versoes", cabecalho: "Versões", rotulo: "Versões", celula: (a) => formatarNumero(a.versoes), cabecalhoClassName: "hidden lg:table-cell text-right", className: "hidden lg:table-cell text-right tabular-nums" },
    {
      id: "status",
      cabecalho: "Status",
      rotulo: "Status",
      celula: (a) => (
        <span className="inline-flex flex-wrap gap-1">
          <Badge variant={a.status === "erro" ? "destructive" : "secondary"}>{ROTULO_DO_STATUS[a.status] ?? a.status}</Badge>
          {a.arquivado && <Badge variant="outline">Arquivado</Badge>}
          {a.no_relatorio && <Badge variant="outline">Relatório</Badge>}
        </span>
      ),
    },
    { id: "enviado", cabecalho: "Enviado em", rotulo: "Enviado", celula: (a) => formatDate(a.enviado_em), cabecalhoClassName: "hidden md:table-cell", className: "hidden md:table-cell" },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="space-y-2">
        <Breadcrumbs items={[{ label: "Armazenamento", to: "/admin/armazenamento" }, { label: r.organizacao.nome }]} />
        <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">{r.organizacao.nome}</h1>
            <p className="text-sm text-muted-foreground">
              {tipoDoCliente} · arquivos no R2{nomes ? "." : ", por número de projeto e edição."}
            </p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to={`/admin/clientes/${r.organizacao.id}`}>Ver ficha do cliente</Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Total armazenado" value={formatarTamanho(r.total_bytes)} hint={`${formatarNumero(r.objetos)} objetos no R2`} icon={HardDrive} />
        <StatTile label="Arquivos" value={formatarNumero(r.arquivos)} icon={Files} />
        <StatTile
          label="Tamanho médio"
          value={formatarTamanho(r.tamanho_medio_bytes)}
          hint={`Mediana: ${formatarTamanho(r.tamanho_mediano_bytes)}`}
          icon={Scale}
        />
        <StatTile
          label="Maior arquivo"
          value={r.maior_arquivo ? formatarTamanho(r.maior_arquivo.bytes) : "—"}
          hint={
            r.maior_arquivo
              ? `${ROTULO_DO_TIPO[r.maior_arquivo.tipo]} · ${rotuloDoProjetoComNome(
                  r.maior_arquivo.projeto_numero,
                  r.maior_arquivo.edicao_numero,
                  { raiz_id: raizDe.get(r.maior_arquivo.property_id) ?? null, property_id: r.maior_arquivo.property_id },
                  nomes,
                )}`
              : undefined
          }
          icon={FileWarning}
        />
      </div>

      <SessaoParaNomes
        orgId={orgId}
        orgNome={r.organizacao.nome}
        sessao={sessao.data ?? null}
        erroDosNomes={sessaoAqui && nomesQ.isError}
      />

      <EvolucaoDoArmazenamento orgId={orgId} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Por tipo</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {r.por_tipo.length === 0 ? (
              <Vazio texto="Nenhum arquivo enviado." />
            ) : (
              r.por_tipo.map((t) => (
                <Fatia
                  key={t.tipo}
                  rotulo={ROTULO_DO_TIPO[t.tipo] ?? t.tipo}
                  valor={`${formatarTamanho(t.bytes)} · ${formatarNumero(t.arquivos)}`}
                  pct={fatiaDoTotal(t.bytes, r.total_bytes)}
                />
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pendências</CardTitle>
            <CardDescription>Envios com erro ou parados há mais de 24 h.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-3">
              <Linha rotulo="Arquivos com erro" valor={formatarNumero(r.pendencias.arquivos_com_erro)} alerta={r.pendencias.arquivos_com_erro > 0} />
              <Linha rotulo="Envios parados" valor={formatarNumero(r.pendencias.envios_parados)} alerta={r.pendencias.envios_parados > 0} />
              <Linha rotulo="Aguardando envio" valor={formatarNumero(r.pendencias.aguardando_envio)} />
              <Linha
                rotulo="Tamanho declarado diferente do real"
                valor={r.divergencia.arquivos > 0 ? `${formatarNumero(r.divergencia.arquivos)} (possível envio corrompido)` : "0"}
                alerta={r.divergencia.arquivos > 0}
              />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Archive className="h-4 w-4" aria-hidden="true" /> Arquivados
            </CardTitle>
            <CardDescription>Continuam ocupando o R2 e contam no total.</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatarTamanho(r.arquivados.bytes)}</p>
            <p className="text-sm text-muted-foreground">
              {formatarNumero(r.arquivados.arquivos)} {r.arquivados.arquivos === 1 ? "arquivo" : "arquivos"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Por projeto e edição</CardTitle>
          <CardDescription>Escolha um projeto ou edição para filtrar a lista de arquivos.</CardDescription>
        </CardHeader>
        <CardContent>
          {arvore.length === 0 ? (
            <Vazio texto="Nenhum arquivo enviado." />
          ) : (
            <ul className="space-y-4">
              {arvore.map((p) => (
                <li key={p.chave} className="space-y-2">
                  <BotaoDaArvore
                    rotulo={rotuloDoProjetoComNome(p.projeto_numero, null, { raiz_id: p.raiz_id, property_id: p.edicoes[0]?.property_id }, nomes)}
                    bytes={p.bytes}
                    arquivos={p.arquivos}
                    pct={fatiaDoTotal(p.bytes, r.total_bytes)}
                    ativo={projeto === p.raiz_id && edicao === TODOS}
                    onClick={() => escolherProjeto(p.raiz_id)}
                    destaque
                  />
                  {p.edicoes.some((e) => e.edicao_numero) && (
                    <ul className="space-y-2 border-l border-border pl-4">
                      {p.edicoes.map((e) => (
                        <li key={e.property_id}>
                          <BotaoDaArvore
                            rotulo={rotuloDaEdicao(p.projeto_numero, e.edicao_numero, e.property_id, nomes)}
                            bytes={e.bytes}
                            arquivos={e.arquivos}
                            pct={fatiaDoTotal(e.bytes, r.total_bytes)}
                            ativo={edicao === e.property_id}
                            onClick={() => escolherProjeto(p.raiz_id, e.property_id)}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tamanho dos arquivos</CardTitle>
            <CardDescription>Quantos arquivos em cada faixa.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-56" role="img" aria-label="Histograma de tamanho dos arquivos">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={r.histograma.map((h) => ({ ...h, rotulo: ROTULO_DA_FAIXA[h.faixa] }))}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="rotulo" {...EIXO} />
                  <YAxis allowDecimals={false} width={40} domain={[0, maiorFaixa]} {...EIXO} />
                  <Tooltip {...ESTILO_DO_TOOLTIP} formatter={(v: number) => [formatarNumero(v), "Arquivos"]} />
                  <Bar dataKey="arquivos" name="Arquivos" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} maxBarSize={40} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Envios por mês</CardTitle>
            <CardDescription>Últimos 12 meses, pelo primeiro envio concluído.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-56" role="img" aria-label="Gráfico de envios por mês">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={r.envios_por_mes.map((m) => ({ ...m, rotulo: formatMonth(`${m.mes}-01`) }))}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="rotulo" {...EIXO} />
                  <YAxis width={64} tickFormatter={(v: number) => formatarTamanho(v)} {...EIXO} />
                  <Tooltip
                    {...ESTILO_DO_TOOLTIP}
                    formatter={(v: number, _n, item) => [
                      `${formatarTamanho(v)} · ${formatarNumero((item.payload as { arquivos: number }).arquivos)} arquivos`,
                      "Enviado",
                    ]}
                  />
                  <Bar dataKey="bytes" name="Enviado" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} maxBarSize={32} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {nomes && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4" aria-hidden="true" /> Envios por usuário
            </CardTitle>
            <CardDescription>Quem enviou os arquivos, pelo nome do perfil. Até 50 pessoas.</CardDescription>
          </CardHeader>
          <CardContent>
            {nomes.envios_por_usuario.length === 0 ? (
              <Vazio texto="Nenhum arquivo enviado." />
            ) : (
              <dl className="space-y-2">
                {nomes.envios_por_usuario.map((u) => (
                  <Linha
                    key={u.user_id ?? "sem-autor"}
                    rotulo={nomeDoUsuario(u)}
                    valor={`${formatarTamanho(u.bytes)} · ${formatarNumero(u.arquivos)} ${u.arquivos === 1 ? "arquivo" : "arquivos"}`}
                  />
                ))}
              </dl>
            )}
          </CardContent>
        </Card>
      )}

      <section className="space-y-3" aria-labelledby="titulo-arquivos">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <h2 id="titulo-arquivos" className="text-lg font-semibold">
            Arquivos
          </h2>
          <Tabs value={ordem} onValueChange={(v) => setOrdem(v as OrdemDosArquivos)}>
            <TabsList>
              {ORDENS_DOS_ARQUIVOS.map((o) => (
                <TabsTrigger key={o} value={o}>
                  {ROTULO_DA_ORDEM[o]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        {isMobile ? (
          <FiltrosMobile
            chips={[
              { id: "video", rotulo: "Vídeo", ativo: tipo === "video", onToggle: () => setTipo((v) => (v === "video" ? TODOS : "video")) },
              { id: "foto", rotulo: "Foto", ativo: tipo === "foto", onToggle: () => setTipo((v) => (v === "foto" ? TODOS : "foto")) },
              { id: "erro", rotulo: "Com erro", ativo: status === "erro", onToggle: () => setStatus((v) => (v === "erro" ? TODOS : "erro")) },
            ]}
            ativosAvancados={avancadosAtivos}
            onLimparAvancados={limparFiltros}
            avancados={camposDoFiltro}
          />
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">{camposDoFiltro}</div>
            {(avancadosAtivos > 0 || tipo !== TODOS) && (
              <Button variant="ghost" size="sm" onClick={limparFiltros}>
                Limpar filtros
              </Button>
            )}
          </div>
        )}

        {arquivos.isError ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Não foi possível carregar os arquivos</AlertTitle>
            <AlertDescription>Confira os filtros ou tente de novo em instantes.</AlertDescription>
          </Alert>
        ) : arquivos.isLoading || !pagina_ ? (
          <LoadingSkeleton />
        ) : pagina_.itens.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-sm text-muted-foreground">Nenhum arquivo com esses filtros.</CardContent>
          </Card>
        ) : (
          <>
            <ListaResponsiva itens={pagina_.itens} colunas={colunas} chave={(a) => a.media_id} nomeDoItem="arquivo" />
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>
                {formatarNumero(pagina_.total)} {pagina_.total === 1 ? "arquivo" : "arquivos"} · página {formatarNumero(pagina)} de{" "}
                {formatarNumero(totalDePaginas)}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setPagina((p) => Math.max(1, p - 1))} disabled={pagina <= 1 || arquivos.isFetching}>
                  <ChevronLeft className="h-4 w-4" /> Anterior
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPagina((p) => Math.min(totalDePaginas, p + 1))}
                  disabled={pagina >= totalDePaginas || arquivos.isFetching}
                >
                  Próxima <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
};

function Campo({ id, rotulo, children }: { id: string; rotulo: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
    </div>
  );
}

function Vazio({ texto }: { texto: string }) {
  return <p className="text-sm text-muted-foreground">{texto}</p>;
}

function Linha({ rotulo, valor, alerta = false }: { rotulo: string; valor: string; alerta?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-sm text-muted-foreground">{rotulo}</dt>
      <dd className={alerta ? "text-sm font-medium text-destructive tabular-nums" : "text-sm font-medium tabular-nums"}>{valor}</dd>
    </div>
  );
}

function Fatia({ rotulo, valor, pct }: { rotulo: string; valor: string; pct: number }) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{rotulo}</span>
        <span className="tabular-nums text-muted-foreground">{valor}</span>
      </div>
      <Progress value={pct} aria-label={`${rotulo}: ${pct}% do total`} />
    </div>
  );
}

function BotaoDaArvore({
  rotulo,
  bytes,
  arquivos,
  pct,
  ativo,
  onClick,
  destaque = false,
}: {
  rotulo: string;
  bytes: number;
  arquivos: number;
  pct: number;
  ativo: boolean;
  onClick: () => void;
  destaque?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className={`w-full space-y-1 rounded-md p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 ${ativo ? "bg-muted" : ""}`}
    >
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className={destaque ? "font-medium" : undefined}>{rotulo}</span>
        <span className="tabular-nums text-muted-foreground">
          {formatarTamanho(bytes)} · {formatarNumero(arquivos)} {arquivos === 1 ? "arquivo" : "arquivos"} · {pct}%
        </span>
      </div>
      <Progress value={pct} aria-hidden="true" />
    </button>
  );
}

export default AdminArmazenamentoCliente;
