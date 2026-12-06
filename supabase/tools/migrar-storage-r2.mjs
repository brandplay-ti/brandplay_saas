#!/usr/bin/env node
// Operação da migração do Supabase Storage para o R2 (BP-54.15, 0064).
// Runbook: docs/runbooks/migracao-storage-r2.md.
//
//   MIGRACAO_R2_TOKEN=<token> node supabase/tools/migrar-storage-r2.mjs <acao> --url <base>
//
//   <acao>   inventariar | copiar | relatorio | reabrir
//   --url    endereço das Edge Functions: https://<api do ambiente>/functions/v1
//            (local: http://localhost:8010/functions/v1)
//   --saida  arquivo para gravar o relatório em JSON (só `relatorio`)
//
// O token sai do banco do ambiente:
//   select token from public.storage_r2_migracao_config;
// Passe pela variável de ambiente, nunca pela linha de comando (fica no
// histórico do shell).
//
// `copiar` chama a função de novo até a fila acabar, ou até uma chamada não
// avançar nada (aí o relatório diz o porquê). Resposta 502/503/504 (o Kong
// cortou a chamada) é tentada de novo até 3 vezes seguidas: a cópia continua
// de onde parou. Rode uma execução por vez.

import { writeFileSync } from "node:fs";

const ACOES = ["inventariar", "copiar", "relatorio", "reabrir"];

function lerArgumentos(argv) {
  const [acao, ...resto] = argv;
  const opcoes = {};
  for (let i = 0; i < resto.length; i += 2) {
    const chave = resto[i];
    if (!chave?.startsWith("--") || resto[i + 1] === undefined) throw new Error(`Argumento inválido: ${chave}`);
    opcoes[chave.slice(2)] = resto[i + 1];
  }
  if (!ACOES.includes(acao)) throw new Error(`Ação inválida. Use: ${ACOES.join(", ")}.`);
  if (!opcoes.url || !/^https?:\/\//.test(opcoes.url)) throw new Error("Informe --url https://<api>/functions/v1.");
  return { acao, url: opcoes.url.replace(/\/+$/, ""), saida: opcoes.saida };
}

const gb = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;

class ErroDeGateway extends Error {}

async function chamar(url, token, acao) {
  const res = await fetch(`${url}/migrar-storage-r2`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ acao }),
    signal: AbortSignal.timeout(6 * 60 * 1000),
  });
  const corpo = await res.json().catch(() => ({}));
  if ([502, 503, 504].includes(res.status)) throw new ErroDeGateway(`${acao}: HTTP ${res.status}`);
  if (!res.ok) throw new Error(`${acao}: HTTP ${res.status} ${corpo.error ?? ""}`.trim());
  return corpo;
}

function mostrarSituacoes(porSituacao) {
  for (const [situacao, valor] of Object.entries(porSituacao ?? {}).sort()) {
    if (typeof valor === "number") console.log(`  ${situacao.padEnd(15)} ${valor}`);
    else console.log(`  ${situacao.padEnd(15)} ${String(valor.itens).padStart(7)} itens  ${gb(valor.bytes)}`);
  }
}

async function main() {
  const { acao, url, saida } = lerArgumentos(process.argv.slice(2));
  const token = process.env.MIGRACAO_R2_TOKEN?.trim();
  if (!token) throw new Error("Defina MIGRACAO_R2_TOKEN com o token de storage_r2_migracao_config.");

  if (acao === "inventariar") {
    const r = await chamar(url, token, acao);
    console.log("Inventário por situação:");
    mostrarSituacoes(r.por_situacao);
    return;
  }
  if (acao === "reabrir") {
    const r = await chamar(url, token, acao);
    console.log(`Itens com erro de volta à fila: ${r.reabertos}`);
    return;
  }
  if (acao === "relatorio") {
    const r = await chamar(url, token, acao);
    console.log("Situação:");
    mostrarSituacoes(r.por_situacao);
    console.log(`Pendências listadas: ${r.pendencias.length}${r.pendencias.length === 1000 ? " (as primeiras 1000)" : ""}`);
    for (const p of r.pendencias.slice(0, 30)) {
      console.log(`  [${p.situacao}] ${p.bucket}/${p.caminho}${p.ultimo_erro ? ` — ${p.ultimo_erro}` : ""}`);
    }
    if (saida) {
      writeFileSync(saida, JSON.stringify(r, null, 2));
      console.log(`Relatório completo em ${saida}`);
    }
    return;
  }

  // copiar
  const total = { migrado: 0, descartado: 0, erro: 0 };
  let falhasDeGateway = 0;
  for (let rodada = 1; ; rodada++) {
    let r;
    try {
      r = await chamar(url, token, "copiar");
      falhasDeGateway = 0;
    } catch (e) {
      // O Kong cortou a resposta (a cópia continua gravada no item): tenta de novo.
      if (!(e instanceof ErroDeGateway) || ++falhasDeGateway > 3) throw e;
      console.log(`rodada ${rodada}: ${e.message}; tentando de novo em 10 s`);
      await new Promise((ok) => setTimeout(ok, 10_000));
      continue;
    }
    total.migrado += r.migrado;
    total.descartado += r.descartado;
    total.erro += r.erro;
    console.log(
      `rodada ${rodada}: migrados ${r.migrado}, descartados ${r.descartado}, erros ${r.erro}, restantes ${r.restantes}`,
    );
    if (r.restantes === 0) break;
    if (!r.continua && r.migrado + r.descartado + r.erro === 0) {
      console.log("Nenhum avanço nesta rodada; veja o relatório.");
      break;
    }
  }
  console.log(`Total: migrados ${total.migrado}, descartados ${total.descartado}, erros ${total.erro}.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
