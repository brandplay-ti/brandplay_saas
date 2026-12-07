import { useMemo, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Building2, Download, Files, HardDrive, Search, TriangleAlert } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EvolucaoDoArmazenamento } from "@/components/admin/EvolucaoDoArmazenamento";
import { StatTile } from "@/components/admin/StatTile";
import { FiltrosMobile } from "@/components/common/FiltrosMobile";
import { ListaResponsiva, type ColunaDaLista } from "@/components/common/ListaResponsiva";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { NumberInput } from "@/components/NumberInput";
import { useArmazenamentoClientes } from "@/hooks/useArmazenamentoAdmin";
import { useAdminPlans, usePlatformRole } from "@/hooks/usePlatformAdmin";
import { useFiltroSalvo } from "@/hooks/useFiltroSalvo";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatarTamanho } from "@/lib/armazenamento";
import {
  DIAS_SEM_ENVIO,
  FAIXAS_DE_TAMANHO,
  filtrarClientes,
  indicadoresDaPlataforma,
  linhasDoCsv,
  ORDENS_DOS_CLIENTES,
  ordenarClientes,
  ROTULO_DA_FAIXA_DE_TAMANHO,
  ROTULO_DA_ORDEM_DOS_CLIENTES,
  type ClienteDoArmazenamento,
  type FaixaDeTamanho,
  type OrdemDosClientes,
} from "@/lib/armazenamentoAdmin";
import { formatDate, SUBSCRIPTION_STATUS_LABEL } from "@/lib/billing";
import { downloadCsv, toCsv } from "@/lib/crmAccount";
import { formatarNumero } from "@/lib/mascaras";
import { TIPOS_DE_CLIENTE, type TipoDeCliente } from "@/lib/permissoes";

// Área da plataforma: os filtros não dependem da organização ativa.
const ESCOPO = { escopo: "plataforma" } as const;
const TELA = "admin-armazenamento";
const STATUS_DE_ASSINATURA = Object.keys(SUBSCRIPTION_STATUS_LABEL);
const GB = 1_000_000_000;

const rotuloDoTipo = (t: TipoDeCliente) => TIPOS_DE_CLIENTE.find((x) => x.key === t)?.label ?? t;

/**
 * Armazenamento de todos os clientes no R2 (BP-54.04). Só métricas (D7): o
 * banco devolve tamanhos e contagens, nunca nome de projeto ou arquivo.
 */
