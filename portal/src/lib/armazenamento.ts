// Uso de armazenamento da mídia da edição (BP-7.17, D3, RF12). Os números vêm
// da view `edition_storage_usage` (0049): soma do tamanho real dos objetos já
// enviados ao R2, gravado pelo servidor. Nunca do tamanho que o navegador
// informou (RNF2).

const MB = 1_000_000;
const GB = 1_000_000_000;

/**
 * Tamanho para a tela, a regra D1 de `docs/business/armazenamento.md`: base
 * decimal (como o R2 cobra), nunca bytes. A partir de 1 GB, GB com 1 casa
 * (`1,0 GB`); abaixo, MB inteiro (`100 MB`); maior que zero e abaixo de 1 MB,
 * `< 1 MB`; zero, `0 MB`. Arredonda em MB primeiro, então 999,6 MB vira
 * `1,0 GB`, nunca `1000 MB`. Ordenação e soma ficam sobre os bytes.
 */
export function formatarTamanho(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes === 0) return "0 MB";
  if (bytes < MB) return "< 1 MB";
  const mb = Math.round(bytes / MB);
  if (mb < 1000) return `${mb} MB`;
  const gb = (bytes / GB).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${gb} GB`;
}

export type LinhaDeUso = {
  property_id: string | null;
  total_bytes: number | null;
  object_count: number | null;
};

export type ProjetoDoUso = { id: string; name: string; parent_property_id: string | null };

export type UsoDaEdicao = { id: string; name: string; bytes: number; objetos: number };

export type UsoDoProjeto = {
  id: string;
  name: string;
  bytes: number;
  objetos: number;
  /** Edições com material, da maior para a menor. Inclui o próprio projeto quando ele guarda mídia direto. */
  edicoes: UsoDaEdicao[];
};

export type ResumoDoUso = {
  bytes: number;
  objetos: number;
  /** Projetos raiz com material, do maior para o menor. */
  projetos: UsoDoProjeto[];
};

const NOME_DESCONHECIDO = "Projeto sem nome";

/** Topo da cadeia de `parent_property_id`, sem girar em ciclo. */
function raizDe(id: string, porId: Map<string, ProjetoDoUso>): string {
  let atual = id;
  const vistos = new Set<string>([id]);
  for (;;) {
    const mae = porId.get(atual)?.parent_property_id;
    if (!mae || !porId.has(mae) || vistos.has(mae)) return atual;
    vistos.add(mae);
    atual = mae;
  }
}

const maiorPrimeiro = (a: { bytes: number; name: string }, b: { bytes: number; name: string }) =>
  b.bytes - a.bytes || a.name.localeCompare(b.name, "pt-BR");

/**
 * Agrupa o uso por projeto raiz, com o detalhe por edição. Linha sem projeto
 * ou com número inválido é ignorada; projeto que não está na lista aparece
 * como raiz dele mesmo.
 */
export function resumirUso(linhas: LinhaDeUso[], projetos: ProjetoDoUso[]): ResumoDoUso {
  const porId = new Map(projetos.map((p) => [p.id, p]));
  const grupos = new Map<string, UsoDoProjeto>();
  let bytes = 0;
  let objetos = 0;

  for (const linha of linhas) {
    if (!linha.property_id) continue;
    const b = Number(linha.total_bytes ?? 0);
    const o = Number(linha.object_count ?? 0);
    if (!Number.isFinite(b) || b < 0 || !Number.isFinite(o) || o < 0) continue;

    const raizId = raizDe(linha.property_id, porId);
    const grupo = grupos.get(raizId) ?? {
      id: raizId,
      name: porId.get(raizId)?.name ?? NOME_DESCONHECIDO,
      bytes: 0,
      objetos: 0,
      edicoes: [],
    };
    grupo.bytes += b;
    grupo.objetos += o;
    const edicao = grupo.edicoes.find((e) => e.id === linha.property_id);
    if (edicao) {
      edicao.bytes += b;
      edicao.objetos += o;
    } else {
      grupo.edicoes.push({
        id: linha.property_id,
        name: porId.get(linha.property_id)?.name ?? NOME_DESCONHECIDO,
        bytes: b,
        objetos: o,
      });
    }
    grupos.set(raizId, grupo);
    bytes += b;
    objetos += o;
  }

  const lista = [...grupos.values()].sort(maiorPrimeiro);
  for (const g of lista) g.edicoes.sort(maiorPrimeiro);
  return { bytes, objetos, projetos: lista };
}

/** Fatia do total, em porcentagem inteira para a barra (0 quando não há total). */
export function fatiaDoTotal(parte: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((parte / total) * 100)));
}
