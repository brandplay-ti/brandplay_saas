import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { anonKey, apagarProjeto, criarProjeto, entrar, lerTabela, sessaoDoOwner, supabaseUrl, type Sessao } from "./helpers/midiaDaEdicao";

// Envio do material da edição pelo navegador (BP-7.07) contra o Supabase local
// com o MinIO no papel do R2 (`npm run supabase:midia`, ADR-0015). Sem o
// MinIO a Edge Function responde "armazenamento não configurado"; por isso o
// teste só roda com E2E_MIDIA=1.

const MiB = 1024 * 1024;
// 70 MiB: duas partes (64 MiB + 6 MiB), o menor arquivo que exercita o multipart.
const TAMANHO = 70 * MiB;
// Vídeo curto de verdade, gerado com o ffmpeg (ver e2e/fixtures/README.md).
const VIDEO_CURTO = fileURLToPath(new URL("./fixtures/jogo-curto.mp4", import.meta.url));

test.describe("Material da edição — envio pelo navegador (BP-7.07)", () => {
  test.skip(!anonKey, "precisa de E2E_SUPABASE_ANON_KEY (ou VITE_PUBLIC_SUPABASE_ANON_KEY) do stack local");
  test.skip(!process.env.E2E_MIDIA, "precisa de E2E_MIDIA=1 e do MinIO local (npm run supabase:midia)");
  test.setTimeout(120_000);

  let sessao: Sessao;
  let raiz: string;
  let edicao: string;
  const sufixo = Date.now().toString(36);

  test.beforeEach(async ({ request }) => {
    sessao = await sessaoDoOwner(request);
    raiz = await criarProjeto(request, sessao, { name: `E2E Envio ${sufixo}` });
    edicao = await criarProjeto(request, sessao, { name: `E2E Envio ${sufixo} 2026`, parent_property_id: raiz, season_year: 2026 });
  });

  test.afterEach(async ({ request }) => {
    if (edicao) await apagarProjeto(request, sessao, edicao);
    if (raiz) await apagarProjeto(request, sessao, raiz);
  });

  const abrirMaterial = async (page: Page) => {
    await page.goto(`/dashboard/propriedades/${edicao}`);
    await page.getByRole("tab", { name: "Material" }).click();
    return page.getByRole("tabpanel", { name: "Material" });
  };

  // Vídeo escolhido passa pelo teste de capacidade (BP-7.06). O arquivo de
  // teste não é um vídeo de verdade: o navegador não decodifica e ele vai
  // para o servidor, subindo só o original.
  const confirmarTeste = async (page: Page) => {
    const dialogo = page.getByRole("dialog", { name: "Teste dos vídeos nesta máquina" });
    await expect(dialogo.getByText("Processa no servidor")).toBeVisible({ timeout: 30_000 });
    await dialogo.getByRole("button", { name: "Enviar 1 arquivo" }).click();
    await expect(dialogo).toBeHidden();
  };

  const arquivoDeTeste = (nome: string) => {
    const caminho = test.info().outputPath(nome);
    writeFileSync(caminho, Buffer.alloc(TAMANHO, 7));
    return caminho;
  };

  test("envia um vídeo em partes até o armazenamento e grava o tamanho real", async ({ page, request }) => {
    const arquivo = arquivoDeTeste("jogo-1.mp4");
    await entrar(page);
    const card = await abrirMaterial(page);

    await card.getByLabel("Escolher arquivos para enviar").setInputFiles(arquivo);
    await confirmarTeste(page);
    const envios = card.getByRole("region", { name: "Envios" });
    await expect(envios.getByText("jogo-1.mp4")).toBeVisible();
    await expect(envios.getByText("Enviado", { exact: true })).toBeVisible({ timeout: 60_000 });

    // Na lista do material, o arquivo aparece já como enviado.
    await expect(card.getByRole("listitem").filter({ hasText: "jogo-1.mp4" }).getByText("Enviado", { exact: true }).last()).toBeVisible();

    const [midia] = await lerTabela<{ id: string; status: string }>(request, sessao, "edition_media", {
      select: "id,status",
      property_id: `eq.${edicao}`,
    });
    expect(midia.status).toBe("enviado");
    const [objeto] = await lerTabela<{ status: string; size_bytes: number }>(request, sessao, "edition_media_objects", {
      select: "status,size_bytes",
      media_id: `eq.${midia.id}`,
      variant: "eq.original",
    });
    expect(objeto).toEqual({ status: "enviado", size_bytes: TAMANHO });

    await envios.getByRole("button", { name: "Limpar enviados" }).click();
    await expect(envios).toBeHidden();
  });

  // Vídeo de verdade (BP-7.06, BP-7.08): H.264 640x360 de 6 s, com uma troca
  // de cena em 3 s (azul liso → padrão de teste) e um tom de 440 Hz. O
  // navegador decodifica, então o teste de capacidade manda processar aqui, e
  // a mídia só fica pronta com análise, miniatura e sinais no armazenamento.
  test("vídeo processado nesta máquina sobe com análise, miniatura e sinais (BP-7.06, BP-7.08)", async ({ page, request }) => {
    await entrar(page);
    const card = await abrirMaterial(page);

    await card.getByLabel("Escolher arquivos para enviar").setInputFiles(VIDEO_CURTO);
    const dialogo = page.getByRole("dialog", { name: "Teste dos vídeos nesta máquina" });
    await expect(dialogo.getByText(/Processa nesta máquina, cerca de/)).toBeVisible({ timeout: 30_000 });
    await dialogo.getByRole("button", { name: "Enviar 1 arquivo" }).click();
    await expect(dialogo).toBeHidden();

    await expect(card.getByRole("listitem").filter({ hasText: "jogo-curto.mp4" }).getByText("Pronto", { exact: true })).toBeVisible({
      timeout: 90_000,
    });

    const [midia] = await lerTabela<{ id: string; status: string }>(request, sessao, "edition_media", {
      select: "id,status",
      property_id: `eq.${edicao}`,
    });
    expect(midia.status).toBe("pronto");
    const objetos = await lerTabela<{ variant: string; status: string; mime_type: string; size_bytes: number }>(
      request,
      sessao,
      "edition_media_objects",
      { select: "variant,status,mime_type,size_bytes", media_id: `eq.${midia.id}`, order: "variant" },
    );
    expect(objetos.map((o) => `${o.variant}:${o.status}:${o.mime_type}`)).toEqual([
      "analise:enviado:video/mp4",
      "miniatura:enviado:image/jpeg",
      "original:enviado:video/mp4",
      "sinais:enviado:application/json",
    ]);
    expect(objetos.every((o) => o.size_bytes > 0)).toBe(true);

    // Os sinais gravados no armazenamento: duração, a troca de cena perto de
    // 3 s e a energia do áudio por segundo.
    const leitura = await request.post(`${supabaseUrl}/functions/v1/midia-r2`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${sessao.token}` },
      data: { acao: "ler", media_id: midia.id, variante: "sinais" },
    });
    expect(leitura.ok(), `ler sinais: ${await leitura.text()}`).toBeTruthy();
    const { url } = (await leitura.json()) as { url: string };
    const sinais = (await (await request.get(url)).json()) as {
      versao: number;
      origem: string;
      duracaoSegundos: number;
      cenas: { trocas: Array<{ t: number }> };
      audio: { dbfs: number[] } | null;
    };
    expect(sinais).toMatchObject({ versao: 1, origem: "navegador" });
    expect(sinais.duracaoSegundos).toBeCloseTo(6, 0);
    expect(sinais.cenas.trocas.some((troca) => Math.abs(troca.t - 3) <= 0.5)).toBe(true);
    expect(sinais.audio?.dbfs.length).toBeGreaterThanOrEqual(5);
  });

  test("foto sobe com a versão de relatório e fica pronta (BP-7.09)", async ({ page, request }) => {
    await entrar(page);
    const card = await abrirMaterial(page);

    // JPEG de verdade, 3200 x 2400, desenhado no próprio navegador: a versão de
    // relatório precisa decodificar a imagem.
    const base64 = await page.evaluate(async () => {
      const tela = document.createElement("canvas");
      tela.width = 3200;
      tela.height = 2400;
      const ctx = tela.getContext("2d")!;
      ctx.fillStyle = "#1d4ed8";
      ctx.fillRect(0, 0, 3200, 2400);
      ctx.fillStyle = "#facc15";
      ctx.fillRect(400, 300, 1600, 1200);
      const blob = await new Promise<Blob>((ok) => tela.toBlob((b) => ok(b!), "image/jpeg", 0.95));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binario = "";
      for (const b of bytes) binario += String.fromCharCode(b);
      return btoa(binario);
    });
    const buffer = Buffer.from(base64, "base64");
    await card.getByLabel("Escolher arquivos para enviar").setInputFiles({ name: "capa.jpg", mimeType: "image/jpeg", buffer });

    const envios = card.getByRole("region", { name: "Envios" });
    await expect(envios.getByText("versão do relatório")).toBeVisible();
    await expect(envios.getByText("Enviado", { exact: true })).toHaveCount(2, { timeout: 60_000 });
    // Com original e versão de relatório no armazenamento, a foto está pronta.
    await expect(card.getByRole("listitem").filter({ hasText: "capa.jpg" }).getByText("Pronto", { exact: true })).toBeVisible();

    const [midia] = await lerTabela<{ id: string; status: string }>(request, sessao, "edition_media", {
      select: "id,status",
      property_id: `eq.${edicao}`,
    });
    expect(midia.status).toBe("pronto");
    const objetos = await lerTabela<{ variant: string; status: string; size_bytes: number; mime_type: string }>(
      request,
      sessao,
      "edition_media_objects",
      { select: "variant,status,size_bytes,mime_type", media_id: `eq.${midia.id}`, order: "variant" },
    );
    expect(objetos.map((o) => `${o.variant}:${o.status}:${o.mime_type}`)).toEqual([
      "original:enviado:image/jpeg",
      "relatorio:enviado:image/webp",
    ]);
    const original = objetos.find((o) => o.variant === "original")!;
    const relatorio = objetos.find((o) => o.variant === "relatorio")!;
    expect(original.size_bytes).toBe(buffer.length);
    expect(relatorio.size_bytes).toBeGreaterThan(0);
    expect(relatorio.size_bytes).toBeLessThan(original.size_bytes);
  });

  test("avisa ao recarregar no meio do envio e retoma sem reenviar a parte que já subiu", async ({ page, request }) => {
    const arquivo = arquivoDeTeste("jogo-2.mp4");
    const dialogos: string[] = [];
    page.on("dialog", (d) => {
      dialogos.push(d.type());
      void d.accept();
    });

    // Segura a parte 2 até a página recarregar: simula a conexão caindo no meio.
    let soltar: () => void = () => undefined;
    const solta = new Promise<void>((ok) => (soltar = ok));
    let parte2Pedida = false;
    await page.route(/partNumber=2/, async (rota) => {
      if (rota.request().method() !== "PUT") return rota.continue();
      parte2Pedida = true;
      await solta;
      await rota.abort().catch(() => undefined);
    });

    await entrar(page);
    let card = await abrirMaterial(page);
    const parte1 = page.waitForResponse((r) => /partNumber=1/.test(r.url()) && r.request().method() === "PUT");
    await card.getByLabel("Escolher arquivos para enviar").setInputFiles(arquivo);
    await confirmarTeste(page);
    expect((await parte1).ok()).toBeTruthy();
    await expect.poll(() => parte2Pedida).toBe(true);

    await page.reload();
    soltar();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    expect(dialogos, "aviso ao sair com envio em andamento (D4)").toContain("beforeunload");

    const partesDepois: string[] = [];
    page.on("request", (r) => {
      const m = r.url().match(/partNumber=(\d+)/);
      if (m && r.method() === "PUT") partesDepois.push(m[1]);
    });

    card = await abrirMaterial(page);
    const envios = card.getByRole("region", { name: "Envios" });
    await expect(envios.getByText("Interrompido")).toBeVisible();
    await expect(envios.getByText(/Escolha o mesmo arquivo para continuar/)).toBeVisible();
    await envios.getByLabel("Escolher de novo o arquivo jogo-2.mp4").setInputFiles(arquivo);
    await expect(envios.getByText("Enviado", { exact: true })).toBeVisible({ timeout: 60_000 });
    expect(partesDepois, "na retomada só a parte que faltava").toEqual(["2"]);

    const [midia] = await lerTabela<{ id: string; status: string }>(request, sessao, "edition_media", {
      select: "id,status",
      property_id: `eq.${edicao}`,
    });
    expect(midia.status).toBe("enviado");
    const [objeto] = await lerTabela<{ size_bytes: number }>(request, sessao, "edition_media_objects", {
      select: "size_bytes",
      media_id: `eq.${midia.id}`,
      variant: "eq.original",
    });
    expect(objeto.size_bytes).toBe(TAMANHO);
  });
});
