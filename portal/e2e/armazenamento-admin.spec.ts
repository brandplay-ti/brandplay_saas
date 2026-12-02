import { expect, test, type Page } from "@playwright/test";
import { anonKey, apagarProjeto, criarProjeto, lerTabela, sessaoDoOwner, supabaseUrl, type Sessao } from "./helpers/midiaDaEdicao";

// Armazenamento no /admin (BP-54.03–05, E2E da BP-54.06). Usuários do seed
// local (supabase/seed/00-seed.sql): o owner cria um projeto com uma mídia pela
// API; superadmin e suporte encontram a mídia só pelo id curto, nunca pelo nome
// (D7). A mídia fica em "aguardando envio": objeto no R2 só o servidor grava.

const superadmin = {
  email: process.env.E2E_SUPERADMIN_EMAIL ?? "superadmin@brandplay.local",
  password: process.env.E2E_SUPERADMIN_PASSWORD ?? "brandplay-dev",
};
const suporte = {
  email: process.env.E2E_SUPORTE_EMAIL ?? "suporte@brandplay.local",
  password: process.env.E2E_SUPORTE_PASSWORD ?? "brandplay-dev",
};
const owner = {
  email: process.env.E2E_USER_EMAIL ?? "owner@brandplay.local",
  password: process.env.E2E_USER_PASSWORD ?? "brandplay-dev",
};

/** Onde a equipe da plataforma (sem organização no seed) cai depois do login. */
const POUSO_DA_EQUIPE = /\/(admin|onboarding)/;

const NOME_DO_ARQUIVO = `segredo-e2e-${Date.now()}.mp4`;
const NOME_DO_PROJETO = `Projeto secreto E2E ${Date.now()}`;

/**
 * Entra e espera a página onde o login termina: a equipe da plataforma sem
 * organização cai no onboarding; um `goto` antes desse redirecionamento é
 * interrompido por ele (WebKit).
 */
async function entrar(page: Page, email: string, password: string, destino: RegExp) {
  await page.goto("/auth");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  // Login, papel e organizações carregam antes do redirecionamento; com
  // vários workers no Vite de desenvolvimento isso passa de 10s.
  await expect(page).toHaveURL(destino, { timeout: 30_000 });
}

/**
 * Abre `caminho` logo depois do login. No WebKit uma navegação do próprio app
 * ainda pode estar em curso e interromper o `goto`; tenta de novo até a URL
 * ficar no lugar.
 */
