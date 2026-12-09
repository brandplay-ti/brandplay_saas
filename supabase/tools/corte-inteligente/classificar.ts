// Passo 3 do spike (BP-7.11): manda trechos da versão de análise ao Gemini
// (etapa A) e guarda a resposta, os tokens e o tempo de cada chamada.
//
//   npx vite-node supabase/tools/corte-inteligente/classificar.ts -- <pasta> [--todos] [--sem-audio]
//     [--esporte futebol] [--marcas "Marca A,Marca B"] [--limite 20]
//
// <pasta> é a de `preparar.ts` (`saida/<nome>`). Sem `--todos`, só vão os
// candidatos escolhidos pelos sinais (etapa C); com `--todos`, vão todos os
// trechos, para separar o erro do filtro do erro do modelo. Retoma de onde
// parou: trecho já respondido não é pedido de novo.
//
// Chave: `AVALIAR_IA_GEMINI_KEY` (ou `AI_DEFAULT_API_KEY` com
// `AI_DEFAULT_PROVIDER=gemini`) do ambiente ou do `docker/supabase/.env`. A
// chave nunca é impressa nem gravada. Modelo: `CORTE_GEMINI_MODELO`, ou o de
// visão padrão da camada (`MODELOS_PADRAO.gemini.visao`).
//
// Usa a API nativa do Gemini (`generateContent` com o vídeo em
// `inlineData`): o endpoint compatível com a OpenAI, que a camada `_shared/ai`
// usa hoje, só aceita imagem. Isso é um achado do spike para a BP-7.12.

import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { escolherCandidatos, type TrechoPontuado } from "../../functions/_shared/corte/candidatos.ts";
import {
  ESQUEMA_DA_RESPOSTA,
  instrucaoDoSistema,
  lerClassificacao,
  pedidoDoTrecho,
  VERSAO_DO_PEDIDO,
  type ClassificacaoDoTrecho,
} from "../../functions/_shared/corte/categorias.ts";
import { MODELOS_PADRAO } from "../../functions/_shared/ai/modelos.ts";
import { gravarJson, lerAmbiente, lerJson, rodar } from "./comum.ts";

type TrechoSalvo = TrechoPontuado & { id: string };

export interface Resposta {
  id: string;
  inicio: number;
  fim: number;
  candidato: boolean;
  classificacao: ClassificacaoDoTrecho | null;
  erro: string | null;
  tokensEntrada: number;
  tokensSaida: number;
  latenciaMs: number;
  bytesDoTrecho: number;
}

export interface Classificacoes {
  modelo: string;
  versaoDoPedido: number;
  comAudio: boolean;
  respostas: Record<string, Resposta>;
}

function argumento(nome: string): string | null {
  const i = process.argv.indexOf(nome);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : null;
}

/** JSON Schema para o `responseSchema` do Gemini (tipos em maiúsculas, sem `as const`). */
function esquemaDoGemini(no: unknown): unknown {
  if (Array.isArray(no)) return no.map(esquemaDoGemini);
  if (!no || typeof no !== "object") return no;
  return Object.fromEntries(
    Object.entries(no as Record<string, unknown>).map(([k, v]) => [k, k === "type" && typeof v === "string" ? v.toUpperCase() : esquemaDoGemini(v)]),
  );
}

