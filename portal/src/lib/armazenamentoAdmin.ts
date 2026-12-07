// Armazenamento na área do administrador (BP-54.03–05). Os dados vêm das
// funções `admin_armazenamento_*` (0055), que devolvem só métricas e ids:
// projeto e edição aparecem por número, nunca pelo nome (D7). Tamanho na tela
// sempre por `formatarTamanho` (D1); somas e ordenação, sobre os bytes.

import { formatarTamanho } from "@/lib/armazenamento";
import type { TipoDeCliente } from "@/lib/permissoes";
import { formatMonth } from "@/lib/platformAdmin";

// ─── Tipos ─────────────────────────────────────────────────────────────

export type ClienteDoArmazenamento = {
  organization_id: string;
  name: string;
  client_type: TipoDeCliente;
  plan_id: string | null;
  plan_name: string | null;
  subscription_status: string | null;
  total_bytes: number;
  video_bytes: number;
  foto_bytes: number;
  arquivos: number;
  objetos: number;
  projetos_com_arquivos: number;
  ultimo_envio_em: string | null;
  arquivos_com_erro: number;
  envios_parados: number;
};

export type TipoDeMidia = "video" | "foto" | "arquivo";

export const STATUS_DE_MIDIA = ["aguardando_envio", "enviando", "enviado", "processando", "pronto", "erro"] as const;
export type StatusDeMidia = (typeof STATUS_DE_MIDIA)[number];

export type ProjetoDoResumo = {
  property_id: string;
  raiz_id: string | null;
  projeto_numero: number | null;
  edicao_numero: number | null;
  bytes: number;
  arquivos: number;
};

export type ResumoDoArmazenamento = {
  organizacao: { id: string; nome: string; tipo_cliente: TipoDeCliente };
  total_bytes: number;
  arquivos: number;
  objetos: number;
  tamanho_medio_bytes: number | null;
  tamanho_mediano_bytes: number | null;
  maior_arquivo: {
    media_id: string;
    property_id: string;
    projeto_numero: number | null;
    edicao_numero: number | null;
    tipo: TipoDeMidia;
    bytes: number;
  } | null;
  por_tipo: { tipo: TipoDeMidia; bytes: number; arquivos: number }[];
  por_formato: { formato: string | null; bytes: number; arquivos: number }[];
  por_variante: { variante: string; bytes: number; objetos: number }[];
  por_projeto: ProjetoDoResumo[];
  pendencias: { arquivos_com_erro: number; objetos_com_erro: number; envios_parados: number; aguardando_envio: number };
  arquivados: { arquivos: number; bytes: number };
  divergencia: { arquivos: number; declarado_bytes: number; real_bytes: number };
  histograma: { faixa: FaixaDoHistograma; arquivos: number; bytes: number }[];
  envios_por_mes: { mes: string; arquivos: number; bytes: number }[];
};

export type FaixaDoHistograma = "ate_10mb" | "10mb_100mb" | "100mb_1gb" | "1gb_10gb" | "acima_10gb";

export const ROTULO_DA_FAIXA: Record<FaixaDoHistograma, string> = {
  ate_10mb: "< 10 MB",
  "10mb_100mb": "10–100 MB",
  "100mb_1gb": "100 MB–1 GB",
  "1gb_10gb": "1–10 GB",
  acima_10gb: "> 10 GB",
};

export type ArquivoDoArmazenamento = {
  media_id: string;
  property_id: string;
  raiz_id: string | null;
  projeto_numero: number | null;
  edicao_numero: number | null;
  pasta_id: string | null;
  tipo: TipoDeMidia;
  formato: string | null;
  status: StatusDeMidia;
  bytes: number;
  versoes: number;
  variantes: string[];
  declarado_bytes: number | null;
  arquivado: boolean;
  no_relatorio: boolean;
  criado_em: string;
  enviado_em: string | null;
};

export type PaginaDeArquivos = {
  total: number;
  pagina: number;
  por_pagina: number;
  ordem: OrdemDosArquivos;
  itens: ArquivoDoArmazenamento[];
};

export const ORDENS_DOS_ARQUIVOS = ["mais_pesados", "mais_leves", "recentes"] as const;
export type OrdemDosArquivos = (typeof ORDENS_DOS_ARQUIVOS)[number];

export const ROTULO_DA_ORDEM: Record<OrdemDosArquivos, string> = {
  mais_pesados: "Mais pesados",
  mais_leves: "Mais leves",
  recentes: "Recentes",
};

