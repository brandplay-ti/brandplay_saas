// Teste de ponta a ponta da Edge Function `arquivos-r2` (BP-54.10, 0056)
// contra um stack LOCAL: MinIO (`npm run supabase:midia`) ou o bucket de
// desenvolvimento do R2 (docs/runbooks/armazenamento-r2.md). Usa só o seed
// local: cria e apaga o próprio patrocinador e dois usuários de teste.
//
//   node supabase/tools/testar-arquivos-r2.mjs [--env docker/supabase/.env] [--env docker/supabase/.env.r2-dev] [--api http://localhost:8010]
//
// `--env` pode vir mais de uma vez, na mesma ordem do `--env-file` do compose:
// a última ocorrência de cada chave vale.
//
// Nunca rode contra homologação ou produção: o script usa a service role do
// .env local para criar os usuários de teste.
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { lerEnv } from "./checar-env-r2.mjs";

function argumento(nome) {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const arquivosDeEnv = process.argv.flatMap((a, i) => (a === "--env" && process.argv[i + 1] ? [process.argv[i + 1]] : []));
const env = Object.assign(
  {},
  ...(arquivosDeEnv.length > 0 ? arquivosDeEnv : ["docker/supabase/.env"]).map((f) => lerEnv(readFileSync(f, "utf8"))),
);
const API = (argumento("--api") ?? `http://localhost:${env.KONG_HTTP_PORT_HOST || 8010}`).replace(/\/$/, "");
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API)) {
  console.error("Só roda contra o stack local (http://localhost:<porta>).");
  process.exit(2);
}
const ENDPOINT_PUBLICO = new URL(env.R2_PUBLIC_ENDPOINT || env.R2_ENDPOINT || `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`).host;
const ANON = env.ANON_KEY;
const SERVICE = env.SERVICE_ROLE_KEY;

let falhas = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK   " : "FALHA"} ${msg}`);
  if (!cond) falhas++;
};

async function login(email, senha) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: senha }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`login ${email}: ${r.status}`);
  return { token: j.access_token, id: j.user.id };
}

