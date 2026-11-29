// Regras puras do catálogo de ativos (tela Ativos e diálogo da cota, BP-50).

/** Categorias que todo catálogo oferece, além das criadas pela organização. */
export const CATEGORIAS_PADRAO_DE_ATIVO = ["Placa", "Naming", "Camisa", "Mídia digital", "Hospitality", "Ações", "Outro"];

/** Onde a tela Ativos guarda as categorias criadas à mão (por navegador). */
export const CHAVE_DAS_CATEGORIAS_DE_ATIVO = "brandplay:asset-categories";

/** Categorias criadas à mão neste navegador; lixo ou ausência viram lista vazia. */
export function lerCategoriasPersonalizadas(): string[] {
  try {
    const raw = localStorage.getItem(CHAVE_DAS_CATEGORIAS_DE_ATIVO);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Categorias para escolher: as padrão, as criadas à mão e as já usadas em
 * ativos, sem repetir, em ordem alfabética e com "Outro" por último.
 */
export function categoriasDeAtivo(personalizadas: string[], usadas: (string | null | undefined)[]): string[] {
  const todas = new Set<string>([...CATEGORIAS_PADRAO_DE_ATIVO, ...personalizadas]);
  usadas.forEach((c) => c && todas.add(c));
  const lista = Array.from(todas)
    .filter((c) => c !== "Outro")
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
  if (todas.has("Outro")) lista.push("Outro");
  return lista;
}

export type AtivoDoCatalogo = {
  id: string;
  name: string;
  category: string;
  unit_value: number;
  quantity: number;
};

const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * Ativos do catálogo que ainda não estão no projeto, filtrados pela busca
 * (nome ou categoria, sem diferenciar acento nem maiúscula) e em ordem de nome.
 */
export function ativosParaAlocar(
  catalogo: AtivoDoCatalogo[],
  alocados: ReadonlySet<string>,
  busca: string,
): AtivoDoCatalogo[] {
  const termo = semAcento(busca.trim());
  return catalogo
    .filter((a) => !alocados.has(a.id))
    .filter((a) => !termo || semAcento(a.name).includes(termo) || semAcento(a.category ?? "").includes(termo))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export type DadosDoNovoAtivo = {
  nome: string;
  categoria: string;
  /** Decimal com ponto, como entrega o CurrencyInput ("1234.56" ou ""). */
  valorUnitario: string;
  /** Só dígitos, como entrega o NumberInput. */
  quantidade: string;
};

/** Primeiro problema do cadastro rápido, ou `null` se dá para gravar. */
export function problemaDoNovoAtivo(dados: DadosDoNovoAtivo): string | null {
  if (!dados.nome.trim()) return "Informe o nome do ativo.";
  if (!dados.categoria.trim()) return "Escolha a categoria.";
  const quantidade = Number(dados.quantidade);
  if (!Number.isInteger(quantidade) || quantidade < 1) return "A quantidade precisa ser de pelo menos 1.";
  const valor = dados.valorUnitario === "" ? 0 : Number(dados.valorUnitario);
  if (!Number.isFinite(valor) || valor < 0) return "O valor unitário não pode ser negativo.";
  return null;
}