/** Filtros da lista de arquivos, com os nomes que a `admin_armazenamento_arquivos` aceita. */
export type FiltrosDosArquivos = {
  projeto_id?: string;
  edicao_id?: string;
  pasta_id?: string;
  tipo?: TipoDeMidia;
  formato?: string;
  status?: StatusDeMidia;
  variante?: string;
  enviado_de?: string;
  enviado_ate?: string;
  min_bytes?: number;
  max_bytes?: number;
  arquivados?: boolean;
  no_relatorio?: boolean;
};

// ─── Rótulos ───────────────────────────────────────────────────────────

export const ROTULO_DO_TIPO: Record<TipoDeMidia, string> = { video: "Vídeo", foto: "Foto", arquivo: "Documento" };

export const ROTULO_DO_STATUS: Record<StatusDeMidia, string> = {
  aguardando_envio: "Aguardando envio",
  enviando: "Enviando",
  enviado: "Enviado",
  processando: "Processando",
  pronto: "Pronto",
  erro: "Erro",
};

/** "video/mp4" → "MP4"; sem formato, "—". */
export function rotuloDoFormato(mime: string | null | undefined): string {
  if (!mime) return "—";
  const sub = mime.split("/")[1] ?? mime;
  return sub.replace(/^x-/, "").toUpperCase();
}

/**
 * Projeto e edição por número (D7): "Projeto 3", "Projeto 3 › Edição 3.2".
 * Projeto fora da árvore (sem número) vira "Projeto sem número".
 */
export function rotuloDoProjeto(projeto: number | null | undefined, edicao?: number | null): string {
  if (!projeto) return "Projeto sem número";
  return edicao ? `Projeto ${projeto} › Edição ${projeto}.${edicao}` : `Projeto ${projeto}`;
}

/** Identificador curto da mídia (os 8 primeiros caracteres do id): sem sessão de suporte, o nome não vem (D-B). */
export function idCurto(id: string): string {
  return id.slice(0, 8);
}

// ─── Nomes com sessão de suporte (BP-54.17, 0063, D-B) ─────────────────

export type PastaComNome = { id: string; property_id: string; nome: string; arquivada: boolean };

export type EnvioPorUsuario = {
  user_id: string | null;
  nome: string | null;
  arquivos: number;
  bytes: number;
  ultimo_envio_em: string | null;
};

/** O que a `admin_armazenamento_nomes` devolve: só com sessão de suporte vigente no cliente. */
export type NomesDoArmazenamento = {
  /** id do projeto ou da edição (`sports_properties`) → nome. */
  projetos: Record<string, string>;
  pastas: PastaComNome[];
  /** id da mídia → nome do arquivo, só dos ids pedidos (a página da lista). */
  arquivos: Record<string, string>;
  envios_por_usuario: EnvioPorUsuario[];
};

/**
 * Projeto e edição pelo nome quando a sessão de suporte os trouxe, pelo
 * número quando não ("Copa Sul › 2025" ou "Projeto 3 › Edição 3.2").
 */
export function rotuloDoProjetoComNome(
  projeto: number | null | undefined,
  edicao: number | null | undefined,
  ids: { raiz_id: string | null; property_id?: string | null },
  nomes?: NomesDoArmazenamento | null,
): string {
  const porNumero = rotuloDoProjeto(projeto, edicao);
  if (!nomes) return porNumero;
  const raiz = ids.raiz_id ? nomes.projetos[ids.raiz_id] : ids.property_id ? nomes.projetos[ids.property_id] : undefined;
  if (!raiz) return porNumero;
  const daEdicao = edicao && ids.property_id ? nomes.projetos[ids.property_id] : undefined;
  if (edicao && !daEdicao) return `${raiz} › Edição ${projeto}.${edicao}`;
  return daEdicao ? `${raiz} › ${daEdicao}` : raiz;
}

/** Rótulo de uma edição na árvore e no filtro: nome, número ou "Direto no projeto". */
export function rotuloDaEdicao(
  projeto: number | null | undefined,
  edicao: number | null | undefined,
  propertyId: string,
  nomes?: NomesDoArmazenamento | null,
): string {
  if (!edicao) return "Direto no projeto";
  return nomes?.projetos[propertyId] ?? `Edição ${projeto}.${edicao}`;
}

/** Pastas de uma edição (ou de todas, sem edição), ativas primeiro e por nome. */
export function pastasDaEdicao(nomes: NomesDoArmazenamento | null | undefined, propertyId: string | null): PastaComNome[] {
  if (!nomes) return [];
  return nomes.pastas
    .filter((p) => !propertyId || p.property_id === propertyId)
    .sort((a, b) => Number(a.arquivada) - Number(b.arquivada) || a.nome.localeCompare(b.nome, "pt-BR"));
}

