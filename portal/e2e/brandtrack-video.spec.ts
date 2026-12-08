import { fileURLToPath } from "node:url";
import { expect, test, type Page, type Route } from "@playwright/test";
import { anonKey, apagarProjeto, criarProjeto, entrar, lerTabela, sessaoDoOwner, supabaseUrl, type Sessao } from "./helpers/midiaDaEdicao";

// Exposição de marca nos vídeos da edição (BP-7.15) contra o Supabase local
// com o MinIO no papel do R2. O vídeo de verdade passa pelo processamento no
// navegador (BP-7.08) e fica pronto; a IA não existe no stack local, então a
// `brandtrack-detect-image` é simulada no navegador. O teste confere o que a
// tela manda para a função (plano de quadros, duração, retomada) e como
// mostra o resultado. A função de verdade é coberta pelos testes Deno e pelo
// teste SQL `brandtrack_video.sql`.

const VIDEO_CURTO = fileURLToPath(new URL("./fixtures/jogo-curto.mp4", import.meta.url));

type Chamada = {
  acao?: string;
  quadros?: number;
  media_id: string;
  timestamp?: number;
  duracao?: number;
  frame_index?: number;
  total_frames?: number;
  finalize?: boolean;
  frame_data_url?: string;
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

test.describe("Material da edição — exposição de marca nos vídeos (BP-7.15)", () => {
  test.skip(!anonKey, "precisa de E2E_SUPABASE_ANON_KEY (ou VITE_PUBLIC_SUPABASE_ANON_KEY) do stack local");
  test.skip(!process.env.E2E_MIDIA, "precisa de E2E_MIDIA=1 e do MinIO local (npm run supabase:midia)");
  test.setTimeout(180_000);

  let sessao: Sessao;
  let raiz: string;
  let edicao: string;
  const sufixo = Date.now().toString(36);

  test.beforeEach(async ({ request }) => {
    sessao = await sessaoDoOwner(request);
    raiz = await criarProjeto(request, sessao, { name: `E2E BrandTrack ${sufixo}` });
    edicao = await criarProjeto(request, sessao, { name: `E2E BrandTrack ${sufixo} 2026`, parent_property_id: raiz, season_year: 2026 });
  });

  test.afterEach(async ({ request }) => {
    if (edicao) await apagarProjeto(request, sessao, edicao);
    if (raiz) await apagarProjeto(request, sessao, raiz);
  });

  const simularFuncao = async (page: Page, chamadas: Chamada[]) => {
    await page.route("**/functions/v1/brandtrack-detect-image", async (route: Route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      const corpo = route.request().postDataJSON() as Chamada;
      chamadas.push(corpo);
      const resposta =
        corpo.acao === "estimar"
          ? { quadros: corpo.quadros, chave: "plataforma", fornecedor: "openai", custo_por_quadro_brl: 0.02, custo_estimado_brl: 0.04 }
          : { ok: true, detections: 0 };
      return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "application/json" }, body: JSON.stringify(resposta) });
    });
  };

  test("estima, manda os quadros da versão de análise, retoma e mostra a exposição", async ({ page, request }) => {
    const chamadas: Chamada[] = [];
    await simularFuncao(page, chamadas);
    await entrar(page);
    await page.goto(`/dashboard/propriedades/${edicao}`);
    await page.getByRole("tab", { name: "Material" }).click();
    const painel = page.getByRole("tabpanel", { name: "Material" });

    // Envio do vídeo de verdade, até a versão de análise e os sinais.
    await painel.getByLabel("Escolher arquivos para enviar").setInputFiles(VIDEO_CURTO);
    const teste = page.getByRole("dialog", { name: "Teste dos vídeos nesta máquina" });
    await expect(teste.getByText(/Processa nesta máquina, cerca de/)).toBeVisible({ timeout: 30_000 });
    await teste.getByRole("button", { name: "Enviar 1 arquivo" }).click();
    await expect(teste).toBeHidden();

    const cartao = painel.getByRole("region", { name: "Exposição de marca" });
    await expect(cartao.getByText("Nenhum vídeo analisado ainda.")).toBeVisible();
    const video = cartao.getByRole("listitem").filter({ hasText: "jogo-curto.mp4" });
    await expect(video.getByRole("button", { name: "Analisar marcas" })).toBeVisible({ timeout: 90_000 });

    // Estimativa antes de gastar IA (RF14): quadros, chave e consumo.
    await video.getByRole("button", { name: "Analisar marcas" }).click();
    const dialogo = page.getByRole("dialog", { name: /Analisar marcas em/ });
    await expect(dialogo.getByText("Da plataforma BrandPlay")).toBeVisible({ timeout: 30_000 });
    await expect(dialogo.getByText(/cerca de R\$\s*0,04/)).toBeVisible();
    const estimativa = chamadas.find((c) => c.acao === "estimar");
    expect(estimativa?.quadros).toBe(2);

    // 6 s, troca de cena perto de 3 s: um quadro no início e um logo depois da troca.
    await dialogo.getByRole("button", { name: "Analisar", exact: true }).click();
    await expect(dialogo).toBeHidden();
    await expect.poll(() => chamadas.filter((c) => c.frame_data_url).length, { timeout: 60_000 }).toBe(2);
    const quadros = chamadas.filter((c) => c.frame_data_url);
    expect(quadros.map((q) => q.frame_index)).toEqual([0, 1]);
    expect(quadros.map((q) => q.finalize)).toEqual([false, true]);
    expect(quadros.every((q) => q.total_frames === 2 && q.media_id === estimativa?.media_id)).toBe(true);
    expect(quadros.every((q) => q.frame_data_url?.startsWith("data:image/jpeg;base64,"))).toBe(true);
    expect(quadros[0].timestamp).toBe(0);
    expect(quadros[1].timestamp).toBeGreaterThan(3);
    expect(quadros[1].timestamp).toBeLessThan(4);
    expect((quadros[0].duracao ?? 0) + (quadros[1].duracao ?? 0)).toBeCloseTo(6, 1);

    // A linha do BrandTrack ficou ligada ao vídeo da edição.
    const [midia] = await lerTabela<{ id: string }>(request, sessao, "edition_media", { select: "id", property_id: `eq.${edicao}` });
    const [linha] = await lerTabela<{ id: string; media_type: string; organization_id: string }>(request, sessao, "brandtrack_media", {
      select: "id,media_type,organization_id",
      edition_media_id: `eq.${midia.id}`,
    });
    expect(linha).toMatchObject({ id: estimativa?.media_id, media_type: "video", organization_id: sessao.orgId });

    // A função de verdade grava o progresso e as detecções; aqui, pela API.
    const headers = { apikey: anonKey, Authorization: `Bearer ${sessao.token}` };
    const progresso = await request.patch(`${supabaseUrl}/rest/v1/brandtrack_media`, {
      headers,
      params: { id: `eq.${linha.id}` },
      data: { status: "processing", analyzed_until_seconds: quadros[0].duracao },
    });
    expect(progresso.ok(), await progresso.text()).toBeTruthy();
    const deteccao = await request.post(`${supabaseUrl}/rest/v1/brandtrack_detections`, {
      headers,
      data: [
        { owner_id: sessao.userId, media_id: linha.id, brand_name: "Marca E2E", start_time: 0, end_time: 3.5, duration: 3.5, screen_percentage: 12, bes_score: 4, review_status: "aprovada" },
        { owner_id: sessao.userId, media_id: linha.id, brand_name: "Marca E2E", start_time: 3.5, end_time: 6, duration: 2.5, screen_percentage: 24, bes_score: 2, review_status: "pendente" },
        { owner_id: sessao.userId, media_id: linha.id, brand_name: "Rejeitada E2E", start_time: 0, end_time: 3.5, duration: 3.5, screen_percentage: 50, bes_score: 9, review_status: "rejeitada" },
      ],
    });
    expect(deteccao.ok(), await deteccao.text()).toBeTruthy();

    await page.reload();
    await page.getByRole("tab", { name: "Material" }).click();
    const marca = cartao.getByRole("row").filter({ hasText: "Marca E2E" });
    await expect(marca).toBeVisible();
    // 3,5 s + 2,5 s; % da tela ponderado: (12×3,5 + 24×2,5) / 6 = 17.
    await expect(marca.getByRole("cell", { name: "6s" })).toBeVisible();
    await expect(marca.getByRole("cell", { name: "17%" })).toBeVisible();
    await expect(marca.getByText("1 de 2 a revisar")).toBeVisible();
    await expect(cartao.getByText("Rejeitada E2E")).toHaveCount(0);

    // Retomada: só o quadro que faltou, sem recomeçar do zero.
    chamadas.length = 0;
    await video.getByRole("button", { name: "Continuar análise" }).click();
    await expect(dialogo.getByText("A análise continua de onde parou. O que já foi analisado fica.")).toBeVisible({ timeout: 30_000 });
    expect(chamadas.find((c) => c.acao === "estimar")?.quadros).toBe(1);
    await dialogo.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect.poll(() => chamadas.filter((c) => c.frame_data_url).length, { timeout: 60_000 }).toBe(1);
    const retomado = chamadas.find((c) => c.frame_data_url);
    expect(retomado).toMatchObject({ frame_index: 1, finalize: true });
  });
});
