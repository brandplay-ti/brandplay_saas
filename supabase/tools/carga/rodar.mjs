#!/usr/bin/env node
// Teste de carga do stack LOCAL do BrandPlay, com os containers presos a 2 CPUs
// para aproximar uma VPS Hostinger KVM 2 (2 vCPU / 8 GB).
//
//   node supabase/tools/carga/rodar.mjs            roda o teste (~8 min)
//   node supabase/tools/carga/rodar.mjs --limpar   apaga usuarios e dados de carga
//
// Opcoes: --orgs=20 --estagios=25,50,100,200,400,800 --duracao=45 --pensar=10
//         --slo=1500 --cpus=2 --sem-docker
//
// So fala com localhost e com o Docker local. Sem dependencias: Node 22+.
// Os dados criados sao marcados (carga-NN@brandplay.local / "CARGA NN").

import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '../../..');

// ─── Configuracao ────────────────────────────────────────────────────
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=');
    return [k, v.length ? v.join('=') : true];
  }),
);
const cfg = {
  env: args.env ? resolve(String(args.env)) : resolve(RAIZ, 'docker/supabase/.env'),
  orgs: Number(args.orgs ?? 20),
  estagios: String(args.estagios ?? '25,50,100,200,400,800').split(',').map(Number),
  duracao: Number(args.duracao ?? 45), // segundos medidos por estagio
  aquecimento: Number(args.aquecimento ?? 10), // segundos descartados no inicio de cada estagio
  pensar: Number(args.pensar ?? 10), // media de segundos entre uma tela e a proxima
  slo: Number(args.slo ?? 1500), // p95 aceitavel para carregar uma tela (ms)
  cpus: Number(args.cpus ?? 2),
  semDocker: Boolean(args['sem-docker']),
  limpar: Boolean(args.limpar),
  // Volume POR organizacao. As telas nao paginam: o tamanho disto e o tamanho da resposta.
  vol: { props: 5, ativos: 20, patrocinadores: 150, oportunidades: 400, contratos: 120, parcelas: 6, entregas: 600, propostas: 150 },
};
const SENHA = 'carga-brandplay-local';
const EMAIL = (i) => `carga-${String(i).padStart(2, '0')}@brandplay.local`;