/** Quem enviou: nome do perfil, nunca o e-mail. */
export function nomeDoUsuario(u: Pick<EnvioPorUsuario, "user_id" | "nome">): string {
  if (!u.user_id) return "Sem autor registrado";
  return u.nome?.trim() || "Sem nome no perfil";
}

// ─── Lista de clientes (/admin/armazenamento) ──────────────────────────

export const ORDENS_DOS_CLIENTES = ["total", "arquivos", "recente", "nome"] as const;
export type OrdemDosClientes = (typeof ORDENS_DOS_CLIENTES)[number];

export const ROTULO_DA_ORDEM_DOS_CLIENTES: Record<OrdemDosClientes, string> = {
  total: "Maior total",
  arquivos: "Mais arquivos",
  recente: "Envio mais recente",
  nome: "Nome",
};

export const FAIXAS_DE_TAMANHO = ["todas", "ate_1gb", "1gb_10gb", "10gb_100gb", "acima_100gb"] as const;
export type FaixaDeTamanho = (typeof FAIXAS_DE_TAMANHO)[number];

export const ROTULO_DA_FAIXA_DE_TAMANHO: Record<FaixaDeTamanho, string> = {
  todas: "Qualquer tamanho",
  ate_1gb: "Até 1 GB",
  "1gb_10gb": "1–10 GB",
  "10gb_100gb": "10–100 GB",
  acima_100gb: "Acima de 100 GB",
};

const GB = 1_000_000_000;

const LIMITES_DA_FAIXA: Record<FaixaDeTamanho, [number, number]> = {
  todas: [0, Infinity],
  ate_1gb: [0, GB],
  "1gb_10gb": [GB, 10 * GB],
  "10gb_100gb": [10 * GB, 100 * GB],
  acima_100gb: [100 * GB, Infinity],
};

export const DIAS_SEM_ENVIO = 90;

export type FiltrosDosClientes = {
  busca: string;
  planId: string; // "todos" ou id
  status: string; // "todos", "sem_assinatura" ou status da assinatura
  tipo: TipoDeCliente | "todos";
  faixa: FaixaDeTamanho;
  comErro: boolean;
  semEnvio: boolean;
};

/** Filtra a lista de clientes na tela (a lista inteira já veio do banco). */
export function filtrarClientes(
  clientes: ClienteDoArmazenamento[],
  f: FiltrosDosClientes,
  agora: Date = new Date(),
): ClienteDoArmazenamento[] {
  const busca = f.busca.trim().toLocaleLowerCase("pt-BR");
  const [min, max] = LIMITES_DA_FAIXA[f.faixa] ?? LIMITES_DA_FAIXA.todas;
  const corte = agora.getTime() - DIAS_SEM_ENVIO * 24 * 60 * 60 * 1000;
  return clientes.filter((c) => {
    if (busca && !c.name.toLocaleLowerCase("pt-BR").includes(busca)) return false;
    if (f.planId !== "todos" && c.plan_id !== f.planId) return false;
    if (f.status === "sem_assinatura" ? c.subscription_status !== null : f.status !== "todos" && c.subscription_status !== f.status) {
      return false;
    }
    if (f.tipo !== "todos" && c.client_type !== f.tipo) return false;
    if (c.total_bytes < min || c.total_bytes >= max) return false;
    if (f.comErro && c.arquivos_com_erro + c.envios_parados === 0) return false;
    if (f.semEnvio && c.ultimo_envio_em && new Date(c.ultimo_envio_em).getTime() >= corte) return false;
    return true;
  });
}

export function ordenarClientes(clientes: ClienteDoArmazenamento[], ordem: OrdemDosClientes): ClienteDoArmazenamento[] {
  const porNome = (a: ClienteDoArmazenamento, b: ClienteDoArmazenamento) => a.name.localeCompare(b.name, "pt-BR");
  const quando = (c: ClienteDoArmazenamento) => (c.ultimo_envio_em ? new Date(c.ultimo_envio_em).getTime() : -Infinity);
  const comparar: Record<OrdemDosClientes, (a: ClienteDoArmazenamento, b: ClienteDoArmazenamento) => number> = {
    total: (a, b) => b.total_bytes - a.total_bytes || porNome(a, b),
    arquivos: (a, b) => b.arquivos - a.arquivos || b.total_bytes - a.total_bytes || porNome(a, b),
    recente: (a, b) => quando(b) - quando(a) || porNome(a, b),
    nome: porNome,
  };
  return [...clientes].sort(comparar[ordem] ?? comparar.total);
}

