import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { escolherCandidatos, pontuarTrechos, trechosDoVideo, type Sinais } from "./candidatos.ts";
import { CATEGORIAS, ESQUEMA_DA_RESPOSTA, instrucaoDoSistema, lerClassificacao, pedidoDoTrecho } from "./categorias.ts";
import { avaliar } from "./avaliacao.ts";

const sinais = (duracao: number, trocas: number[], dbfs: number[] | null = null): Sinais => ({
  versao: 1,
  duracaoSegundos: duracao,
  cenas: { trocas: trocas.map((t) => ({ t, intensidade: 0.5 })) },
  audio: dbfs ? { janelaSegundos: 1, dbfs } : null,
});

Deno.test("trechos seguem as trocas de cena e cobrem o vídeo sem buraco (BP-7.11)", () => {
  const trechos = trechosDoVideo(sinais(60, [10, 12, 40]));
  // 0–10, 10–12 é curto e junta com 12–40, 40–60.
  assertEquals(trechos, [
    { inicio: 0, fim: 10 },
    { inicio: 10, fim: 40 },
    { inicio: 40, fim: 60 },
  ]);
  for (let i = 1; i < trechos.length; i++) assertEquals(trechos[i].inicio, trechos[i - 1].fim);
});

Deno.test("plano longo é dividido em partes iguais; último pedaço curto junta com o anterior", () => {
  assertEquals(trechosDoVideo(sinais(70, [])).map((t) => [t.inicio, t.fim]), [[0, 23.33], [23.33, 46.67], [46.67, 70]]);
  assertEquals(trechosDoVideo(sinais(22, [20])).map((t) => [t.inicio, t.fim]), [[0, 22]]);
});

Deno.test("sinais estranhos do navegador não quebram os trechos", () => {
  assertEquals(trechosDoVideo(sinais(0, [])), []);
  const t = trechosDoVideo({ versao: 1, duracaoSegundos: 30, cenas: { trocas: [{ t: 99 }, { t: -1 }, { t: Number.NaN }, { t: 15 }, { t: 15 }] } });
  assertEquals(t.map((x) => [x.inicio, x.fim]), [[0, 15], [15, 30]]);
});

Deno.test("pico de áudio sobe a pontuação; silêncio sem corte é provável descarte", () => {
  const dbfs = Array.from({ length: 40 }, (_, i) => (i >= 20 && i < 30 ? -8 : i >= 30 ? -80 : -30));
  const s = sinais(40, [20, 30], dbfs);
  const [calmo, pico, silencio] = pontuarTrechos(s, trechosDoVideo(s, { minimo: 4, maximo: 30 }));
  assert(pico.pontuacao > calmo.pontuacao);
  assert((pico.picoRelativo ?? 0) > 3);
  assertEquals(silencio.provavelDescartavel, true);
  assertEquals(calmo.provavelDescartavel, false);
});

Deno.test("candidatos respeitam a fração máxima, incluem pico forte e deixam o descarte de fora", () => {
  const dbfs = Array.from({ length: 100 }, (_, i) => (i >= 50 && i < 55 ? -5 : i >= 90 ? -85 : -30));
  const s = sinais(100, [10, 20, 30, 40, 50, 55, 60, 70, 80, 90], dbfs);
  const pontuados = pontuarTrechos(s, trechosDoVideo(s));
  const escolhidos = escolherCandidatos(pontuados, { fracaoMaxima: 0.2, picoQueSempreVai: 3 });
  const tempo = escolhidos.reduce((a, t) => a + t.fim - t.inicio, 0);
  assert(tempo <= 25, `foram ${tempo} s`);
  assert(escolhidos.some((t) => t.inicio === 50));
  assert(!escolhidos.some((t) => t.inicio === 90));
  for (let i = 1; i < escolhidos.length; i++) assert(escolhidos[i].inicio > escolhidos[i - 1].inicio);
});

Deno.test("sem áudio, os cortes decidem", () => {
  const s = sinais(60, [2, 4, 6, 8, 10, 30]);
  const pontuados = pontuarTrechos(s, trechosDoVideo(s, { minimo: 1, maximo: 30 }));
  assert(pontuados.every((t) => t.energiaMedia === null && !t.provavelDescartavel));
  assert(pontuados[0].pontuacao > pontuados[pontuados.length - 1].pontuacao);
});

Deno.test("pedido ao modelo cita a lista base inteira e o esquema só aceita a lista (D6)", () => {
  const instrucao = instrucaoDoSistema();
  for (const c of CATEGORIAS) assert(instrucao.includes(c));
  assertEquals(ESQUEMA_DA_RESPOSTA.properties.categorias.items.enum, [...CATEGORIAS]);
  assertEquals(pedidoDoTrecho({ inicio: 65, fim: 3725, esporte: "futebol", marcasEsperadas: [" Marca A ", ""] }),
    "Trecho de 01:05 a 1:02:05 do vídeo. Esporte: futebol. Patrocinadores da edição: Marca A.");
});

Deno.test("resposta do modelo: categoria fora da lista sai e descartável não se combina", () => {
  const r = lerClassificacao("```json\n" + JSON.stringify({
    categorias: ["lance_de_jogo", "gol", "descartavel", "lance_de_jogo"],
    nota: 140,
    marcas: ["Marca A", "", "Marca A"],
    motivo: " Gol de cabeça. ",
    qualidade_tecnica: "70",
  }) + "\n```");
  assertEquals(r, { categorias: ["lance_de_jogo"], nota: 100, marcas: ["Marca A"], motivo: "Gol de cabeça.", qualidadeTecnica: 70 });
  assertEquals(lerClassificacao({ categorias: ["descartavel"], nota: 5, marcas: [], motivo: "", qualidade_tecnica: 10 })?.categorias, ["descartavel"]);
  assertEquals(lerClassificacao({ categorias: ["gol"] }), null);
  assertEquals(lerClassificacao("não é json"), null);
});

Deno.test("avaliação: acerto por categoria nos analisados e cobertura do filtro", () => {
  const a = avaliar([
    { id: "1", inicio: 0, fim: 10, gabarito: ["lance_de_jogo", "exposicao_de_marca"], sugestao: ["lance_de_jogo"] },
    { id: "2", inicio: 10, fim: 20, gabarito: ["torcida_e_publico"], sugestao: ["torcida_e_publico", "lance_de_jogo"] },
    { id: "3", inicio: 20, fim: 30, gabarito: ["lance_de_jogo"], sugestao: null },
    { id: "4", inicio: 30, fim: 40, gabarito: ["descartavel"], sugestao: null },
    { id: "5", inicio: 40, fim: 50, gabarito: [], sugestao: ["bastidor"] },
  ]);
  assertEquals(a.trechosRotulados, 4);
  assertEquals(a.segundosAnalisados, 20);
  assertEquals(a.coberturaDoFiltro, 0.667);
  assertEquals(a.relevantesFiltrados, ["3"]);
  const lance = a.porCategoria.find((c) => c.categoria === "lance_de_jogo")!;
  assertEquals([lance.verdadeiros, lance.falsosPositivos, lance.falsosNegativos], [1, 1, 0]);
  assertEquals([lance.precisao, lance.cobertura, lance.f1], [0.5, 1, 0.667]);
  const marca = a.porCategoria.find((c) => c.categoria === "exposicao_de_marca")!;
  assertEquals([marca.precisao, marca.cobertura], [null, 0]);
  assertEquals(a.acertoExato, 0);
});
