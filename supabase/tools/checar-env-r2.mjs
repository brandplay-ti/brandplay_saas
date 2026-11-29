// Confere as variáveis do armazenamento de mídia (BP-7, docs/runbooks/armazenamento-r2.md)
// SEM mostrar nenhum valor secreto. Lê os arquivos na ordem dada, como o
// `docker compose --env-file a --env-file b`: a última ocorrência de cada
// chave vale.
//
//   node supabase/tools/checar-env-r2.mjs [--env docker/supabase/.env] [--env docker/supabase/.env.r2-dev]
//
// Sem --env, lê `docker/supabase/.env` e, se existir, `docker/supabase/.env.r2-dev`.
// Sai com código 1 quando há erro (a `midia-r2` não vai assinar como esperado).
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/** Lê um `.env` simples: `CHAVE=valor`, comentários e linhas em branco ignorados. */
export function lerEnv(texto) {
  const env = {};
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Za-z0-9_]+)\s*=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

/**
 * Diagnóstico das variáveis R2_* já combinadas. Nunca devolve um valor
 * secreto: só o nome do bucket e, no MinIO, o endereço local.
 */
export function diagnosticarR2(env) {
  const erros = [];
  const avisos = [];
  const v = (k) => (env[k] ?? "").trim();
  const bruto = (k) => env[k] ?? "";
  for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT", "R2_PUBLIC_ENDPOINT", "R2_REGION"]) {
    if (bruto(k) !== v(k)) avisos.push(`${k} tem espaço no começo ou no fim (a função ignora, mas confira a cópia).`);
    if (/^["'].*["']$/.test(v(k))) erros.push(`${k} está entre aspas: tire as aspas.`);
  }

  const endpoint = v("R2_ENDPOINT");
  const modo = endpoint ? "minio" : "r2";
  const chaveDeR2 = HEX32.test(v("R2_ACCESS_KEY_ID")) && HEX64.test(v("R2_SECRET_ACCESS_KEY"));

  if (!v("R2_ACCESS_KEY_ID") || !v("R2_SECRET_ACCESS_KEY") || !v("R2_BUCKET")) {
    erros.push("Falta R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY ou R2_BUCKET: a midia-r2 responde 503 (armazenamento não configurado).");
  }
  if (!BUCKET.test(v("R2_BUCKET"))) erros.push("R2_BUCKET fora do formato de nome de bucket (minúsculas, números e hífen).");

  if (modo === "r2") {
    if (!HEX32.test(v("R2_ACCOUNT_ID"))) erros.push("R2_ACCOUNT_ID deve ter 32 caracteres hexadecimais (Account ID da página do R2).");
    if (v("R2_ACCESS_KEY_ID") && !HEX32.test(v("R2_ACCESS_KEY_ID"))) erros.push("R2_ACCESS_KEY_ID deve ter 32 caracteres hexadecimais (Access Key ID do token).");
    if (v("R2_SECRET_ACCESS_KEY") && !HEX64.test(v("R2_SECRET_ACCESS_KEY"))) {
      erros.push("R2_SECRET_ACCESS_KEY deve ter 64 caracteres hexadecimais (Secret Access Key, não o Token value).");
    }
    if (v("R2_PUBLIC_ENDPOINT")) erros.push("R2_PUBLIC_ENDPOINT preenchido sem R2_ENDPOINT: deixe vazio no R2.");
    if (v("R2_REGION") && v("R2_REGION") !== "auto") avisos.push("R2_REGION diferente de vazio/auto: no R2 a região é `auto`.");
  } else {
    // A armadilha: chaves da Cloudflare com o endereço do MinIO herdado do .env local.
    if (chaveDeR2 || HEX32.test(v("R2_ACCOUNT_ID"))) {
      erros.push(
        "R2_ENDPOINT aponta para o MinIO, mas as chaves são da Cloudflare: zere R2_ENDPOINT, R2_PUBLIC_ENDPOINT e R2_REGION no arquivo do R2.",
      );
    }
    if (!v("R2_PUBLIC_ENDPOINT")) avisos.push("MinIO sem R2_PUBLIC_ENDPOINT: o navegador não alcança o endereço interno do compose.");
  }

  return {
    modo,
    bucket: v("R2_BUCKET") || null,
    endpoint: modo === "r2" ? "https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com" : endpoint,
    endpointPublico: modo === "r2" ? "o mesmo" : v("R2_PUBLIC_ENDPOINT") || null,
    erros,
    avisos,
  };
}

function argumentos(nome) {
  const lista = [];
  process.argv.forEach((a, i) => {
    if (a === nome && process.argv[i + 1]) lista.push(process.argv[i + 1]);
  });
  return lista;
}

function ignoradoPeloGit(caminho) {
  try {
    execFileSync("git", ["check-ignore", "-q", caminho], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pedidos = argumentos("--env");
  const arquivos = pedidos.length > 0 ? pedidos : ["docker/supabase/.env", "docker/supabase/.env.r2-dev"].filter((f) => existsSync(f));
  if (arquivos.length === 0) {
    console.error("Nenhum arquivo .env encontrado. Passe --env <arquivo>.");
    process.exit(2);
  }
  const env = {};
  for (const f of arquivos) {
    if (!existsSync(f)) {
      console.error(`Arquivo não encontrado: ${f}`);
      process.exit(2);
    }
    Object.assign(env, lerEnv(readFileSync(f, "utf8")));
    console.log(`lido: ${f}${ignoradoPeloGit(f) ? "" : "   ⚠ NÃO está no .gitignore: não commite este arquivo"}`);
  }
  const d = diagnosticarR2(env);
  console.log(`modo: ${d.modo === "r2" ? "Cloudflare R2" : "MinIO local"}`);
  console.log(`bucket: ${d.bucket ?? "(vazio)"}`);
  console.log(`endpoint: ${d.endpoint}`);
  console.log(`endpoint público (URLs do navegador): ${d.endpointPublico ?? "(vazio)"}`);
  for (const a of d.avisos) console.log(`AVISO ${a}`);
  for (const e of d.erros) console.log(`ERRO  ${e}`);
  console.log(d.erros.length === 0 ? "ok: as variáveis estão no formato esperado (valores não exibidos)." : `${d.erros.length} erro(s).`);
  process.exit(d.erros.length === 0 ? 0 : 1);
}