function lerEnv(caminho) {
  const out = {};
  for (const linha of readFileSync(caminho, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
const env = lerEnv(cfg.env);
const API = String(args.api ?? `http://127.0.0.1:${env.KONG_HTTP_PORT_HOST || 8000}`);
if (!['127.0.0.1', 'localhost'].includes(new URL(API).hostname)) {
  console.error('Recusado: este teste so roda contra o Supabase local.');
  process.exit(1);
}
const PROJETO = env.COMPOSE_PROJECT_NAME || 'brandplay-supabase';
const ANON = env.ANON_KEY;
const SERVICE = env.SERVICE_ROLE_KEY;
if (!ANON || !SERVICE) {
  console.error(`ANON_KEY/SERVICE_ROLE_KEY ausentes em ${cfg.env}`);
  process.exit(1);
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ─── Docker ──────────────────────────────────────────────────────────
function docker(a, input) {
  const r = spawnSync('docker', a, { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`docker nao executou: ${r.error.message}`);
  return r;
}
function containers() {
  const r = docker(['ps', '--filter', `label=com.docker.compose.project=${PROJETO}`, '--format', '{{.ID}}\t{{.Names}}\t{{.Label "com.docker.compose.service"}}']);
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => {
    const [id, nome, servico] = l.split('\t');
    return { id, nome, servico };
  });
}
function psql(cts, sql) {
  const db = cts.find((c) => c.servico === 'db');
  if (!db) throw new Error('container do banco (servico "db") nao encontrado. Rode: npm run supabase:up');
  const r = docker(['exec', '-i', db.id, 'psql', '-v', 'ON_ERROR_STOP=1', '-q', '-At', '-U', 'supabase_admin', '-d', 'postgres'], sql);
  if (r.status !== 0) throw new Error(`psql falhou:\n${r.stderr || r.stdout}`);
  return r.stdout.trim();
}
function prender(cts, conjunto) {
  const r = docker(['update', '--cpuset-cpus', conjunto, ...cts.map((c) => c.id)]);
  if (r.status !== 0) throw new Error(`docker update falhou: ${r.stderr}`);
}
const paraMiB = (s) => {
  const m = String(s).trim().match(/^([\d.]+)\s*([KMG]i?B|B)/i);
  if (!m) return 0;
  const u = m[2].toUpperCase()[0];
  return Number(m[1]) * (u === 'G' ? 1024 : u === 'M' ? 1 : u === 'K' ? 1 / 1024 : 1 / 1048576);
};
function amostraStats(cts) {
  return new Promise((ok) => {
    const p = spawn('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}', ...cts.map((c) => c.id)]);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => ok(null));
    p.on('close', () => {
      const s = {};
      for (const l of out.trim().split('\n').filter(Boolean)) {
        const [nome, cpu, mem] = l.split('\t');
        const c = cts.find((x) => x.nome === nome);
        s[c ? c.servico : nome] = { cpu: parseFloat(cpu) || 0, mem: paraMiB(mem.split('/')[0]) };
      }
      ok(s);
    });
  });
}

// ─── SQL de dados ────────────────────────────────────────────────────
const ORGS_SQL = `select distinct on (om.organization_id) om.organization_id as id, om.user_id as dono
  from public.organization_members om join auth.users u on u.id = om.user_id
 where u.email like 'carga-%@brandplay.local' and om.status = 'ativo'
 order by om.organization_id`;
const TABELAS = ['opportunity_activities', 'installments', 'deliveries', 'proposals', 'contracts', 'opportunities', 'sponsor_crm_profiles', 'sponsors', 'assets', 'sports_properties'];
const sqlApagarDados = () => `begin;
create temp table _co on commit drop as select id from (${ORGS_SQL}) x;
${TABELAS.map((t) => `delete from public.${t} where organization_id in (select id from _co);`).join('\n')}
commit;`;
const sqlApagarTudo = () => `${sqlApagarDados()}
begin;
create temp table _cu on commit drop as select id from auth.users where email like 'carga-%@brandplay.local';
create temp table _co on commit drop as select distinct organization_id as id from public.organization_members where user_id in (select id from _cu);
delete from public.organizations where id in (select id from _co);
delete from public.organization_members where user_id in (select id from _cu);
delete from public.profiles where id in (select id from _cu);
delete from auth.users where id in (select id from _cu);
commit;`;
// Insercao com gatilhos desligados (session_replication_role = replica): volume
// previsivel, sem limite de plano e sem automacoes de jornada disparando.
const sqlSemear = (v) => `begin;
set local session_replication_role = replica;
do $carga$
declare
  o record; props uuid[]; spons uuid[]; opps uuid[]; conts uuid[];
  txt text := repeat('Registro gerado pelo teste de carga. ', 6);
begin
  for o in ${ORGS_SQL} loop
    with i as (insert into public.sports_properties (organization_id, owner_id, name, category, audience_estimate)
      select o.id, o.dono, 'Propriedade ' || g, 'futebol', 10000 * g from generate_series(1, ${v.props}) g returning id)
    select array_agg(id) into props from i;

    insert into public.assets (organization_id, owner_id, name, category)
      select o.id, o.dono, 'Ativo ' || g, 'placa' from generate_series(1, ${v.ativos}) g;

    with i as (insert into public.sponsors (organization_id, owner_id, name, segment, lifecycle)
      select o.id, o.dono, 'Patrocinador ' || g, 'varejo',
             (array['prospect','em_abordagem','qualificado','em_negociacao','cliente_ativo'])[1 + g % 5]::public.sponsor_lifecycle
        from generate_series(1, ${v.patrocinadores}) g returning id)
    select array_agg(id) into spons from i;

    insert into public.sponsor_crm_profiles (organization_id, owner_id, sponsor_id, segment)
      select o.id, o.dono, s, 'varejo' from unnest(spons) s;

    with i as (insert into public.opportunities (organization_id, owner_id, sponsor_id, property_id, brand, stage, value, position, notes)
      select o.id, o.dono, spons[1 + g % ${v.patrocinadores}], props[1 + g % ${v.props}], 'Marca ' || g,
             (array['prospect','reuniao','proposta_enviada','negociacao','fechado','perdido'])[1 + g % 6]::public.opportunity_stage,
             5000 + (g % 50) * 1000, g, txt
        from generate_series(1, ${v.oportunidades}) g returning id)
    select array_agg(id) into opps from i;

    insert into public.opportunity_activities (organization_id, owner_id, opportunity_id, title, due_date)
      select o.id, o.dono, x, 'Retornar contato', now() + interval '7 days' from unnest(opps) x;

    with i as (insert into public.contracts (organization_id, owner_id, sponsor_id, property_id, title, brand, status, total_value, start_date, end_date, notes)
      select o.id, o.dono, spons[1 + g % ${v.patrocinadores}], props[1 + g % ${v.props}], 'Contrato ' || g, 'Marca ' || g,
             (array['rascunho','em_assinatura','ativo','ativo','ativo','encerrado'])[1 + g % 6]::public.contract_status,
             60000 + (g % 20) * 6000, current_date - (g % 300), current_date + (g % 400), txt
        from generate_series(1, ${v.contratos}) g returning id)
    select array_agg(id) into conts from i;

    insert into public.installments (organization_id, owner_id, contract_id, sponsor_id, installment_number, total_installments, amount, due_date, status)
      select o.id, o.dono, c.id, spons[(1 + c.idx % ${v.patrocinadores})::int], n, ${v.parcelas}, 10000,
             current_date - 90 + n * 30 + (c.idx % 28)::int,
             (case when current_date - 90 + n * 30 + (c.idx % 28)::int < current_date then 'pago' else 'pendente' end)::public.installment_status
        from unnest(conts) with ordinality as c(id, idx), generate_series(1, ${v.parcelas}) n;

    insert into public.deliveries (organization_id, owner_id, contract_id, sponsor_id, property_id, title, brand, status, due_date, description)
      select o.id, o.dono, conts[1 + g % ${v.contratos}], spons[1 + g % ${v.patrocinadores}], props[1 + g % ${v.props}],
             'Entrega ' || g, 'Marca ' || g,
             (array['pendente','em_producao','entregue','aprovada','atrasada'])[1 + g % 5]::public.delivery_status,
             current_date - 60 + (g % 180), txt
        from generate_series(1, ${v.entregas}) g;

    insert into public.proposals (organization_id, owner_id, sponsor_id, property_id, title, brand, status, total_value, sent_at)
      select o.id, o.dono, spons[1 + g % ${v.patrocinadores}], props[1 + g % ${v.props}], 'Proposta ' || g, 'Marca ' || g,
             (array['rascunho','enviada','aceita','recusada','expirada'])[1 + g % 5]::public.proposal_status,
             40000 + (g % 30) * 2000, now() - (g % 40) * interval '1 day'
        from generate_series(1, ${v.propostas}) g;
  end loop;
end
$carga$;
commit;
analyze public.sports_properties, public.assets, public.sponsors, public.sponsor_crm_profiles, public.opportunities,
        public.opportunity_activities, public.contracts, public.installments, public.deliveries, public.proposals;`;

// ─── HTTP ────────────────────────────────────────────────────────────
async function json(caminho, { metodo = 'GET', chave = ANON, token = chave, corpo } = {}) {
  const res = await fetch(API + caminho, {
    method: metodo,
    headers: { apikey: chave, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const texto = await res.text();
  let dado = null;
  try { dado = texto ? JSON.parse(texto) : null; } catch { dado = texto; }
  return { status: res.status, dado, res };
}

async function prepararSessoes() {
  const sessoes = [];
  for (let i = 1; i <= cfg.orgs; i++) {
    const email = EMAIL(i);
    const criado = await json('/auth/v1/admin/users', { metodo: 'POST', chave: SERVICE, corpo: { email, password: SENHA, email_confirm: true, user_metadata: { full_name: `Usuario de Carga ${i}` } } });
    if (criado.status >= 400 && criado.status !== 422) throw new Error(`criar usuario ${email}: HTTP ${criado.status} ${JSON.stringify(criado.dado)}`);
    let login;
    for (let t = 0; t < 4; t++) {
      login = await json('/auth/v1/token?grant_type=password', { metodo: 'POST', corpo: { email, password: SENHA } });
      if (login.status !== 429) break;
      log('login limitado pelo GoTrue (429), aguardando 20s...');
      await dormir(20000);
    }
    if (login.status !== 200) throw new Error(`login ${email}: HTTP ${login.status} ${JSON.stringify(login.dado)}`);
    const token = login.dado.access_token;
    const user = login.dado.user.id;
    const membros = async () => (await json(`/rest/v1/organization_members?select=organization_id&user_id=eq.${user}&status=eq.ativo`, { token })).dado;
    let m = await membros();
    if (!Array.isArray(m) || m.length === 0) {
      const org = await json('/rest/v1/rpc/create_organization_with_owner', { metodo: 'POST', chave: SERVICE, corpo: { _owner_id: user, _name: `CARGA ${String(i).padStart(2, '0')}`, _cnpj: null, _client_type: 'agencia' } });
      if (org.status >= 400) throw new Error(`criar organizacao de ${email}: HTTP ${org.status} ${JSON.stringify(org.dado)}`);
      m = await membros();
    }
    if (!Array.isArray(m) || m.length === 0) throw new Error(`usuario ${email} ficou sem organizacao visivel`);
    sessoes.push({ email, token, user, org: m[0].organization_id, opps: [], headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
    if (i % 5 === 0) log(`  ${i}/${cfg.orgs} usuarios prontos`);
  }
  return sessoes;
}

// ─── Telas: as mesmas consultas que o portal dispara ao abrir cada uma ──
const HEAD = { metodo: 'HEAD', headers: { Prefer: 'count=exact' } };
const doisMesesAtras = () => { const d = new Date(); d.setMonth(d.getMonth() - 2); return d.toISOString().slice(0, 10); };
const ESTAGIOS_LIVRES = ['prospect', 'reuniao', 'negociacao'];
const TELAS = {
  Dashboard: (s) => [
    { nome: 'dash:preferencias', caminho: `/rest/v1/user_dashboard_preferences?select=widgets&user_id=eq.${s.user}&organization_id=eq.${s.org}` },
    ...['sports_properties', 'assets', 'sponsors', 'proposals', 'contracts', 'opportunities'].map((t) => ({ nome: `dash:contar ${t}`, caminho: `/rest/v1/${t}?select=id&organization_id=eq.${s.org}`, ...HEAD })),
    { nome: 'dash:parcelas', caminho: `/rest/v1/installments?select=amount,paid_amount,due_date,status&organization_id=eq.${s.org}&due_date=gte.${doisMesesAtras()}` },
    { nome: 'dash:funil', caminho: `/rest/v1/opportunities?select=stage,value&organization_id=eq.${s.org}` },
    { nome: 'dash:contratos ativos', caminho: `/rest/v1/contracts?select=id,title,brand,end_date,total_value,status&organization_id=eq.${s.org}&status=eq.ativo` },
    { nome: 'dash:entregas abertas', caminho: `/rest/v1/deliveries?select=id,title,brand,status,due_date&organization_id=eq.${s.org}&status=neq.entregue&status=neq.aprovada` },
    { nome: 'dash:propostas recentes', caminho: `/rest/v1/proposals?select=id,title,brand,total_value,status,created_at&organization_id=eq.${s.org}&order=created_at.desc&limit=5` },
    { nome: 'dash:patrocinadores recentes', caminho: `/rest/v1/sponsors?select=name,sponsor_crm_profiles(score)&organization_id=eq.${s.org}&order=updated_at.desc&limit=5` },
  ],
  Pipeline: (s) => [
    { nome: 'pipe:oportunidades *', caminho: `/rest/v1/opportunities?select=*&organization_id=eq.${s.org}&order=position` },
    { nome: 'pipe:funis', caminho: `/rest/v1/pipeline_funnels?select=id,name,description,position,is_default,is_active&organization_id=eq.${s.org}&is_active=eq.true&order=position,name` },
    { nome: 'pipe:slas', caminho: `/rest/v1/pipeline_stage_slas?select=id,organization_id,pipeline_funnel_id,stage,sla_days,is_active&organization_id=eq.${s.org}` },
    { nome: 'pipe:propriedades', caminho: `/rest/v1/sports_properties?select=id,name,category,audience_estimate&organization_id=eq.${s.org}&order=name` },
    { nome: 'pipe:patrocinadores+crm', caminho: `/rest/v1/sponsors?select=id,name,sponsor_crm_profiles(score,last_contact_at,segment,tags)&organization_id=eq.${s.org}&order=name` },
    { nome: 'pipe:perfis', caminho: `/rest/v1/profiles?select=id,full_name,company` },
    { nome: 'pipe:atividades', caminho: `/rest/v1/opportunity_activities?select=id,opportunity_id,owner_id,title,status,due_date,created_at&organization_id=eq.${s.org}` },
    { nome: 'pipe:propostas enviadas', caminho: `/rest/v1/proposals?select=id,title,brand,total_value,status,sent_at,updated_at&organization_id=eq.${s.org}&status=eq.enviada` },
    { nome: 'pipe:auditoria', caminho: `/rest/v1/opportunity_audit_logs?select=opportunity_id,event_type,from_stage,to_stage&organization_id=eq.${s.org}&event_type=eq.stage_changed` },
    { nome: 'pipe:probabilidades', caminho: `/rest/v1/user_stage_probabilities?select=stage,probability&user_id=eq.${s.user}&organization_id=eq.${s.org}` },
  ],
  Contratos: (s) => [
    { nome: 'cont:contratos *', caminho: `/rest/v1/contracts?select=*&organization_id=eq.${s.org}&order=created_at.desc` },
    { nome: 'cont:propriedades', caminho: `/rest/v1/sports_properties?select=id,name&organization_id=eq.${s.org}&order=name` },
    { nome: 'cont:oportunidades', caminho: `/rest/v1/opportunities?select=id,brand&organization_id=eq.${s.org}&order=brand` },
  ],
  Patrocinadores: (s) => [
    { nome: 'patr:patrocinadores', caminho: `/rest/v1/sponsors?select=id,name,trade_name,segment,logo_path,website,lifecycle,priority,health,account_owner_id,last_contact_at,next_action,next_action_at,archived_at,tags&organization_id=eq.${s.org}&order=name` },
    { nome: 'patr:oportunidades', caminho: `/rest/v1/opportunities?select=id,sponsor_id,stage,value&organization_id=eq.${s.org}&sponsor_id=not.is.null` },
    { nome: 'patr:contratos', caminho: `/rest/v1/contracts?select=id,sponsor_id,status,total_value&organization_id=eq.${s.org}&sponsor_id=not.is.null` },
    { nome: 'patr:parcelas', caminho: `/rest/v1/installments?select=id,sponsor_id,status&organization_id=eq.${s.org}&sponsor_id=not.is.null` },
    { nome: 'patr:entregas', caminho: `/rest/v1/deliveries?select=id,sponsor_id,status,due_date&organization_id=eq.${s.org}&sponsor_id=not.is.null` },
    { nome: 'patr:membros', caminho: `/rest/v1/organization_members?select=user_id&organization_id=eq.${s.org}&status=eq.ativo` },
  ],
  Entregas: (s) => [
    { nome: 'entr:entregas *', caminho: `/rest/v1/deliveries?select=*&organization_id=eq.${s.org}&order=created_at.desc` },
    { nome: 'entr:propriedades', caminho: `/rest/v1/sports_properties?select=id,name&organization_id=eq.${s.org}&order=name` },
    { nome: 'entr:oportunidades', caminho: `/rest/v1/opportunities?select=id,brand&organization_id=eq.${s.org}&order=brand` },
  ],
  Financeiro: (s) => [
    { nome: 'fin:marcar atrasadas (rpc)', caminho: `/rest/v1/rpc/mark_overdue_installments`, metodo: 'POST', corpo: { _owner: s.user } },
    { nome: 'fin:parcelas+contrato', caminho: `/rest/v1/installments?select=*,contracts!inner(title,brand,contract_number)&organization_id=eq.${s.org}&order=due_date.asc` },
  ],
};
const PESOS = { Dashboard: 25, Pipeline: 25, Contratos: 15, Patrocinadores: 15, Entregas: 10, Financeiro: 10 };
const moverOportunidade = (s) => ({
  nome: 'pipe:mover oportunidade (PATCH)',
  caminho: `/rest/v1/opportunities?id=eq.${s.opps[Math.floor(Math.random() * s.opps.length)]}&organization_id=eq.${s.org}`,
  metodo: 'PATCH',
  headers: { Prefer: 'return=minimal' },
  corpo: { stage: ESTAGIOS_LIVRES[Math.floor(Math.random() * 3)], lost_reason: null, lost_comment: null, lost_competitor: null, lost_value: null },
});

// ─── Motor de carga ──────────────────────────────────────────────────
const estado = { alvo: 0, rodando: true, coletor: null, ignorar: new Set(), escrita: true };
const novoColetor = () => ({ telas: [], telasFalhas: 0, reqs: [], porNome: new Map(), erros: 0, status: new Map(), bytes: 0 });

async function requisicao(s, r) {
  const t0 = performance.now();
  let status = 0, bytes = 0;
  try {
    const res = await fetch(API + r.caminho, {
      method: r.metodo || 'GET',
      headers: { ...s.headers, ...(r.corpo ? { 'Content-Type': 'application/json' } : {}), ...(r.headers || {}) },
      body: r.corpo ? JSON.stringify(r.corpo) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    status = res.status;
    bytes = (await res.arrayBuffer()).byteLength;
  } catch (e) {
    status = e?.name === 'TimeoutError' ? 'timeout' : 'rede';
  }
  const ms = performance.now() - t0;
  const ok = typeof status === 'number' && status < 400;
  const c = estado.coletor;
  if (c) {
    c.reqs.push(ms);
    c.bytes += bytes;
    if (!c.porNome.has(r.nome)) c.porNome.set(r.nome, []);
    c.porNome.get(r.nome).push(ms);
    if (!ok) { c.erros++; c.status.set(`${r.nome} -> ${status}`, (c.status.get(`${r.nome} -> ${status}`) || 0) + 1); }
  }
  return { ok, ms, status, bytes, nome: r.nome };
}
async function abrirTela(s, nome) {
  const reqs = TELAS[nome](s).filter((r) => !estado.ignorar.has(r.nome));
  const t0 = performance.now();
  const rs = await Promise.all(reqs.map((r) => requisicao(s, r)));
  const ms = performance.now() - t0;
  const c = estado.coletor;
  if (c) { c.telas.push(ms); if (rs.some((x) => !x.ok)) c.telasFalhas++; }
  return rs;
}
function sortearTela() {
  let x = Math.random() * Object.values(PESOS).reduce((a, b) => a + b, 0);
  for (const [nome, p] of Object.entries(PESOS)) { if ((x -= p) < 0) return nome; }
  return 'Dashboard';
}
async function usuarioVirtual(i, sessoes) {
  const s = sessoes[i % sessoes.length];
  await dormir(Math.random() * Math.min(cfg.pensar, cfg.aquecimento) * 1000);
  while (estado.rodando && i < estado.alvo) {
    const tela = sortearTela();
    await abrirTela(s, tela);
    if (tela === 'Pipeline' && estado.escrita && s.opps.length && Math.random() < 0.3) await requisicao(s, moverOportunidade(s));
    await dormir(cfg.pensar * (0.5 + Math.random()) * 1000);
  }
}
const pct = (v, p) => { if (!v.length) return 0; const o = [...v].sort((a, b) => a - b); return o[Math.min(o.length - 1, Math.ceil((p / 100) * o.length) - 1)]; };
const media = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

async function rodarEstagio(n, anterior, sessoes, cts, atraso) {
  estado.alvo = n;
  for (let i = anterior; i < n; i++) usuarioVirtual(i, sessoes);
  await dormir(cfg.aquecimento * 1000);
  const c = (estado.coletor = novoColetor());
  atraso.reset();
  const amostras = [];
  const fim = Date.now() + cfg.duracao * 1000;
  let amostrando = !cfg.semDocker;
  const laco = (async () => { while (amostrando && Date.now() < fim - 3000) { const a = await amostraStats(cts); if (a) amostras.push(a); await dormir(2000); } })();
  await dormir(Math.max(0, fim - Date.now()));
  estado.coletor = null;
  amostrando = false;
  await laco;

  const servicos = [...new Set(amostras.flatMap((a) => Object.keys(a)))];
  const cpu = Object.fromEntries(servicos.map((sv) => [sv, Math.round(media(amostras.map((a) => a[sv]?.cpu || 0)))]));
  const cpuTotal = amostras.map((a) => Object.values(a).reduce((t, x) => t + x.cpu, 0));
  const memTotal = amostras.map((a) => Object.values(a).reduce((t, x) => t + x.mem, 0));
  const lentas = [...c.porNome.entries()].map(([nome, v]) => ({ nome, p95: Math.round(pct(v, 95)), n: v.length })).sort((a, b) => b.p95 - a.p95).slice(0, 5);
  return {
    usuarios: n,
    telas: c.telas.length,
    telasPorSeg: +(c.telas.length / cfg.duracao).toFixed(1),
    reqPorSeg: +(c.reqs.length / cfg.duracao).toFixed(1),
    erroPct: c.reqs.length ? +((100 * c.erros) / c.reqs.length).toFixed(2) : 0,
    telaP50: Math.round(pct(c.telas, 50)), telaP95: Math.round(pct(c.telas, 95)), telaP99: Math.round(pct(c.telas, 99)),
    reqP50: Math.round(pct(c.reqs, 50)), reqP95: Math.round(pct(c.reqs, 95)),
    mbPorSeg: +(c.bytes / cfg.duracao / 1048576).toFixed(2),
    cpuTotalMedia: Math.round(media(cpuTotal)), cpuTotalPico: Math.round(Math.max(0, ...cpuTotal)),
    memTotalMiB: Math.round(Math.max(0, ...memTotal)),
    cpuPorServico: cpu,
    atrasoGeradorMs: Math.round(atraso.max / 1e6),
    maisLentas: lentas,
    erros: Object.fromEntries(c.status),
  };
}

// ─── Principal ───────────────────────────────────────────────────────
let restaurar = () => {};
async function principal() {
  let cts = [];
  if (!cfg.semDocker) {
    cts = containers();
    if (!cts.length) throw new Error(`nenhum container do projeto "${PROJETO}" no ar. Rode: npm run supabase:up`);
  }
  if (cfg.limpar) {
    psql(cts, sqlApagarTudo());
    log('Usuarios, organizacoes e dados de carga apagados.');
    return;
  }
  const saude = await json('/auth/v1/health').catch((e) => ({ status: 0, dado: e.message }));
  if (saude.status !== 200) throw new Error(`API local nao respondeu em ${API} (HTTP ${saude.status}). Rode: npm run supabase:up`);

  const info = { data: new Date().toISOString(), api: API, cfg, host: { cpu: os.cpus()[0]?.model, nucleos: os.cpus().length, memGiB: +(os.totalmem() / 2 ** 30).toFixed(1), so: `${os.platform()} ${os.release()}` } };
  if (os.cpus().length < 6) log(`AVISO: so ${os.cpus().length} nucleos no host; o gerador de carga pode disputar CPU com os containers.`);

  log(`1/6 Usuarios e organizacoes de carga (${cfg.orgs})...`);
  const sessoes = await prepararSessoes();

  if (!cfg.semDocker) {
    log('2/6 Dados de carga...');
    const esperado = cfg.orgs * cfg.vol.oportunidades;
    const atual = Number(psql(cts, `select count(*) from public.opportunities where organization_id in (select id from (${ORGS_SQL}) x);`));
    if (atual === esperado) log(`  ja existem (${atual} oportunidades), reaproveitando.`);
    else { if (atual > 0) psql(cts, sqlApagarDados()); psql(cts, sqlSemear(cfg.vol)); log(`  semeado: ${esperado} oportunidades, ${cfg.orgs * cfg.vol.entregas} entregas, ${cfg.orgs * cfg.vol.contratos * cfg.vol.parcelas} parcelas.`); }
  } else log('2/6 (sem Docker) semeadura pulada.');

  log('3/6 Conferencia: cada consulta uma vez, como o usuario 01...');
  const s0 = sessoes[0];
  const contagem = await fetch(`${API}/rest/v1/opportunities?select=id&organization_id=eq.${s0.org}`, { method: 'HEAD', headers: { ...s0.headers, Prefer: 'count=exact' } });
  const visiveis = Number((contagem.headers.get('content-range') || '').split('/')[1]);
  if (!cfg.semDocker && visiveis !== cfg.vol.oportunidades) throw new Error(`o usuario ${s0.email} enxerga ${visiveis} oportunidades (esperado ${cfg.vol.oportunidades}). RLS ou bloqueio de cobranca esta escondendo os dados da organizacao de carga.`);
  for (const s of sessoes) {
    const r = await json(`/rest/v1/opportunities?select=id&organization_id=eq.${s.org}&stage=in.(prospect,reuniao,negociacao)&limit=50`, { token: s.token });
    s.opps = Array.isArray(r.dado) ? r.dado.map((x) => x.id) : [];
  }
  info.telas = {};
  for (const nome of Object.keys(TELAS)) {
    const rs = await abrirTela(s0, nome);
    for (const r of rs.filter((x) => !x.ok)) { estado.ignorar.add(r.nome); log(`  FORA DO TESTE: "${r.nome}" respondeu ${r.status}`); }
    info.telas[nome] = { requisicoes: rs.length, kb: Math.round(rs.reduce((t, x) => t + x.bytes, 0) / 1024), ms: Math.round(Math.max(...rs.map((x) => x.ms))) };
  }
  if (s0.opps.length) { const w = await requisicao(s0, moverOportunidade(s0)); if (!w.ok) { estado.escrita = false; log(`  FORA DO TESTE: mover oportunidade respondeu ${w.status}`); } }
  info.foraDoTeste = [...estado.ignorar, ...(estado.escrita ? [] : ['pipe:mover oportunidade (PATCH)'])];
  console.table(info.telas);

  if (!cfg.semDocker) {
    log(`4/6 Prendendo os ${cts.length} containers a ${cfg.cpus} CPUs...`);
    const ncpu = Number(docker(['info', '--format', '{{.NCPU}}']).stdout.trim());
    info.docker = { ncpu, memGiB: +(Number(docker(['info', '--format', '{{.MemTotal}}']).stdout.trim()) / 2 ** 30).toFixed(1) };
    if (ncpu < cfg.cpus) throw new Error(`o Docker so tem ${ncpu} CPU(s).`);
    restaurar = () => { try { prender(cts, `0-${ncpu - 1}`); log('CPUs dos containers restauradas.'); } catch (e) { console.error(`NAO restaurou as CPUs: ${e.message}\nRode: npm run supabase:down && npm run supabase:up`); } restaurar = () => {}; };
    process.on('SIGINT', () => { estado.rodando = false; restaurar(); process.exit(130); });
    prender(cts, `0-${cfg.cpus - 1}`);
    const db = cts.find((c) => c.servico === 'db');
    info.docker.cpuModelo = docker(['exec', db.id, 'sh', '-c', "grep -m1 'model name' /proc/cpuinfo"]).stdout.split(':')[1]?.trim();
    // Calibracao de 1 nucleo: rode a MESMA consulta no banco da VPS e compare os ms.
    const tempos = [1, 2, 3].map(() => Number((psql(cts, 'explain (analyze, timing off, costs off) select sum(g) from generate_series(1, 5000000) g;').match(/Execution Time: ([\d.]+)/) || [])[1]));
    info.calibracaoMs = Math.min(...tempos);
    await dormir(5000);
    const ocioso = await amostraStats(cts);
    info.ocioso = { memTotalMiB: Math.round(Object.values(ocioso).reduce((t, x) => t + x.mem, 0)), memPorServicoMiB: Object.fromEntries(Object.entries(ocioso).map(([k, v]) => [k, Math.round(v.mem)])) };
    log(`  memoria do stack parado: ${info.ocioso.memTotalMiB} MiB | calibracao de 1 nucleo: ${info.calibracaoMs} ms`);
  } else log('4/6 (sem Docker) containers nao foram presos; sem CPU/memoria no relatorio.');

  log(`5/6 Carga: estagios ${cfg.estagios.join(', ')} usuarios, ${cfg.duracao}s cada, tela nova a cada ~${cfg.pensar}s...`);
  const atraso = monitorEventLoopDelay({ resolution: 20 });
  atraso.enable();
  const estagios = [];
  let anterior = 0;
  for (const n of cfg.estagios) {
    const r = await rodarEstagio(n, anterior, sessoes, cts, atraso);
    anterior = n;
    estagios.push(r);
    log(`  ${String(n).padStart(4)} usuarios | ${r.reqPorSeg} req/s | tela p95 ${r.telaP95} ms | erros ${r.erroPct}% | CPU ${r.cpuTotalMedia}% de ${cfg.cpus * 100}% | mem ${r.memTotalMiB} MiB`);
    if (r.erroPct > 10 || r.telaP95 > 10000) { log('  saturou: parando os estagios seguintes.'); break; }
  }
  estado.rodando = false;
  estado.alvo = 0;
  restaurar();

  const passa = (e) => e.telaP95 <= cfg.slo && e.erroPct < 1;
  const corte = estagios.findIndex((e) => !passa(e));
  info.estagios = estagios;
  info.veredito = {
    criterio: `p95 de tela <= ${cfg.slo} ms e erros < 1%`,
    maiorAprovado: (corte === -1 ? estagios.at(-1) : estagios[corte - 1])?.usuarios ?? 0,
    primeiroReprovado: corte === -1 ? null : estagios[corte].usuarios,
  };

  log('6/6 Relatorio...');
  const pasta = resolve(AQUI, 'resultados');
  mkdirSync(pasta, { recursive: true });
  const carimbo = info.data.replace(/[:.]/g, '-').slice(0, 19);
  const linhas = [
    `# Teste de carga BrandPlay - perfil KVM 2 (${cfg.cpus} CPUs)`, '',
    `- Data: ${info.data}`,
    `- Host: ${info.host.cpu} (${info.host.nucleos} nucleos, ${info.host.memGiB} GiB) | Docker: ${info.docker ? `${info.docker.ncpu} CPUs, ${info.docker.memGiB} GiB` : 'n/d'}`,
    `- Calibracao de 1 nucleo (generate_series 5M): ${info.calibracaoMs ?? 'n/d'} ms`,
    `- Memoria do stack parado: ${info.ocioso?.memTotalMiB ?? 'n/d'} MiB`,
    `- Usuario virtual: abre uma tela a cada ~${cfg.pensar}s (Dashboard 25%, Pipeline 25%, Contratos 15%, Patrocinadores 15%, Entregas 10%, Financeiro 10%)`,
    `- Volume por organizacao: ${JSON.stringify(cfg.vol)} | ${cfg.orgs} organizacoes`,
    `- Fora do teste: ${info.foraDoTeste.join('; ') || 'nada'}`, '',
    '| Tela | Requisicoes | KB por abertura | ms (1 usuario) |', '|---|---|---|---|',
    ...Object.entries(info.telas).map(([k, v]) => `| ${k} | ${v.requisicoes} | ${v.kb} | ${v.ms} |`), '',
    '| Usuarios | req/s | telas/s | tela p50 | tela p95 | tela p99 | erros % | CPU media | CPU pico | Mem MiB | MB/s | atraso gerador |', '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...estagios.map((e) => `| ${e.usuarios} | ${e.reqPorSeg} | ${e.telasPorSeg} | ${e.telaP50} | ${e.telaP95} | ${e.telaP99} | ${e.erroPct} | ${e.cpuTotalMedia}% | ${e.cpuTotalPico}% | ${e.memTotalMiB} | ${e.mbPorSeg} | ${e.atrasoGeradorMs} ms |`), '',
    `**Veredito** (${info.veredito.criterio}): maior estagio aprovado = ${info.veredito.maiorAprovado} usuarios; primeiro reprovado = ${info.veredito.primeiroReprovado ?? 'nenhum'}.`, '',
    '## CPU por servico (% de 1 nucleo, media) e consultas mais lentas (p95)', '',
    ...estagios.flatMap((e) => [`- ${e.usuarios} usuarios: ${Object.entries(e.cpuPorServico).filter(([, v]) => v >= 2).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}%`).join(', ') || 'n/d'}`, `  - lentas: ${e.maisLentas.map((l) => `${l.nome} ${l.p95} ms`).join('; ')}`, ...(Object.keys(e.erros).length ? [`  - erros: ${JSON.stringify(e.erros)}`] : [])]),
  ];
  writeFileSync(resolve(pasta, `resultado-${carimbo}.json`), JSON.stringify(info, null, 2));
  writeFileSync(resolve(pasta, `resultado-${carimbo}.md`), linhas.join('\n') + '\n');
  writeFileSync(resolve(pasta, 'ultimo.md'), linhas.join('\n') + '\n');
  console.log('\n' + linhas.slice(linhas.findIndex((l) => l.startsWith('| Usuarios'))).join('\n'));
  log(`Relatorio em supabase/tools/carga/resultados/resultado-${carimbo}.md`);
}

principal()
  .catch((e) => { console.error(`\nERRO: ${e.message}`); process.exitCode = 1; try { mkdirSync(resolve(AQUI, 'resultados'), { recursive: true }); writeFileSync(resolve(AQUI, 'resultados', 'erro.txt'), `${new Date().toISOString()}\n${e.stack}\n`); } catch {} })
  .finally(() => { estado.rodando = false; restaurar(); setTimeout(() => process.exit(), 500); });
