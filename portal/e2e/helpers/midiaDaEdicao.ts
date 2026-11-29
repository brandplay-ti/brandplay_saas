import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { baseUrlSupabasePublica } from "../../src/lib/gotrueMailerLinks";

// Apoio dos E2E da mídia da edição (BP-7.04, BP-7.07) contra o Supabase local:
// sessão do owner do seed pela API, projeto e edição próprios de cada teste.

export const owner = {
  email: process.env.E2E_USER_EMAIL ?? "owner@brandplay.local",
  password: process.env.E2E_USER_PASSWORD ?? "brandplay-dev",
};
export const supabaseUrl = baseUrlSupabasePublica();
export const anonKey = process.env.E2E_SUPABASE_ANON_KEY ?? process.env.VITE_PUBLIC_SUPABASE_ANON_KEY ?? "";

export type Sessao = { token: string; orgId: string; userId: string };

export async function sessaoDoOwner(request: APIRequestContext): Promise<Sessao> {
  const login = await request.post(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    headers: { apikey: anonKey },
    data: { email: owner.email, password: owner.password },
  });
  expect(login.ok(), "login do owner pela API").toBeTruthy();
  const { access_token: token, user } = (await login.json()) as { access_token: string; user: { id: string } };
  const membros = await request.get(`${supabaseUrl}/rest/v1/organization_members`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    params: { select: "organization_id", user_id: `eq.${user.id}`, status: "eq.ativo", limit: "1" },
  });
  const [membro] = (await membros.json()) as Array<{ organization_id: string }>;
  return { token, orgId: membro.organization_id, userId: user.id };
}

export async function criarProjeto(request: APIRequestContext, s: Sessao, dados: Record<string, unknown>): Promise<string> {
  const r = await request.post(`${supabaseUrl}/rest/v1/sports_properties`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${s.token}`, Prefer: "return=representation" },
    data: { organization_id: s.orgId, owner_id: s.userId, category: "campeonato", ...dados },
  });
  expect(r.ok(), `criar ${String(dados.name)}: ${await r.text()}`).toBeTruthy();
  const [linha] = (await r.json()) as Array<{ id: string }>;
  return linha.id;
}

export async function apagarProjeto(request: APIRequestContext, s: Sessao, id: string) {
  await request.delete(`${supabaseUrl}/rest/v1/sports_properties`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${s.token}` },
    params: { id: `eq.${id}` },
  });
}

/** GET no PostgREST com a sessão do owner. */
export async function lerTabela<T>(request: APIRequestContext, s: Sessao, tabela: string, params: Record<string, string>): Promise<T[]> {
  const r = await request.get(`${supabaseUrl}/rest/v1/${tabela}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${s.token}` },
    params,
  });
  expect(r.ok(), `ler ${tabela}: ${await r.text()}`).toBeTruthy();
  return (await r.json()) as T[];
}

export async function entrar(page: Page) {
  await page.goto("/auth");
  await page.getByLabel("E-mail").fill(owner.email);
  await page.getByLabel("Senha", { exact: true }).fill(owner.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