const rest = (token, chave = ANON) => async (metodo, caminho, corpo, prefer = "return=representation") => {
  const r = await fetch(`${API}/rest/v1/${caminho}`, {
    method: metodo,
    headers: { apikey: chave, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: prefer },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null };
};

const fn = (token) => async (corpo) => {
  const r = await fetch(`${API}/functions/v1/arquivos-r2`, {
    method: "POST",
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  return { status: r.status, dados: await r.json().catch(() => null) };
};

const owner = await login("owner@brandplay.local", "brandplay-dev");
const restOwner = rest(owner.token);
const chamar = fn(owner.token);
const servico = rest(SERVICE, SERVICE);

const [membro] = (await restOwner("GET", `organization_members?select=organization_id&user_id=eq.${owner.id}&status=eq.ativo`)).dados;
const org = membro.organization_id;

// Membro de teste com um papel da organização.
const usuariosCriados = [];
async function membroDeTeste(papel) {
  const email = `e2e-${papel}-${randomUUID().slice(0, 8)}@teste.local`;
  const criado = await fetch(`${API}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "senha-e2e-123456", email_confirm: true }),
  }).then((r) => r.json());
  usuariosCriados.push(criado.id);
  await servico("POST", "organization_members", { organization_id: org, user_id: criado.id, role: papel, status: "ativo" }, "return=minimal");
  return fn((await login(email, "senha-e2e-123456")).token);
}

const [patrocinador] = (await restOwner("POST", "sponsors", { organization_id: org, owner_id: owner.id, name: "E2E Arquivos R2" })).dados;
ok(!!patrocinador?.id, "patrocinador de teste criado");

// 1. Criar: organização e caminho do corpo são ignorados.
const criar = await chamar({
  acao: "criar", area: "patrocinadores", recurso_id: patrocinador.id, nome: "Proposta comercial é aqui.pdf",
  mime: "application/pdf", tamanho: 7 * 1024 * 1024, organization_id: "x", object_key: "outra/coisa",
});
ok(criar.status === 200 && criar.dados?.arquivo_id, `criar → ${criar.status}`);
const arquivoId = criar.dados.arquivo_id;
const [arq0] = (await servico("GET", `stored_files?id=eq.${arquivoId}&select=object_key,status,upload_id,organization_id,created_by`)).dados;
ok(arq0.object_key === `${org}/patrocinadores/${patrocinador.id}/${arquivoId}`, "chave é a do banco: organização/área/dono/arquivo");
ok(arq0.organization_id === org && arq0.status === "enviando" && !!arq0.upload_id && arq0.created_by === owner.id, "arquivo enviando, com upload_id e autor do JWT");

// 2. Duas partes (6 MiB + 1 MiB), retomada e conclusão.
const parte1 = randomBytes(6 * 1024 * 1024);
const parte2 = randomBytes(1024 * 1024);
const ass = await chamar({ acao: "assinar_partes", arquivo_id: arquivoId, partes: [1, 2] });
ok(ass.status === 200 && ass.dados.partes.length === 2, `assinar_partes → ${ass.status}`);
ok(new URL(ass.dados.partes[0].url).host === ENDPOINT_PUBLICO, "URL de envio aponta para o endpoint público");
const etags = [];
for (const [i, corpo] of [parte1, parte2].entries()) {
  const r = await fetch(ass.dados.partes[i].url, { method: "PUT", body: corpo });
  etags.push(r.headers.get("etag"));
  ok(r.ok && !!etags[i], `PUT da parte ${i + 1} → ${r.status}`);
}
const lista = await chamar({ acao: "listar_partes", arquivo_id: arquivoId });
ok(lista.status === 200 && lista.dados.partes.map((p) => p.numero).join(",") === "1,2", "listar_partes devolve as 2 partes");
const fim = await chamar({ acao: "concluir", arquivo_id: arquivoId, partes: [{ numero: 2, etag: etags[1] }, { numero: 1, etag: etags[0] }] });
ok(fim.status === 200 && fim.dados.tamanho_bytes === parte1.length + parte2.length, `concluir → ${fim.status}, ${fim.dados?.tamanho_bytes} bytes`);
const [arq1] = (await servico("GET", `stored_files?id=eq.${arquivoId}&select=status,size_bytes,upload_id,completed_at`)).dados;
ok(arq1.status === "enviado" && arq1.size_bytes === 7 * 1024 * 1024 && arq1.upload_id === null && !!arq1.completed_at, "arquivo enviado com o tamanho real");

// 3. Ler e baixar.
const ler = await chamar({ acao: "ler", arquivo_id: arquivoId });
const baixado = Buffer.from(await (await fetch(ler.dados.url)).arrayBuffer());
ok(ler.status === 200 && baixado.equals(Buffer.concat([parte1, parte2])), "ler devolve URL e o conteúdo é o enviado");
const baixar = await chamar({ acao: "ler", arquivo_id: arquivoId, baixar: true });
const disp = (await fetch(baixar.dados.url, { headers: { Range: "bytes=0-0" } })).headers.get("content-disposition") ?? "";
ok(/attachment/.test(disp) && /Proposta%20comercial%20%C3%A9%20aqui\.pdf/.test(disp), `baixar com nome do arquivo (${disp})`);

// 3b. Ler em lote (BP-54.11): só os visíveis e enviados, numa chamada.
const lote = await chamar({ acao: "ler_varios", arquivo_ids: [arquivoId, randomUUID()] });
ok(lote.status === 200 && Object.keys(lote.dados.urls).join() === arquivoId, `ler_varios devolve só o arquivo existente → ${lote.status}`);
const doLote = Buffer.from(await (await fetch(lote.dados.urls[arquivoId])).arrayBuffer());
ok(doLote.equals(Buffer.concat([parte1, parte2])), "URL do lote baixa o conteúdo enviado");

// 4. Envio concluído não assina mais partes.
ok((await chamar({ acao: "assinar_partes", arquivo_id: arquivoId, partes: [1] })).status === 409, "arquivo enviado: assinar_partes → 409");

// 5. Limite pelo tamanho real: declarou 1 byte, enviou 6 MiB num logo (limite 5 MB).
const logo = await chamar({ acao: "criar", area: "marca", recurso_id: org, nome: "logo.png", mime: "image/png", tamanho: 1 });
ok(logo.status === 200, `criar logo da marca (owner) → ${logo.status}`);
const assLogo = await chamar({ acao: "assinar_partes", arquivo_id: logo.dados.arquivo_id, partes: [1] });
const putLogo = await fetch(assLogo.dados.partes[0].url, { method: "PUT", body: randomBytes(6 * 1024 * 1024) });
const fimLogo = await chamar({ acao: "concluir", arquivo_id: logo.dados.arquivo_id, partes: [{ numero: 1, etag: putLogo.headers.get("etag") }] });
ok(fimLogo.status === 413, `logo acima do limite real → ${fimLogo.status}`);
const [arqLogo] = (await servico("GET", `stored_files?id=eq.${logo.dados.arquivo_id}&select=status,size_bytes`)).dados;
ok(arqLogo.status === "erro" && arqLogo.size_bytes === null, "logo grande fica com erro e sem tamanho");
ok((await chamar({ acao: "ler", arquivo_id: logo.dados.arquivo_id })).status === 404, "logo recusado não tem URL de leitura");
ok((await chamar({ acao: "criar", area: "marca", recurso_id: org, nome: "x.pdf", mime: "application/pdf", tamanho: 1 })).status === 400, "marca com PDF → 400");
ok((await chamar({ acao: "criar", area: "marca", recurso_id: org, nome: "x.png", mime: "image/png", tamanho: 6_000_000 })).status === 400, "marca com tamanho declarado acima do limite → 400");

// 6. Abortar.
const outro = await chamar({ acao: "criar", area: "patrocinadores", recurso_id: patrocinador.id, nome: "rascunho.docx", tamanho: 10 });
ok((await chamar({ acao: "abortar", arquivo_id: outro.dados.arquivo_id })).status === 200, "abortar → 200");
ok((await chamar({ acao: "assinar_partes", arquivo_id: outro.dados.arquivo_id, partes: [1] })).status === 409, "envio abortado não assina mais partes");

// 7. Não membro: não lê, não cria, não sabe se existe.
const intruso = fn((await login("superadmin@brandplay.local", "brandplay-dev")).token);
ok((await intruso({ acao: "ler", arquivo_id: arquivoId })).status === 404, "não membro: ler → 404");
ok((await intruso({ acao: "excluir", arquivo_id: arquivoId })).status === 404, "não membro: excluir → 404");
ok((await intruso({ acao: "criar", area: "patrocinadores", recurso_id: patrocinador.id, nome: "x", tamanho: 1 })).status === 403, "não membro: criar → 403");
const loteIntruso = await intruso({ acao: "ler_varios", arquivo_ids: [arquivoId] });
ok(loteIntruso.status === 200 && Object.keys(loteIntruso.dados.urls).length === 0, "não membro: ler_varios sem nenhuma URL");

// 8. Financeiro (crm só leitura): lê o arquivo do patrocinador, não envia nem apaga.
const fin = await membroDeTeste("financeiro");
ok((await fin({ acao: "ler", arquivo_id: arquivoId })).status === 200, "financeiro: ler → 200");
ok((await fin({ acao: "criar", area: "patrocinadores", recurso_id: patrocinador.id, nome: "x", tamanho: 1 })).status === 403, "financeiro: criar → 403");
ok((await fin({ acao: "excluir", arquivo_id: arquivoId })).status === 403, "financeiro: excluir → 403");

// 9. Comercial: envia para o patrocinador, mas não troca o logo da organização.
const com = await membroDeTeste("comercial");
const doComercial = await com({ acao: "criar", area: "patrocinadores", recurso_id: patrocinador.id, nome: "ata.txt", mime: "text/plain", tamanho: 3 });
ok(doComercial.status === 200, `comercial: criar no patrocinador → ${doComercial.status}`);
ok((await com({ acao: "criar", area: "marca", recurso_id: org, nome: "logo.png", mime: "image/png", tamanho: 1 })).status === 403, "comercial: criar na marca → 403");

// 9b. Referência na linha (0059, BP-54.11): o documento do patrocinador aponta
// para o arquivo; apagar o documento apaga o arquivo.
const ref = `r2:${doComercial.dados.arquivo_id}`;
const doc = await restOwner("POST", "sponsor_documents", {
  organization_id: org, sponsor_id: patrocinador.id, title: "Ata", file_name: "ata.txt", file_path: ref,
});
ok(doc.status === 201, `documento com referência r2: → ${doc.status}`);
const [outroPatrocinador] = (await restOwner("POST", "sponsors", { organization_id: org, owner_id: owner.id, name: "E2E Outro" })).dados;
const errado = await restOwner("POST", "sponsor_documents", {
  organization_id: org, sponsor_id: outroPatrocinador.id, title: "X", file_name: "x.txt", file_path: ref,
});
ok(errado.status === 409, `documento de outro patrocinador com o mesmo arquivo → ${errado.status}`);
await restOwner("DELETE", `sponsor_documents?id=eq.${doc.dados[0].id}`, null, "return=minimal");
const aposApagar = (await servico("GET", `stored_files?id=eq.${doComercial.dados.arquivo_id}&select=id`)).dados;
ok(aposApagar.length === 0, "apagar o documento apaga o arquivo referenciado");
await restOwner("DELETE", `sponsors?id=eq.${outroPatrocinador.id}`, null, "return=minimal");

// 10. Excluir: some do banco e a chave vai para a fila de órfãos.
ok((await chamar({ acao: "excluir", arquivo_id: arquivoId })).status === 200, "owner: excluir → 200");
ok((await chamar({ acao: "ler", arquivo_id: arquivoId })).status === 404, "arquivo excluído: ler → 404");
const fila = (await servico("GET", `r2_orphan_objects?object_key=eq.${encodeURIComponent(arq0.object_key)}&select=purged_at,size_bytes`)).dados;
ok(fila.length === 1 && fila[0].purged_at === null && fila[0].size_bytes === 7 * 1024 * 1024, "chave do excluído na fila de órfãos");

// 11. Sem login e pedido inválido.
const semLogin = await fetch(`${API}/functions/v1/arquivos-r2`, { method: "POST", headers: { apikey: ANON }, body: "{}" });
ok(semLogin.status === 401, `sem login → ${semLogin.status}`);
ok((await chamar({ acao: "apagar_tudo" })).status === 400, "ação desconhecida → 400");
ok((await chamar({ acao: "criar", area: "fotos", recurso_id: org, nome: "x", tamanho: 1 })).status === 400, "área desconhecida → 400");

// Limpeza: apagar o patrocinador apaga os arquivos dele (gatilho da 0056).
await restOwner("DELETE", `sponsors?id=eq.${patrocinador.id}`, null, "return=minimal");
const restantes = (await servico("GET", `stored_files?resource_id=eq.${patrocinador.id}&select=id`)).dados;
ok(restantes.length === 0, "apagar o patrocinador apaga os arquivos dele");
await servico("DELETE", `stored_files?id=eq.${logo.dados.arquivo_id}`, null, "return=minimal");
for (const id of usuariosCriados) {
  await fetch(`${API}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
}

console.log(falhas === 0 ? "\nTUDO OK" : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
