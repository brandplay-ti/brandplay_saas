import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnosticarR2, lerEnv } from "./checar-env-r2.mjs";

const R2 = {
  R2_ACCOUNT_ID: "a".repeat(32),
  R2_ACCESS_KEY_ID: "b".repeat(32),
  R2_SECRET_ACCESS_KEY: "c".repeat(64),
  R2_BUCKET: "brandplay-midia-dev",
  R2_ENDPOINT: "",
  R2_PUBLIC_ENDPOINT: "",
  R2_REGION: "",
};

const MINIO = {
  R2_ACCOUNT_ID: "",
  R2_ACCESS_KEY_ID: "brandplay-dev",
  R2_SECRET_ACCESS_KEY: "senha-local-do-minio",
  R2_BUCKET: "brandplay-midia-dev",
  R2_ENDPOINT: "http://minio:9000",
  R2_PUBLIC_ENDPOINT: "http://localhost:9010",
  R2_REGION: "us-east-1",
};

test("lerEnv: a última ocorrência vale, comentários ficam de fora", () => {
  const env = lerEnv("# comentario\nA=1\nB = 2\nA=3\n\n");
  assert.deepEqual(env, { A: "3", B: " 2" });
});

test("R2 bem configurado: sem erro e sem expor a chave", () => {
  const d = diagnosticarR2(R2);
  assert.equal(d.modo, "r2");
  assert.deepEqual(d.erros, []);
  assert.equal(d.endpoint, "https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com");
  assert.ok(!JSON.stringify(d).includes("c".repeat(64)), "o diagnóstico não pode conter o secret");
  assert.ok(!JSON.stringify(d).includes("b".repeat(32)), "nem o access key id");
});

test("MinIO local bem configurado: sem erro", () => {
  const d = diagnosticarR2(MINIO);
  assert.equal(d.modo, "minio");
  assert.deepEqual(d.erros, []);
  assert.equal(d.endpointPublico, "http://localhost:9010");
});

test("armadilha: chaves da Cloudflare com o endereço do MinIO herdado do .env local", () => {
  // O arquivo do R2 só com as 4 chaves, sobre um .env com o MinIO: endpoint continua o do MinIO.
  const combinado = { ...MINIO, R2_ACCOUNT_ID: R2.R2_ACCOUNT_ID, R2_ACCESS_KEY_ID: R2.R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY: R2.R2_SECRET_ACCESS_KEY };
  const d = diagnosticarR2(combinado);
  assert.equal(d.modo, "minio");
  assert.ok(d.erros.some((e) => e.includes("zere R2_ENDPOINT")));
});

test("Token value no lugar do Secret, aspas e campos faltando viram erro", () => {
  assert.ok(diagnosticarR2({ ...R2, R2_SECRET_ACCESS_KEY: "x".repeat(40) }).erros.some((e) => e.includes("Secret Access Key")));
  assert.ok(diagnosticarR2({ ...R2, R2_BUCKET: '"brandplay-midia-dev"' }).erros.some((e) => e.includes("aspas")));
  assert.ok(diagnosticarR2({ ...R2, R2_ACCESS_KEY_ID: "" }).erros.some((e) => e.includes("503")));
  assert.ok(diagnosticarR2({ ...R2, R2_ACCOUNT_ID: "123" }).erros.some((e) => e.includes("Account ID")));
  assert.ok(diagnosticarR2({ ...R2, R2_PUBLIC_ENDPOINT: "http://localhost:9010" }).erros.length > 0);
});