async function principal() {
  const pasta = process.argv.slice(2).find((a) => a !== "--" && !a.startsWith("--"));
  if (!pasta || !existsSync(path.join(pasta, "trechos.json"))) throw new Error("Uso: classificar.ts -- <pasta de preparar.ts> [--todos] [--sem-audio]");
  const todos = process.argv.includes("--todos");
  const comAudio = !process.argv.includes("--sem-audio");
  const limite = Number(argumento("--limite") ?? Infinity);
  const esporte = argumento("--esporte");
  const marcas = (argumento("--marcas") ?? "").split(",").map((m) => m.trim()).filter(Boolean);

  const ambiente = lerAmbiente();
  const chave = ambiente.AVALIAR_IA_GEMINI_KEY?.trim() ||
    (ambiente.AI_DEFAULT_PROVIDER === "gemini" ? ambiente.AI_DEFAULT_API_KEY?.trim() : "");
  if (!chave) throw new Error("Sem chave do Gemini: defina AVALIAR_IA_GEMINI_KEY no docker/supabase/.env.");
  const modelo = ambiente.CORTE_GEMINI_MODELO?.trim() || MODELOS_PADRAO.gemini.visao!;

  const { trechos } = lerJson<{ trechos: TrechoSalvo[] }>(path.join(pasta, "trechos.json"));
  const candidatos = new Set(escolherCandidatos(trechos).map((t) => t.inicio));
  const alvo = trechos.filter((t) => todos || candidatos.has(t.inicio));

  const arquivo = path.join(pasta, `classificacao-${modelo}-${comAudio ? "com-audio" : "sem-audio"}.json`);
  const salvas: Classificacoes = existsSync(arquivo)
    ? lerJson<Classificacoes>(arquivo)
    : { modelo, versaoDoPedido: VERSAO_DO_PEDIDO, comAudio, respostas: {} };
  if (salvas.versaoDoPedido !== VERSAO_DO_PEDIDO) throw new Error(`${arquivo} é de outra versão do pedido; apague para refazer.`);

  const sistema = instrucaoDoSistema();
  const esquema = esquemaDoGemini(ESQUEMA_DA_RESPOSTA);
  const analise = path.join(pasta, "analise.mp4");
  const temporario = path.join(pasta, "trecho-temporario.mp4");
  let feitos = 0;

  for (const t of alvo) {
    if (feitos >= limite) break;
    const anterior = salvas.respostas[t.id];
    if (anterior && !anterior.erro) continue;

    await rodar("ffmpeg", [
      "-y", "-v", "error", "-ss", String(t.inicio), "-i", analise, "-t", String(Math.max(0.5, t.fim - t.inicio)),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", ...(comAudio ? ["-c:a", "aac", "-b:a", "48k"] : ["-an"]),
      "-movflags", "+faststart", temporario,
    ]);
    const bytes = readFileSync(temporario);
    const corpo = {
      systemInstruction: { parts: [{ text: sistema }] },
      contents: [{
        role: "user",
        parts: [
          { inlineData: { mimeType: "video/mp4", data: bytes.toString("base64") } },
          { text: pedidoDoTrecho({ inicio: t.inicio, fim: t.fim, esporte, marcasEsperadas: marcas }) },
        ],
      }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: esquema },
    };

    const comeco = Date.now();
    let resposta: Resposta = {
      id: t.id, inicio: t.inicio, fim: t.fim, candidato: candidatos.has(t.inicio), classificacao: null, erro: null,
      tokensEntrada: 0, tokensSaida: 0, latenciaMs: 0, bytesDoTrecho: bytes.length,
    };
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
        body: JSON.stringify(corpo),
      });
      const dados = (await r.json().catch(() => null)) as {
        error?: { message?: string; status?: string };
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      } | null;
      resposta.latenciaMs = Date.now() - comeco;
      resposta.tokensEntrada = dados?.usageMetadata?.promptTokenCount ?? 0;
      resposta.tokensSaida = (dados?.usageMetadata?.candidatesTokenCount ?? 0) + (dados?.usageMetadata?.thoughtsTokenCount ?? 0);
      if (!r.ok) {
        resposta.erro = `HTTP ${r.status}: ${dados?.error?.status ?? ""} ${(dados?.error?.message ?? "").slice(0, 200)}`.trim();
      } else {
        const texto = dados?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
        resposta.classificacao = lerClassificacao(texto);
        if (!resposta.classificacao) resposta.erro = "resposta fora do esquema";
      }
    } catch (e) {
      resposta = { ...resposta, latenciaMs: Date.now() - comeco, erro: e instanceof Error ? e.message.slice(0, 200) : "falha" };
    }
    salvas.respostas[t.id] = resposta;
    gravarJson(arquivo, salvas);
    feitos++;
    const c = resposta.classificacao;
    console.log(`${t.id} ${t.inicio}–${t.fim}s: ${c ? c.categorias.join(", ") + ` (nota ${c.nota})` : `ERRO ${resposta.erro}`} · ${resposta.latenciaMs} ms`);
  }
  rmSync(temporario, { force: true });
  const respondidos = Object.values(salvas.respostas).filter((r) => !r.erro).length;
  console.log(`${respondidos} trechos respondidos de ${alvo.length} pedidos. Arquivo: ${arquivo}`);
}

principal().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