async function abrir(page: Page, caminho: string) {
  await expect(async () => {
    await page.goto(caminho);
    await expect(page).toHaveURL(new RegExp(`${caminho}$`), { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

/** Texto literal dentro de uma RegExp. */
const escaparRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Falha o teste em qualquer resposta >= 400 da API do Supabase. */
function vigiarErros(page: Page) {
  const erros: string[] = [];
  page.on("response", (r) => {
    if (/\/(rest|functions|auth)\/v1\//.test(r.url()) && r.status() >= 400) erros.push(`${r.status()} ${r.url()}`);
  });
  return erros;
}

let sessao: Sessao;
let projetoId: string;
let midiaId: string;
let nomeDaOrganizacao: string;

test.beforeAll(async ({ request }) => {
  test.skip(!anonKey, "Defina E2E_SUPABASE_ANON_KEY (ou VITE_PUBLIC_SUPABASE_ANON_KEY).");
  sessao = await sessaoDoOwner(request);
  const [org] = await lerTabela<{ name: string }>(request, sessao, "organizations", {
    select: "name",
    id: `eq.${sessao.orgId}`,
  });
  nomeDaOrganizacao = org.name;
  projetoId = await criarProjeto(request, sessao, { name: NOME_DO_PROJETO });
  const r = await request.post(`${supabaseUrl}/rest/v1/edition_media`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${sessao.token}`, Prefer: "return=representation" },
    data: { property_id: projetoId, kind: "video", file_name: NOME_DO_ARQUIVO, mime_type: "video/mp4" },
  });
  expect(r.ok(), `criar mídia: ${await r.text()}`).toBeTruthy();
  [{ id: midiaId }] = (await r.json()) as Array<{ id: string }>;
});

test.afterAll(async ({ request }) => {
  if (sessao && projetoId) await apagarProjeto(request, sessao, projetoId);
});

test.describe("Armazenamento no /admin", () => {
  test("superadmin vê o cliente, o detalhe e a mídia só pelo id curto", async ({ page }) => {
    const erros = vigiarErros(page);
    await entrar(page, superadmin.email, superadmin.password, POUSO_DA_EQUIPE);

    await abrir(page, "/admin");
    await page.getByRole("navigation", { name: "Administração" }).getByRole("link", { name: "Armazenamento" }).click();
    await expect(page.getByRole("heading", { name: "Armazenamento" })).toBeVisible();
    await expect(page.getByText("Total na plataforma")).toBeVisible();

    await page.getByLabel("Buscar").fill(nomeDaOrganizacao);
    const linha = page.getByRole("row").filter({ hasText: nomeDaOrganizacao });
    await expect(linha).toBeVisible();
    await linha.click();

    await expect(page).toHaveURL(new RegExp(`/admin/armazenamento/${sessao.orgId}$`));
    await expect(page.getByRole("heading", { name: nomeDaOrganizacao })).toBeVisible();
    await expect(page.getByText("Por projeto e edição")).toBeVisible();

    // Filtro por status: a mídia nova está aguardando envio.
    await page.getByLabel("Status").click();
    await page.getByRole("option", { name: "Aguardando envio" }).click();
    await expect(page.getByText(midiaId.slice(0, 8), { exact: true })).toBeVisible();

    // Só métricas: nome de arquivo e de projeto nunca aparecem.
    await expect(page.getByText(NOME_DO_ARQUIVO)).toHaveCount(0);
    await expect(page.getByText(NOME_DO_PROJETO)).toHaveCount(0);

    // Volta a limpar o filtro salvo, para não afetar outra execução.
    await page.getByRole("button", { name: "Limpar filtros" }).click();

    // Ficha do cliente: card de armazenamento com o atalho para o detalhe.
    await page.getByRole("link", { name: "Ver ficha do cliente" }).click();
    await expect(page.getByText("Arquivos no R2. Só tamanhos e contagens.")).toBeVisible();
    await page.getByRole("link", { name: "Ver detalhes" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/armazenamento/${sessao.orgId}$`));

    expect(erros).toEqual([]);
  });

  test("owner comum não abre o armazenamento do admin", async ({ page }) => {
    await entrar(page, owner.email, owner.password, /\/dashboard/);
    await page.goto("/admin/armazenamento");
    await expect(page.getByText("Acesso restrito")).toBeVisible();
    await expect(page.getByText("Total na plataforma")).toHaveCount(0);
  });
});

test.describe("Armazenamento no /admin @mobile", () => {
  test("suporte usa a lista e os filtros no celular", async ({ page }) => {
    const erros = vigiarErros(page);
    await entrar(page, suporte.email, suporte.password, POUSO_DA_EQUIPE);

    await abrir(page, "/admin/armazenamento");
    await expect(page.getByRole("heading", { name: "Armazenamento" })).toBeVisible();
    await page.getByLabel("Buscar").fill(nomeDaOrganizacao);
    // No celular a lista é de cartões, não tabela. O cartão é achado pelo
    // papel: o gráfico (recharts) mede os rótulos num span oculto com o mesmo
    // texto, e um getByText cru casa os dois.
    await expect(page.getByRole("table")).toHaveCount(0);
    const cartao = page.getByRole("button", { name: new RegExp(`^${escaparRegex(nomeDaOrganizacao)}`) });
    await expect(cartao).toBeVisible();

    await page.getByRole("button", { name: /^Filtros/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByLabel("Ordenar por")).toBeVisible();
    await page.keyboard.press("Escape");

    await cartao.click();
    await expect(page).toHaveURL(new RegExp(`/admin/armazenamento/${sessao.orgId}$`));
    await expect(page.getByText("Por projeto e edição")).toBeVisible();

    const largura = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(largura, "sem rolagem lateral").toBeLessThanOrEqual(0);
    expect(erros).toEqual([]);
  });
});
