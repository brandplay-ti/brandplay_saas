import { expect, test } from "@playwright/test";
import { anonKey, apagarProjeto, criarProjeto, entrar, sessaoDoOwner, type Sessao } from "./helpers/midiaDaEdicao";

// Pastas do material da edição (BP-7.04, 0049) contra o Supabase local.
// O teste cria um projeto e uma edição próprios pela API, com a sessão do
// owner do seed, e apaga os dois no fim (a exclusão do projeto leva as
// pastas junto).

test.describe("Material da edição — pastas (BP-7.04)", () => {
  test.skip(!anonKey, "precisa de E2E_SUPABASE_ANON_KEY (ou VITE_PUBLIC_SUPABASE_ANON_KEY) do stack local");

  let sessao: Sessao;
  let raiz: string;
  let edicao: string;
  const sufixo = Date.now().toString(36);

  test.beforeEach(async ({ request }) => {
    sessao = await sessaoDoOwner(request);
    raiz = await criarProjeto(request, sessao, { name: `E2E Copa ${sufixo}` });
    edicao = await criarProjeto(request, sessao, {
      name: `E2E Copa ${sufixo} 2026`,
      parent_property_id: raiz,
      season_year: 2026,
    });
  });

  test.afterEach(async ({ request }) => {
    // A edição primeiro: apagar a raiz só solta a edição (on delete set null).
    if (edicao) await apagarProjeto(request, sessao, edicao);
    if (raiz) await apagarProjeto(request, sessao, raiz);
  });

  test("cria, renomeia, move, arquiva e desarquiva pastas", async ({ page }) => {
    await entrar(page);
    await page.goto(`/dashboard/propriedades/${edicao}`);
    await page.getByRole("tab", { name: "Material" }).click();

    const card = page.getByRole("tabpanel", { name: "Material" });
    await expect(card.getByText(`E2E Copa ${sufixo}`, { exact: true })).toBeVisible();
    await expect(card.getByText("Nenhuma pasta ainda")).toBeVisible();

    const criarPasta = async (nome: string) => {
      await card.getByRole("button", { name: "Nova pasta" }).first().click();
      const dialogo = page.getByRole("dialog", { name: "Nova pasta" });
      await dialogo.getByLabel("Nome").fill(nome);
      await dialogo.getByRole("button", { name: "Criar pasta" }).click();
      await expect(dialogo).toBeHidden();
    };

    await criarPasta("Jogo 1");
    await criarPasta("Jogo 2");

    // Nome repetido no mesmo nível, sem diferença de maiúsculas.
    await card.getByRole("button", { name: "Nova pasta" }).first().click();
    const repetida = page.getByRole("dialog", { name: "Nova pasta" });
    await repetida.getByLabel("Nome").fill("jogo 1");
    await expect(repetida.getByText("Já existe uma pasta com esse nome aqui.")).toBeVisible();
    await expect(repetida.getByRole("button", { name: "Criar pasta" })).toBeDisabled();
    await repetida.getByRole("button", { name: "Cancelar" }).click();

    // Subpasta dentro de Jogo 1, e volta pela trilha.
    await card.getByRole("button", { name: /^Jogo 1/ }).click();
    await criarPasta("Câmera 1");
    await expect(card.getByRole("button", { name: /^Câmera 1/ })).toBeVisible();
    await card.getByRole("button", { name: "Material", exact: true }).click();
    await expect(card.getByText("1 item")).toBeVisible();

    // Renomear Jogo 2.
    await card.getByRole("button", { name: "Ações da pasta Jogo 2" }).click();
    await page.getByRole("menuitem", { name: "Renomear" }).click();
    const renomear = page.getByRole("dialog", { name: "Renomear pasta" });
    await renomear.getByLabel("Nome").fill("Final");
    await renomear.getByRole("button", { name: "Salvar" }).click();
    await expect(card.getByRole("button", { name: /^Final/ })).toBeVisible();

    // Mover Final para dentro de Jogo 1.
    await card.getByRole("button", { name: "Ações da pasta Final" }).click();
    await page.getByRole("menuitem", { name: "Mover" }).click();
    const mover = page.getByRole("dialog", { name: /Mover/ });
    await mover.getByRole("combobox", { name: "Para" }).click();
    await page.getByRole("option", { name: "Jogo 1" }).click();
    await mover.getByRole("button", { name: "Mover" }).click();
    await expect(card.getByRole("button", { name: /^Final/ })).toBeHidden();
    await expect(card.getByText("2 itens")).toBeVisible();

    // Arquivar Jogo 1 leva o conteúdo junto; desarquivar devolve tudo.
    await card.getByRole("button", { name: "Ações da pasta Jogo 1" }).click();
    await page.getByRole("menuitem", { name: "Arquivar" }).click();
    const confirmar = page.getByRole("alertdialog");
    await expect(confirmar.getByText(/2 subpastas/)).toBeVisible();
    await confirmar.getByRole("button", { name: "Arquivar" }).click();
    await expect(card.getByText("Nenhuma pasta ainda")).toBeVisible();

    await card.getByRole("switch", { name: "Mostrar arquivados" }).click();
    await expect(card.getByText("Arquivada")).toBeVisible();
    await card.getByRole("button", { name: "Ações da pasta Jogo 1" }).click();
    await page.getByRole("menuitem", { name: "Desarquivar" }).click();
    // Com o filtro ainda ligado: o selo some e as subpastas voltam a contar.
    await expect(card.getByText("Arquivada")).toBeHidden();
    await expect(card.getByRole("button", { name: /^Jogo 1/ })).toBeVisible();
    await expect(card.getByText("2 itens")).toBeVisible();
  });
});