export type IndicadoresDaPlataforma = {
  totalBytes: number;
  arquivos: number;
  clientesComArquivos: number;
  acimaDoLimite: number;
  comErro: number;
};

/** Indicadores do topo. `limiteBytes` 0 ou menor desliga a contagem "acima do limite". */
export function indicadoresDaPlataforma(clientes: ClienteDoArmazenamento[], limiteBytes: number): IndicadoresDaPlataforma {
  let totalBytes = 0;
  let arquivos = 0;
  let clientesComArquivos = 0;
  let acimaDoLimite = 0;
  let comErro = 0;
  for (const c of clientes) {
    totalBytes += c.total_bytes;
    arquivos += c.arquivos;
    if (c.arquivos > 0) clientesComArquivos += 1;
    if (limiteBytes > 0 && c.total_bytes > limiteBytes) acimaDoLimite += 1;
    if (c.arquivos_com_erro + c.envios_parados > 0) comErro += 1;
  }
  return { totalBytes, arquivos, clientesComArquivos, acimaDoLimite, comErro };
}

/** Linhas do CSV: tamanho em bytes e na formatação da D1. */
export function linhasDoCsv(clientes: ClienteDoArmazenamento[], rotuloDoTipo: (t: TipoDeCliente) => string) {
  return clientes.map((c) => ({
    Cliente: c.name,
    Tipo: rotuloDoTipo(c.client_type),
    Plano: c.plan_name ?? "",
    "Total (bytes)": c.total_bytes,
    Total: formatarTamanho(c.total_bytes),
    "Vídeo (bytes)": c.video_bytes,
    Vídeo: formatarTamanho(c.video_bytes),
    "Foto (bytes)": c.foto_bytes,
    Foto: formatarTamanho(c.foto_bytes),
    Arquivos: c.arquivos,
    "Projetos com arquivos": c.projetos_com_arquivos,
    "Último envio": c.ultimo_envio_em ? new Date(c.ultimo_envio_em).toLocaleDateString("pt-BR") : "",
    "Arquivos com erro": c.arquivos_com_erro,
    "Envios parados": c.envios_parados,
  }));
}

// ─── Detalhe do cliente (/admin/armazenamento/:orgId) ──────────────────

export type EdicaoDaArvore = { property_id: string; edicao_numero: number | null; bytes: number; arquivos: number };
export type ProjetoDaArvore = {
  chave: string;
  raiz_id: string | null;
  projeto_numero: number | null;
  bytes: number;
  arquivos: number;
  /** Edições com arquivo; a linha com `edicao_numero` nulo é o material guardado direto no projeto. */
  edicoes: EdicaoDaArvore[];
};

/** Monta a árvore projeto → edição a partir de `por_projeto`, na ordem dos números. */
export function arvoreDeProjetos(linhas: ProjetoDoResumo[]): ProjetoDaArvore[] {
  const grupos = new Map<string, ProjetoDaArvore>();
  for (const l of linhas) {
    const chave = l.raiz_id ?? `sem-numero:${l.property_id}`;
    const g = grupos.get(chave) ?? {
      chave,
      raiz_id: l.raiz_id,
      projeto_numero: l.projeto_numero,
      bytes: 0,
      arquivos: 0,
      edicoes: [],
    };
    g.bytes += l.bytes;
    g.arquivos += l.arquivos;
    g.edicoes.push({ property_id: l.property_id, edicao_numero: l.edicao_numero, bytes: l.bytes, arquivos: l.arquivos });
    grupos.set(chave, g);
  }
  const porNumero = (a: number | null, b: number | null) => (a ?? Infinity) - (b ?? Infinity);
  const lista = [...grupos.values()].sort((a, b) => porNumero(a.projeto_numero, b.projeto_numero));
  for (const g of lista) g.edicoes.sort((a, b) => (a.edicao_numero ?? 0) - (b.edicao_numero ?? 0));
  return lista;
}

export const FAIXAS_DE_ARQUIVO = ["todas", "ate_10mb", "10mb_100mb", "100mb_1gb", "1gb_10gb", "acima_10gb"] as const;
export type FaixaDeArquivo = (typeof FAIXAS_DE_ARQUIVO)[number];

const MB = 1_000_000;

/** Faixa de tamanho do filtro em `min_bytes`/`max_bytes` (o máximo do banco é inclusivo). */
export function limitesDaFaixaDeArquivo(faixa: FaixaDeArquivo): Pick<FiltrosDosArquivos, "min_bytes" | "max_bytes"> {
  switch (faixa) {
    case "ate_10mb":
      return { max_bytes: 10 * MB - 1 };
    case "10mb_100mb":
      return { min_bytes: 10 * MB, max_bytes: 100 * MB - 1 };
    case "100mb_1gb":
      return { min_bytes: 100 * MB, max_bytes: GB - 1 };
    case "1gb_10gb":
      return { min_bytes: GB, max_bytes: 10 * GB - 1 };
    case "acima_10gb":
      return { min_bytes: 10 * GB };
    default:
      return {};
  }
}

