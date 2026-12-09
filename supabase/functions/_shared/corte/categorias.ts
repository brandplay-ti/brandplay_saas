// Corte inteligente, etapa A (BP-7.11, D6): o que se pede ao modelo
// multimodal sobre um trecho e como a resposta é lida. A lista base é a do
// `check` da 0054 (`edition_segments.categories`): mudar aqui exige migration.
//
// Regras puras: o spike mede com elas e a classificação no servidor
// (BP-7.12) usa as mesmas. A resposta do modelo é entrada não confiável.

export const CATEGORIAS = [
  "lance_de_jogo",
  "comemoracao",
  "exposicao_de_marca",
  "ativacao_de_patrocinio",
  "torcida_e_publico",
  "entrevista_e_fala",
  "bastidor",
  "descartavel",
] as const;

export type Categoria = (typeof CATEGORIAS)[number];

export const ROTULO_DA_CATEGORIA: Record<Categoria, string> = {
  lance_de_jogo: "Lance de jogo",
  comemoracao: "Comemoração",
  exposicao_de_marca: "Exposição de marca",
  ativacao_de_patrocinio: "Ativação de patrocínio",
  torcida_e_publico: "Torcida e público",
  entrevista_e_fala: "Entrevista e fala",
  bastidor: "Bastidor",
  descartavel: "Descartável",
};

/** Exemplos da seção 7.3 da BP-7, os mesmos que a tela de revisão mostra. */
const EXEMPLOS: Record<Categoria, string> = {
  lance_de_jogo: "gol, ponto, chance, defesa, jogada",
  comemoracao: "comemoração de atleta, do banco, pódio",
  exposicao_de_marca: "placa, uniforme, backdrop ou logo de marca em destaque",
  ativacao_de_patrocinio: "ação do patrocinador no evento, brinde, estande",
  torcida_e_publico: "arquibancada cheia, festa da torcida",
  entrevista_e_fala: "coletiva, zona mista, discussão em campo",
  bastidor: "chegada, vestiário, aquecimento",
  descartavel:
    "tela preta, câmera parada sem ação, desfocado ou tremido, intervalo vazio, trecho repetido de outro ângulo",
};

export const VERSAO_DO_PEDIDO = 1;

export interface ContextoDoTrecho {
  /** Esporte da edição, quando se sabe (ex.: "futebol"). */
  esporte?: string | null;
  /** Marcas esperadas na edição (patrocinadores), para o modelo reconhecer. */
  marcasEsperadas?: string[];
  inicio: number;
  fim: number;
}

/** Instrução do sistema: igual para todo trecho, para o cache do fornecedor ajudar. */
export function instrucaoDoSistema(): string {
  const lista = CATEGORIAS.map((c) => `- ${c} (${ROTULO_DA_CATEGORIA[c]}): ${EXEMPLOS[c]}`).join("\n");
  return [
    "Você analisa trechos curtos de vídeo de eventos esportivos para uma agência que presta contas a patrocinadores.",
    "Para o trecho recebido, diga em quais categorias ele se encaixa, usando só esta lista:",
    lista,
    "Regras:",
    "- Um trecho pode ter mais de uma categoria (ex.: um gol com a placa do patrocinador ao fundo é lance_de_jogo e exposicao_de_marca).",
    "- descartavel nunca vem junto com outra categoria.",
    "- Sem nada que se encaixe e sem defeito de imagem, use a categoria mais próxima com nota baixa.",
    "- nota: 0 a 100, o quanto o trecho serve para o relatório do patrocinador ou para as redes.",
    "- marcas: nomes de marca legíveis no trecho (no máximo 20), sem inventar.",
    "- motivo: uma frase curta, em português do Brasil, dizendo o que acontece.",
    "- qualidade_tecnica: 0 a 100, foco, luz e estabilidade da imagem.",
    "- Não estime idade de ninguém.",
    "Responda só com o JSON pedido.",
  ].join("\n");
}

export function pedidoDoTrecho(ctx: ContextoDoTrecho): string {
  const partes = [`Trecho de ${formatarTempo(ctx.inicio)} a ${formatarTempo(ctx.fim)} do vídeo.`];
  if (ctx.esporte) partes.push(`Esporte: ${ctx.esporte}.`);
  const marcas = (ctx.marcasEsperadas ?? []).map((m) => m.trim()).filter(Boolean).slice(0, 30);
  if (marcas.length > 0) partes.push(`Patrocinadores da edição: ${marcas.join(", ")}.`);
  return partes.join(" ");
}

/** Esquema da resposta (subconjunto de JSON Schema aceito pelos fornecedores). */
export const ESQUEMA_DA_RESPOSTA = {
  type: "object",
  properties: {
    categorias: { type: "array", items: { type: "string", enum: [...CATEGORIAS] } },
    nota: { type: "integer" },
    marcas: { type: "array", items: { type: "string" } },
    motivo: { type: "string" },
    qualidade_tecnica: { type: "integer" },
  },
  required: ["categorias", "nota", "marcas", "motivo", "qualidade_tecnica"],
} as const;

export interface ClassificacaoDoTrecho {
  categorias: Categoria[];
  nota: number;
  marcas: string[];
  motivo: string;
  qualidadeTecnica: number;
}

const ehCategoria = (v: unknown): v is Categoria => typeof v === "string" && (CATEGORIAS as readonly string[]).includes(v);
const nota = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
};

/**
 * Lê a resposta do modelo (objeto ou texto JSON, com ou sem cerca de código).
 * Categoria fora da lista sai; "descartavel" com outra categoria sai (D6, a
 * mesma regra do gatilho da 0054). Sem categoria válida, `null`.
 */
export function lerClassificacao(resposta: unknown): ClassificacaoDoTrecho | null {
  let dados: unknown = resposta;
  if (typeof resposta === "string") {
    const texto = resposta.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    try {
      dados = JSON.parse(texto);
    } catch {
      return null;
    }
  }
  if (!dados || typeof dados !== "object") return null;
  const d = dados as Record<string, unknown>;
  let categorias = [...new Set((Array.isArray(d.categorias) ? d.categorias : []).filter(ehCategoria))];
  if (categorias.length > 1) categorias = categorias.filter((c) => c !== "descartavel");
  if (categorias.length === 0) return null;
  const marcas = [...new Set((Array.isArray(d.marcas) ? d.marcas : [])
    .filter((m): m is string => typeof m === "string")
    .map((m) => m.trim())
    .filter((m) => m.length > 0 && m.length <= 60))].slice(0, 20);
  return {
    categorias,
    nota: nota(d.nota),
    marcas,
    motivo: typeof d.motivo === "string" ? d.motivo.trim().slice(0, 500) : "",
    qualidadeTecnica: nota(d.qualidade_tecnica),
  };
}

function formatarTempo(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(r).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
