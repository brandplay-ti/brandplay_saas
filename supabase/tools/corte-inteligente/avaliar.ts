// Passo 4 do spike (BP-7.11): compara a planilha rotulada pela equipe com o
// que o modelo respondeu e grava um relatório por classificação.
//
//   npx vite-node supabase/tools/corte-inteligente/avaliar.ts -- <pasta> [<outra pasta> ...]
//
// Cada pasta é um vídeo de `preparar.ts`, com o `*.rotulos.csv` baixado da
// página de rótulo. Com várias pastas (os vídeos de uma edição), a conta é
// somada. Para cada `classificacao-*.json` presente em todas, grava
// `relatorio-<mesmo nome>.md` (na pasta, ou na de cima com várias) com dois
// cenários: só os candidatos dos sinais (o híbrido C → A) e, quando a
// classificação foi feita com `--todos`, todos os trechos (só o modelo).
//
// Custo: tokens × preço por milhão em `CORTE_PRECO_ENTRADA_USD_POR_MTOK` e
// `CORTE_PRECO_SAIDA_USD_POR_MTOK` (ambiente ou `docker/supabase/.env`). Sem
// preço, o relatório traz só os tokens: preço muda e não fica no código.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { avaliar, type Avaliacao, type TrechoAvaliado } from "../../functions/_shared/corte/avaliacao.ts";
import { CATEGORIAS, ROTULO_DA_CATEGORIA, type Categoria } from "../../functions/_shared/corte/categorias.ts";
import type { Classificacoes, Resposta } from "./classificar.ts";
import { lerAmbiente, lerJson, segundosParaTexto } from "./comum.ts";

/** CSV simples com aspas duplas (o que a página de rótulo baixa). */
export function lerCsv(texto: string): string[][] {
  const linhas: string[][] = [];
  let campo = "";
  let linha: string[] = [];
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ",") { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linha.push(campo); campo = "";
      if (linha.some((v) => v !== "")) linhas.push(linha);
      linha = [];
    } else campo += c;
  }
  linha.push(campo);
  if (linha.some((v) => v !== "")) linhas.push(linha);
  return linhas;
}

export interface Rotulo {
  id: string;
  inicio: number;
  fim: number;
  categorias: Categoria[];
  observacao: string;
}

export function lerRotulos(texto: string): Rotulo[] {
  const [cabecalho, ...linhas] = lerCsv(texto);
  const col = (nome: string) => {
    const i = cabecalho?.indexOf(nome) ?? -1;
    if (i < 0) throw new Error(`CSV sem a coluna ${nome}.`);
    return i;
  };
  const [id, inicio, fim, categorias, observacao] = ["id", "inicio", "fim", "categorias", "observacao"].map(col);
  const validas = new Set<string>(CATEGORIAS);
  return linhas.map((l) => ({
    id: l[id],
    inicio: Number(l[inicio]),
    fim: Number(l[fim]),
    categorias: (l[categorias] ?? "").split("|").map((c) => c.trim()).filter((c): c is Categoria => validas.has(c)),
    observacao: l[observacao] ?? "",
  }));
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const usd = (v: number) => `US$ ${v.toFixed(v < 1 ? 4 : 2).replace(".", ",")}`;

interface Cenario {
  nome: string;
  avaliacao: Avaliacao;
  respostas: Resposta[];
}

function secaoDoCenario(c: Cenario, duracaoDoVideo: number, precos: { entrada: number; saida: number } | null): string {
  const a = c.avaliacao;
  const entrada = c.respostas.reduce((s, r) => s + r.tokensEntrada, 0);
  const saida = c.respostas.reduce((s, r) => s + r.tokensSaida, 0);
  const latencia = c.respostas.reduce((s, r) => s + r.latenciaMs, 0);
  const erros = c.respostas.filter((r) => r.erro).length;
  const porHora = duracaoDoVideo > 0 ? 3600 / duracaoDoVideo : 0;
  const linhas = [
    `## ${c.nome}`,
    "",
    `- Trechos rotulados: ${a.trechosRotulados} (${segundosParaTexto(a.segundosRotulados)}); analisados pelo modelo: ${segundosParaTexto(a.segundosAnalisados)}.`,
    `- Cobertura do filtro (segundos relevantes que foram ao modelo): ${pct(a.coberturaDoFiltro)}.`,
    `- Relevantes que o filtro deixou de fora: ${a.relevantesFiltrados.length ? a.relevantesFiltrados.join(", ") : "nenhum"}.`,
    `- Acerto exato do conjunto de categorias: ${pct(a.acertoExato)}.`,
    `- Chamadas: ${c.respostas.length}, com erro: ${erros}. Tempo somado do modelo: ${segundosParaTexto(latencia / 1000)}` +
      ` (média ${c.respostas.length ? Math.round(latencia / c.respostas.length) : 0} ms por trecho).`,
    `- Tokens: ${entrada.toLocaleString("pt-BR")} de entrada, ${saida.toLocaleString("pt-BR")} de saída` +
      ` (por hora de vídeo: ${Math.round(entrada * porHora).toLocaleString("pt-BR")} / ${Math.round(saida * porHora).toLocaleString("pt-BR")}).`,
  ];
  if (precos) {
    const custo = (entrada * precos.entrada + saida * precos.saida) / 1e6;
    linhas.push(`- Custo: ${usd(custo)} neste vídeo, ${usd(custo * porHora)} por hora de vídeo.`);
  } else {
    linhas.push("- Custo: sem preço no ambiente (`CORTE_PRECO_ENTRADA_USD_POR_MTOK`, `CORTE_PRECO_SAIDA_USD_POR_MTOK`).");
  }
  linhas.push(
    "",
    "Por categoria, só os trechos que foram ao modelo (o que o filtro deixou de fora está na cobertura do filtro):",
    "",
    "| Categoria | Acertos | Falsos positivos | Falsos negativos | Precisão | Cobertura | F1 |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...a.porCategoria.map((p) =>
      `| ${ROTULO_DA_CATEGORIA[p.categoria]} | ${p.verdadeiros} | ${p.falsosPositivos} | ${p.falsosNegativos} | ${pct(p.precisao)} | ${pct(p.cobertura)} | ${pct(p.f1)} |`
    ),
    "",
  );
  return linhas.join("\n");
}