/** Filtros da lista de arquivos sem os vazios, prontos para a RPC. */
export function filtrosParaRpc(f: FiltrosDosArquivos): Record<string, string | number | boolean> {
  const saida: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null || v === "") continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    saida[k] = v;
  }
  return saida;
}

// ─── Evolução, crescimento e custo (BP-54.08, 0058) ─────────────────────────

/** Um mês da série: o último dia registrado nele. `bytes` nulo = mês sem registro. */
export interface MesDaEvolucao {
  mes: string;
  dia: string | null;
  bytes: number | null;
  video_bytes: number | null;
  foto_bytes: number | null;
  documento_bytes: number | null;
}

/** Retorno de `admin_armazenamento_evolucao` (formato em SCHEMA_NOTES.md, 0058). */
export interface EvolucaoDoArmazenamento {
  meses: number;
  serie: MesDaEvolucao[];
  atual: { dia: string; bytes: number } | null;
  base_do_mes: { dia: string; bytes: number } | null;
  crescimento_mes_bytes: number | null;
  /** Só o superadmin vê custo e preço; para o suporte vêm nulos. */
  custo_visivel: boolean;
  preco_gb_mes_centavos: number | null;
  custo_centavos: number | null;
}

/**
 * Crescimento para a tela, com sinal: `+1,5 GB`, `−200 MB`, `Sem variação`.
 * Nulo (sem histórico) vira `—`. O tamanho segue a D1 (`formatarTamanho`).
 */
export function formatarCrescimento(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes === 0) return "Sem variação";
  return `${bytes > 0 ? "+" : "−"}${formatarTamanho(Math.abs(bytes))}`;
}

/** Há ao menos um mês com registro na série. */
export function temHistorico(e: EvolucaoDoArmazenamento | null | undefined): boolean {
  return !!e && e.serie.some((m) => m.bytes !== null);
}

/** Pontos do gráfico de 12 meses: rótulo curto do mês e bytes (nulo fica nulo, o gráfico mostra o buraco). */
export function pontosDaEvolucao(e: EvolucaoDoArmazenamento) {
  return e.serie.map((m) => ({ mes: formatMonth(m.mes), bytes: m.bytes }));
}

/** Valor do `CurrencyInput` (`"0.08"`) em centavos (8). Vazio = sem preço. */
export function centavosDoPreco(valor: string): number | null {
  if (valor.trim() === "") return null;
  const n = Number(valor);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

// ─── Alertas da Visão geral (0066, BP-54.20) ─────────────────────────

/** A partir de quanto do teto do plano o cliente aparece como "perto do limite". */
export const PERCENTUAL_DE_ALERTA = 80;

export type AlertaDeArmazenamento = {
  organization_id: string;
  name: string;
  plan_name: string | null;
  uso_bytes: number;
  /** Teto do plano com acesso; nulo quando não há plano ou teto. */
  limite_bytes: number | null;
  percentual: number | null;
  arquivos_com_erro: number;
  envios_parados: number;
};

/** Separa os alertas em "perto do limite" e "envios com problema". Um cliente pode estar nos dois. */
export function separarAlertas(alertas: AlertaDeArmazenamento[], percentual = PERCENTUAL_DE_ALERTA) {
  return {
    pertoDoLimite: alertas.filter((a) => a.percentual !== null && a.percentual >= percentual),
    comProblema: alertas.filter((a) => a.arquivos_com_erro + a.envios_parados > 0),
  };
}

/** `85,0 GB de 100,0 GB (85%)`. */
export function rotuloDoUso(a: AlertaDeArmazenamento): string {
  if (a.limite_bytes === null || a.percentual === null) return formatarTamanho(a.uso_bytes);
  const pct = a.percentual.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  return `${formatarTamanho(a.uso_bytes)} de ${formatarTamanho(a.limite_bytes)} (${pct}%)`;
}

/** `2 com erro · 1 parado`. */
export function rotuloDosProblemas(a: AlertaDeArmazenamento): string {
  const partes: string[] = [];
  if (a.arquivos_com_erro > 0) partes.push(`${a.arquivos_com_erro} com erro`);
  if (a.envios_parados > 0) partes.push(`${a.envios_parados} ${a.envios_parados === 1 ? "parado" : "parados"}`);
  return partes.join(" · ");
}
