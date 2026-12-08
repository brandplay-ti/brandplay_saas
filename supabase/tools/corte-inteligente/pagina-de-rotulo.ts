// Página local para rotular os trechos à mão (BP-7.11). Abre no navegador
// direto do disco: a pessoa escolhe o vídeo (que não sai da máquina), assiste
// cada trecho e marca as categorias da D6. O que foi marcado fica salvo no
// navegador e sai num CSV para o `avaliar.ts`.
//
// A página não mostra a pontuação dos sinais nem quais trechos vão ao modelo:
// o gabarito não pode ser influenciado pelo que está sendo medido.

import { CATEGORIAS, ROTULO_DA_CATEGORIA } from "../../functions/_shared/corte/categorias.ts";

interface TrechoDaPagina {
  id: string;
  inicio: number;
  fim: number;
}

const escaparHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function paginaDeRotulo(video: string, trechos: TrechoDaPagina[]): string {
  const dados = JSON.stringify({
    video,
    trechos: trechos.map(({ id, inicio, fim }) => ({ id, inicio, fim })),
    categorias: CATEGORIAS.map((c, i) => ({ id: c, rotulo: ROTULO_DA_CATEGORIA[c], tecla: String(i + 1) })),
  }).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Rótulo dos trechos — ${escaparHtml(video)}</title>
<style>
  body { font: 15px/1.4 system-ui, sans-serif; margin: 0; display: grid; grid-template-columns: 1fr 380px; height: 100vh; }
  main { padding: 16px; overflow: auto; }
  aside { border-left: 1px solid #ddd; overflow: auto; }
  video { width: 100%; max-height: 60vh; background: #000; }
  .cats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin: 12px 0; }
  .cats label { border: 1px solid #ccc; border-radius: 6px; padding: 8px; cursor: pointer; }
  .cats input:checked + span { font-weight: 700; }
  .cats label:has(input:checked) { background: #ede9fe; border-color: #7c3aed; }
  button { font: inherit; padding: 6px 12px; margin-right: 6px; }
  ol { margin: 0; padding: 0; list-style: none; }
  li button { width: 100%; text-align: left; border: 0; border-bottom: 1px solid #eee; background: none; padding: 8px 12px; margin: 0; }
  li button[aria-current="true"] { background: #ede9fe; }
  .feito { color: #15803d; }
  textarea { width: 100%; min-height: 48px; font: inherit; }
  .dica { color: #555; font-size: 13px; }
</style>
</head>
<body>
<main>
  <h1 style="font-size:18px;margin:0 0 8px">Rótulo dos trechos: ${escaparHtml(video)}</h1>
  <p class="dica">Escolha o arquivo do vídeo (ele não sai deste computador). Se o original não tocar no navegador
  (vídeo HEVC de iPhone), escolha o <code>analise.mp4</code> desta mesma pasta: é o mesmo vídeo, menor. Para cada trecho, marque <strong>todas</strong> as categorias que valem.
  "Descartável" não se combina com outra. Teclas: 1–8 marcam, <kbd>Espaço</kbd> toca de novo, <kbd>Enter</kbd> vai ao próximo.</p>
  <p><input type="file" id="arquivo" accept="video/*" aria-label="Escolher o arquivo do vídeo"></p>
  <video id="player" controls></video>
  <p id="titulo"></p>
  <div class="cats" id="cats" role="group" aria-label="Categorias do trecho"></div>
  <label for="obs">Observação (opcional)</label>
  <textarea id="obs"></textarea>
  <p>
    <button id="tocar">Tocar o trecho</button>
    <button id="anterior">Anterior</button>
    <button id="proximo">Próximo</button>
    <button id="baixar">Baixar CSV</button>
  </p>
  <p class="dica" id="progresso"></p>
</main>
<aside><ol id="lista"></ol></aside>
<script>
const DADOS = ${dados};
const chave = "rotulo-corte:" + DADOS.video;
const rotulos = JSON.parse(localStorage.getItem(chave) || "{}");
let atual = 0;
const player = document.getElementById("player");
const cats = document.getElementById("cats");
const obs = document.getElementById("obs");
const fmt = (s) => { s = Math.round(s); const m = Math.floor(s / 60); return m + ":" + String(s % 60).padStart(2, "0"); };
const salvar = () => localStorage.setItem(chave, JSON.stringify(rotulos));

for (const c of DADOS.categorias) {
  const l = document.createElement("label");
  l.innerHTML = '<input type="checkbox" value="' + c.id + '"> <span>' + c.tecla + ". " + c.rotulo + "</span>";
  cats.appendChild(l);
}
cats.addEventListener("change", (e) => {
  const t = DADOS.trechos[atual];
  const r = rotulos[t.id] || { categorias: [], obs: "" };
  const v = e.target.value;
  if (e.target.checked) {
    r.categorias = v === "descartavel" ? ["descartavel"] : r.categorias.filter((x) => x !== "descartavel").concat(v);
  } else r.categorias = r.categorias.filter((x) => x !== v);
  rotulos[t.id] = r; salvar(); mostrar();
});
obs.addEventListener("input", () => {
  const t = DADOS.trechos[atual];
  rotulos[t.id] = { categorias: (rotulos[t.id] || {}).categorias || [], obs: obs.value }; salvar();
});

function tocar() {
  const t = DADOS.trechos[atual];
  if (!player.src) return;
  player.currentTime = t.inicio; player.play();
}
player.addEventListener("timeupdate", () => {
  const t = DADOS.trechos[atual];
  if (player.currentTime >= t.fim) player.pause();
});

function mostrar() {
  const t = DADOS.trechos[atual];
  const r = rotulos[t.id] || { categorias: [], obs: "" };
  document.getElementById("titulo").textContent = "Trecho " + (atual + 1) + " de " + DADOS.trechos.length + ": " + fmt(t.inicio) + " a " + fmt(t.fim);
  for (const i of cats.querySelectorAll("input")) i.checked = r.categorias.includes(i.value);
  obs.value = r.obs || "";
  const lista = document.getElementById("lista");
  lista.innerHTML = "";
  DADOS.trechos.forEach((x, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    const feito = (rotulos[x.id] || {}).categorias?.length > 0;
    b.textContent = (feito ? "✓ " : "") + fmt(x.inicio) + "–" + fmt(x.fim);
    if (feito) b.className = "feito";
    b.setAttribute("aria-current", i === atual ? "true" : "false");
    b.onclick = () => ir(i);
    li.appendChild(b); lista.appendChild(li);
  });
  const feitos = DADOS.trechos.filter((x) => (rotulos[x.id] || {}).categorias?.length > 0).length;
  document.getElementById("progresso").textContent = feitos + " de " + DADOS.trechos.length + " trechos rotulados.";
}
function ir(i) { atual = Math.max(0, Math.min(DADOS.trechos.length - 1, i)); mostrar(); tocar(); }

document.getElementById("arquivo").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  player.src = URL.createObjectURL(f); player.addEventListener("loadedmetadata", tocar, { once: true });
});
document.getElementById("tocar").onclick = tocar;
document.getElementById("anterior").onclick = () => ir(atual - 1);
document.getElementById("proximo").onclick = () => ir(atual + 1);
document.addEventListener("keydown", (e) => {
  if (e.target === obs) return;
  const c = DADOS.categorias.find((x) => x.tecla === e.key);
  if (c) { const i = cats.querySelector('input[value="' + c.id + '"]'); i.checked = !i.checked; i.dispatchEvent(new Event("change", { bubbles: true })); }
  else if (e.key === " ") { e.preventDefault(); tocar(); }
  else if (e.key === "Enter") ir(atual + 1);
});
document.getElementById("baixar").onclick = () => {
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  const linhas = ["id,inicio,fim,categorias,observacao"].concat(DADOS.trechos.map((t) => {
    const r = rotulos[t.id] || { categorias: [], obs: "" };
    return [t.id, t.inicio, t.fim, q(r.categorias.join("|")), q((r.obs || "").trim())].join(",");
  }));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([linhas.join("\\n") + "\\n"], { type: "text/csv" }));
  a.download = DADOS.video.replace(/\\.[^.]+$/, "") + ".rotulos.csv";
  a.click();
};
mostrar();
</script>
</body>
</html>
`;
}

export interface VideoDoIndice {
  /** Nome da pasta em `saida/`. */
  pasta: string;
  video: string;
  duracao: number;
  trechos: number;
}

/** Página `saida/indice.html` com o link para a página de rótulo de cada vídeo. */
export function indiceDasPaginas(videos: VideoDoIndice[]): string {
  const total = videos.reduce((s, v) => s + v.trechos, 0);
  const linhas = videos
    .map((v) => `<li><a href="${encodeURIComponent(v.pasta)}/rotular.html">${escaparHtml(v.video)}</a> — ${Math.round(v.duracao)} s, ${v.trechos} trechos</li>`)
    .join("\n");
  return `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Rótulo dos trechos — índice</title>
<style>body { font: 15px/1.5 system-ui, sans-serif; max-width: 720px; margin: 24px auto; padding: 0 16px; } li { margin: 4px 0; }</style>
</head>
<body>
<h1 style="font-size:20px">Rótulo dos trechos (BP-7.11)</h1>
<p>${videos.length} vídeos, ${total} trechos. Abra cada página, marque as categorias de todos os trechos e use
"Baixar CSV". Salve o CSV na pasta do próprio vídeo (a mesma da página), com o nome que o navegador sugere.</p>
<ol>
${linhas}
</ol>
</body>
</html>
`;
}