interface Video {
  pasta: string;
  video: string;
  duracao: number;
  rotulos: Rotulo[];
}

function lerVideo(pasta: string): Video {
  if (!existsSync(path.join(pasta, "trechos.json"))) throw new Error(`${pasta} não é uma pasta de preparar.ts.`);
  const csv = readdirSync(pasta).find((f) => f.endsWith(".rotulos.csv"));
  if (!csv) throw new Error(`${pasta}: sem o CSV de rótulos (baixe da rotular.html para a pasta).`);
  const { video, duracao } = lerJson<{ video: string; duracao: number }>(path.join(pasta, "trechos.json"));
  return { pasta, video, duracao, rotulos: lerRotulos(readFileSync(path.join(pasta, csv), "utf8")) };
}

function principal() {
  const pastas = process.argv.slice(2).filter((a) => a !== "--");
  if (pastas.length === 0) throw new Error("Uso: avaliar.ts -- <pasta de preparar.ts> [<outra pasta> ...]");
  const videos = pastas.map(lerVideo);
  const duracao = videos.reduce((s, v) => s + v.duracao, 0);
  const ambiente = lerAmbiente();
  const pEntrada = Number(ambiente.CORTE_PRECO_ENTRADA_USD_POR_MTOK);
  const pSaida = Number(ambiente.CORTE_PRECO_SAIDA_USD_POR_MTOK);
  const precos = pEntrada > 0 && pSaida >= 0 && ambiente.CORTE_PRECO_SAIDA_USD_POR_MTOK ? { entrada: pEntrada, saida: pSaida } : null;

  // Uma variante (modelo + com/sem áudio) entra no relatório só se todos os vídeos a têm.
  const variantes = [...new Set(videos.flatMap((v) => readdirSync(v.pasta).filter((f) => /^classificacao-.+\.json$/.test(f))))]
    .filter((f) => videos.every((v) => existsSync(path.join(v.pasta, f))));
  if (variantes.length === 0) throw new Error("Nenhum classificacao-*.json comum a todas as pastas: rode classificar.ts antes.");

  for (const arquivo of variantes) {
    // Vídeos diferentes repetem os ids (t001...): o id leva a pasta do vídeo.
    const trechos: Array<{ rotulo: Rotulo; resposta: Resposta | undefined }> = [];
    let cls: Classificacoes | null = null;
    for (const v of videos) {
      const c = lerJson<Classificacoes>(path.join(v.pasta, arquivo));
      cls ??= c;
      for (const r of v.rotulos) trechos.push({ rotulo: { ...r, id: `${path.basename(v.pasta)}/${r.id}` }, resposta: c.respostas[r.id] });
    }
    const respostas = trechos.map((t) => t.resposta).filter((r): r is Resposta => !!r);
    const montar = (soCandidatos: boolean): TrechoAvaliado[] =>
      trechos.map(({ rotulo: r, resposta }) => ({
        id: r.id,
        inicio: r.inicio,
        fim: r.fim,
        gabarito: r.categorias,
        // Erro conta como "não marcou nada": o produto mostraria o trecho sem sugestão.
        sugestao: !resposta || (soCandidatos && !resposta.candidato) ? null : resposta.classificacao?.categorias ?? [],
      }));

    const cenarios: Cenario[] = [{
      nome: "Híbrido C → A (só candidatos dos sinais)",
      avaliacao: avaliar(montar(true)),
      respostas: respostas.filter((r) => r.candidato),
    }];
    const todosRespondidos = trechos.filter((t) => t.rotulo.categorias.length > 0).every((t) => t.resposta);
    if (todosRespondidos && respostas.some((r) => !r.candidato)) {
      cenarios.push({ nome: "Todos os trechos (sem filtro)", avaliacao: avaliar(montar(false)), respostas });
    }

    const { modelo, comAudio, versaoDoPedido } = cls!;
    const texto = [
      `# Corte inteligente — ${videos.length === 1 ? videos[0].video : `${videos.length} vídeos`}`,
      "",
      `Modelo \`${modelo}\`, ${comAudio ? "com" : "sem"} áudio, pedido v${versaoDoPedido}. ${segundosParaTexto(duracao)} de vídeo.`,
      `Gerado por \`supabase/tools/corte-inteligente/avaliar.ts\` (BP-7.11).`,
      ...(videos.length > 1
        ? ["", ...videos.map((v) => `- ${v.video} (${segundosParaTexto(v.duracao)}, ${v.rotulos.length} trechos)`)]
        : []),
      "",
      ...cenarios.map((c) => secaoDoCenario(c, duracao, precos)),
    ].join("\n");
    const pastaDoRelatorio = videos.length === 1 ? videos[0].pasta : path.dirname(videos[0].pasta);
    const destino = path.join(pastaDoRelatorio, arquivo.replace(/^classificacao-/, "relatorio-").replace(/\.json$/, ".md"));
    writeFileSync(destino, texto);
    console.log(`Relatório: ${destino}`);
  }
}

try {
  principal();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