const AdminArmazenamento = () => {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const clientes = useArmazenamentoClientes();
  const planos = useAdminPlans();
  const { isPlatformAdmin } = usePlatformRole();

  const [busca, setBusca] = useFiltroSalvo(TELA, "busca", "", ESCOPO);
  const [planId, setPlanId] = useFiltroSalvo(TELA, "planId", "todos", ESCOPO);
  const [status, setStatus] = useFiltroSalvo(TELA, "status", "todos", {
    ...ESCOPO,
    permitidos: ["todos", "sem_assinatura", ...STATUS_DE_ASSINATURA],
  });
  const [tipo, setTipo] = useFiltroSalvo<TipoDeCliente | "todos">(TELA, "tipo", "todos", {
    ...ESCOPO,
    permitidos: ["todos", ...TIPOS_DE_CLIENTE.map((t) => t.key)],
  });
  const [faixa, setFaixa] = useFiltroSalvo<FaixaDeTamanho>(TELA, "faixa", "todas", {
    ...ESCOPO,
    permitidos: FAIXAS_DE_TAMANHO,
  });
  const [comErro, setComErro] = useFiltroSalvo(TELA, "comErro", false, ESCOPO);
  const [semEnvio, setSemEnvio] = useFiltroSalvo(TELA, "semEnvio", false, ESCOPO);
  const [ordem, setOrdem] = useFiltroSalvo<OrdemDosClientes>(TELA, "ordem", "total", {
    ...ESCOPO,
    permitidos: ORDENS_DOS_CLIENTES,
  });
  const [limiteGb, setLimiteGb] = useFiltroSalvo(TELA, "limiteGb", 100, ESCOPO);

  const todos = useMemo(() => clientes.data ?? [], [clientes.data]);
  const visiveis = useMemo(
    () =>
      ordenarClientes(
        filtrarClientes(todos, { busca, planId, status, tipo, faixa, comErro, semEnvio }),
        ordem,
      ),
    [todos, busca, planId, status, tipo, faixa, comErro, semEnvio, ordem],
  );
  const indicadores = useMemo(() => indicadoresDaPlataforma(todos, limiteGb * GB), [todos, limiteGb]);
  const maiores = useMemo(
    () =>
      ordenarClientes(todos, "total")
        .filter((c) => c.total_bytes > 0)
        .slice(0, 10)
        .map((c) => ({ nome: c.name, bytes: c.total_bytes })),
    [todos],
  );

  const avancadosAtivos = [planId !== "todos", status !== "todos", tipo !== "todos", faixa !== "todas"].filter(Boolean).length;
  const limparAvancados = () => {
    setPlanId("todos");
    setStatus("todos");
    setTipo("todos");
    setFaixa("todas");
  };

  const exportar = () => {
    const csv = toCsv(linhasDoCsv(visiveis, rotuloDoTipo));
    if (!csv) return;
    downloadCsv(`armazenamento-clientes-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  const camposAvancados = (
    <>
      <Campo id="filtro-plano" rotulo="Plano">
        <Select value={planId} onValueChange={setPlanId}>
          <SelectTrigger id="filtro-plano">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos</SelectItem>
            {(planos.data ?? []).map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="filtro-cobranca" rotulo="Cobrança">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger id="filtro-cobranca">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas</SelectItem>
            <SelectItem value="sem_assinatura">Sem assinatura</SelectItem>
            {STATUS_DE_ASSINATURA.map((s) => (
              <SelectItem key={s} value={s}>
                {SUBSCRIPTION_STATUS_LABEL[s as keyof typeof SUBSCRIPTION_STATUS_LABEL]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="filtro-tipo" rotulo="Tipo">
        <Select value={tipo} onValueChange={(v) => setTipo(v as TipoDeCliente | "todos")}>
          <SelectTrigger id="filtro-tipo">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos</SelectItem>
            {TIPOS_DE_CLIENTE.map((t) => (
              <SelectItem key={t.key} value={t.key}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo id="filtro-faixa" rotulo="Tamanho">
        <Select value={faixa} onValueChange={(v) => setFaixa(v as FaixaDeTamanho)}>
          <SelectTrigger id="filtro-faixa">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FAIXAS_DE_TAMANHO.map((f) => (
              <SelectItem key={f} value={f}>
                {ROTULO_DA_FAIXA_DE_TAMANHO[f]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
    </>
  );

  const seletorDeOrdem = (
    <Campo id="ordem-clientes" rotulo="Ordenar por">
      <Select value={ordem} onValueChange={(v) => setOrdem(v as OrdemDosClientes)}>
        <SelectTrigger id="ordem-clientes">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ORDENS_DOS_CLIENTES.map((o) => (
            <SelectItem key={o} value={o}>
              {ROTULO_DA_ORDEM_DOS_CLIENTES[o]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Campo>
  );

  const colunas: ColunaDaLista<ClienteDoArmazenamento>[] = [
    {
      id: "cliente",
      cabecalho: "Cliente",
      papel: "titulo",
      celula: (c) => (
        <div className="min-w-0">
          <p className="font-medium">{c.name}</p>
          <p className="text-xs text-muted-foreground">{rotuloDoTipo(c.client_type)}</p>
        </div>
      ),
    },
    { id: "plano", cabecalho: "Plano", rotulo: "Plano", celula: (c) => c.plan_name ?? "—", cabecalhoClassName: "hidden lg:table-cell", className: "hidden lg:table-cell" },
    {
      id: "total",
      cabecalho: "Total",
      papel: "status",
      celula: (c) => <span className="font-medium tabular-nums">{formatarTamanho(c.total_bytes)}</span>,
      cabecalhoClassName: "text-right",
      className: "text-right",
    },
    { id: "video", cabecalho: "Vídeo", rotulo: "Vídeo", celula: (c) => formatarTamanho(c.video_bytes), cabecalhoClassName: "hidden md:table-cell text-right", className: "hidden md:table-cell text-right tabular-nums" },
    { id: "foto", cabecalho: "Foto", rotulo: "Foto", celula: (c) => formatarTamanho(c.foto_bytes), cabecalhoClassName: "hidden md:table-cell text-right", className: "hidden md:table-cell text-right tabular-nums" },
    { id: "arquivos", cabecalho: "Arquivos", rotulo: "Arquivos", celula: (c) => formatarNumero(c.arquivos), cabecalhoClassName: "text-right", className: "text-right tabular-nums" },
    { id: "projetos", cabecalho: "Projetos c/ arquivos", papel: "oculta", celula: (c) => formatarNumero(c.projetos_com_arquivos), cabecalhoClassName: "hidden xl:table-cell text-right", className: "hidden xl:table-cell text-right tabular-nums" },
    { id: "ultimo", cabecalho: "Último envio", rotulo: "Último envio", celula: (c) => formatDate(c.ultimo_envio_em), cabecalhoClassName: "hidden lg:table-cell", className: "hidden lg:table-cell" },
    {
      id: "erros",
      cabecalho: "Erros",
      rotulo: "Erros",
      celula: (c) => {
        const n = c.arquivos_com_erro + c.envios_parados;
        return n > 0 ? <span className="font-medium text-destructive tabular-nums">{formatarNumero(n)}</span> : "—";
      },
      celulaNoCartao: (c) => {
        const n = c.arquivos_com_erro + c.envios_parados;
        return n > 0 ? <span className="text-destructive">{formatarNumero(n)}</span> : null;
      },
      cabecalhoClassName: "text-right",
      className: "text-right",
    },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title="Armazenamento"
        description="Arquivos dos clientes no R2: tamanhos e contagens. Projetos, edições e arquivos não aparecem pelo nome."
        actions={
          <Button variant="outline" onClick={exportar} disabled={visiveis.length === 0}>
            <Download className="h-4 w-4" /> Exportar CSV
          </Button>
        }
      />

      {clientes.isLoading ? (
        <LoadingSkeleton />
      ) : clientes.isError ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Não foi possível carregar o armazenamento</AlertTitle>
          <AlertDescription>Tente recarregar a página em instantes.</AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Total na plataforma" value={formatarTamanho(indicadores.totalBytes)} icon={HardDrive} />
            <StatTile
              label="Arquivos"
              value={formatarNumero(indicadores.arquivos)}
              hint={`${formatarNumero(indicadores.clientesComArquivos)} ${indicadores.clientesComArquivos === 1 ? "cliente" : "clientes"} com arquivos`}
              icon={Files}
            />
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">Acima do limite</p>
                  <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </div>
                <p className="mt-2 text-2xl font-semibold tabular-nums">{formatarNumero(indicadores.acimaDoLimite)}</p>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Label htmlFor="limite-gb" className="text-xs font-normal">
                    clientes acima de
                  </Label>
                  <NumberInput
                    id="limite-gb"
                    value={limiteGb}
                    onValueChange={(v) => setLimiteGb(v === "" ? 0 : Number(v))}
                    className="h-7 w-20 text-xs max-md:min-h-9"
                  />
                  <span>GB</span>
                </div>
              </CardContent>
            </Card>
            <StatTile label="Clientes com erro de envio" value={formatarNumero(indicadores.comErro)} hint="Erro ou envio parado há mais de 24 h" icon={TriangleAlert} />
          </div>

          <EvolucaoDoArmazenamento orgId={null} editarPreco={isPlatformAdmin} />

          {maiores.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">10 maiores clientes</CardTitle>
                <CardDescription>Total armazenado no R2.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-72" role="img" aria-label="Gráfico dos 10 clientes com mais armazenamento">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={maiores} layout="vertical" margin={{ left: 8, right: 16 }}>
                      <CartesianGrid horizontal={false} stroke="hsl(var(--border))" />
                      <XAxis
                        type="number"
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                        tickFormatter={(v: number) => formatarTamanho(v)}
                      />
                      <YAxis
                        type="category"
                        dataKey="nome"
                        width={isMobile ? 90 : 160}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                      />
                      <Tooltip
                        cursor={{ fill: "hsl(var(--muted))", opacity: 0.5 }}
                        contentStyle={{
                          background: "hsl(var(--popover))",
                          border: "1px solid hsl(var(--border))",
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                        formatter={(v: number) => [formatarTamanho(v), "Total"]}
                      />
                      <Bar dataKey="bytes" name="Total" fill="hsl(var(--primary))" radius={[0, 4, 4, 0]} maxBarSize={24} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          )}

          {isMobile ? (
            <div className="space-y-3">
              <BuscaDeCliente valor={busca} onChange={setBusca} />
              <FiltrosMobile
                chips={[
                  { id: "com-erro", rotulo: "Com erro", ativo: comErro, onToggle: () => setComErro((v) => !v) },
                  { id: "sem-envio", rotulo: `Sem envio há ${DIAS_SEM_ENVIO} dias`, ativo: semEnvio, onToggle: () => setSemEnvio((v) => !v) },
                ]}
                ativosAvancados={avancadosAtivos}
                onLimparAvancados={limparAvancados}
                avancados={
                  <>
                    {camposAvancados}
                    {seletorDeOrdem}
                  </>
                }
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[16rem] flex-1">
                  <BuscaDeCliente valor={busca} onChange={setBusca} />
                </div>
                <div className="grid flex-[2] grid-cols-2 gap-3 lg:grid-cols-5">
                  {camposAvancados}
                  {seletorDeOrdem}
                </div>
              </div>
              <div className="flex flex-wrap gap-6">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={comErro} onCheckedChange={(v) => setComErro(v === true)} />
                  Só com erro de envio
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={semEnvio} onCheckedChange={(v) => setSemEnvio(v === true)} />
                  Sem envio há {DIAS_SEM_ENVIO} dias
                </label>
              </div>
            </div>
          )}

          {visiveis.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
                <HardDrive className="h-8 w-8" aria-hidden="true" />
                {todos.length ? "Nenhum cliente com esses filtros." : "Nenhuma organização cadastrada."}
              </CardContent>
            </Card>
          ) : (
            <ListaResponsiva
              itens={visiveis}
              colunas={colunas}
              chave={(c) => c.organization_id}
              onAbrir={(c) => navigate(`/admin/armazenamento/${c.organization_id}`)}
              nomeDoItem="cliente"
            />
          )}
          <p className="text-xs text-muted-foreground">
            {formatarNumero(visiveis.length)} de {formatarNumero(todos.length)} clientes.
          </p>
        </>
      )}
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

function BuscaDeCliente({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="busca-armazenamento">Buscar</Label>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          id="busca-armazenamento"
          placeholder="Nome do cliente"
          className="pl-9"
          value={valor}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  );
}

export default AdminArmazenamento;
