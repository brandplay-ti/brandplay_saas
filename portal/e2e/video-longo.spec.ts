import { statSync } from "node:fs";
import { basename } from "node:path";
import { expect, test } from "@playwright/test";
import { anonKey, apagarProjeto, criarProjeto, entrar, lerTabela, sessaoDoOwner, supabaseUrl, type Sessao } from "./helpers/midiaDaEdicao";

// Medição de vídeo longo no navegador (BP-7.08): memória da página, espaço
// usado no OPFS e tempo do preparo, com um arquivo que não vai para o
// repositório. Roda só à mão, com o MinIO de pé (como o envio-de-midia):
//
//   E2E_MIDIA=1 E2E_VIDEO_LONGO=/caminho/do/video.mp4 [E2E_CANAL=chrome] \
//     npx playwright test e2e/video-longo.spec.ts --project=chromium
//
// E2E_CANAL=chrome usa o Chrome instalado, com a decodificação por hardware
// que o cliente tem; o Chromium do Playwright pode não ter. A medição sai no
// terminal e como anexo do teste (medicao.json). Procedimento e resultados em
// docs/runbooks/bancada-de-video.md.

const arquivo = process.env.E2E_VIDEO_LONGO ?? "";
const AMOSTRA_MS = 10_000;

test.use({ channel: process.env.E2E_CANAL || undefined });

test.describe("Material da edição — vídeo longo processado no navegador (BP-7.08)", () => {
  test.skip(!anonKey, "precisa de E2E_SUPABASE_ANON_KEY (ou VITE_PUBLIC_SUPABASE_ANON_KEY) do stack local");
  test.skip(!process.env.E2E_MIDIA || !arquivo, "precisa de E2E_MIDIA=1, E2E_VIDEO_LONGO e do MinIO local");
  test.setTimeout(3 * 60 * 60_000);

  let sessao: Sessao;
  let raiz: string;
  let edicao: string;
  const sufixo = Date.now().toString(36);

  test.beforeEach(async ({ request }) => {
    sessao = await sessaoDoOwner(request);
    raiz = await criarProjeto(request, sessao, { name: `E2E Longo ${sufixo}` });
    edicao = await criarProjeto(request, sessao, { name: `E2E Longo ${sufixo} 2026`, parent_property_id: raiz, season_year: 2026 });
  });

  test.afterEach(async ({ request }) => {
    if (edicao) await apagarProjeto(request, sessao, edicao);
    if (raiz) await apagarProjeto(request, sessao, raiz);
  });

  test("prepara e envia um vídeo longo, medindo memória e OPFS", async ({ page, request }, info) => {
    const nome = basename(arquivo);
    const tamanho = statSync(arquivo).size;
    await entrar(page);
    await page.goto(`/dashboard/propriedades/${edicao}`);
    await page.getByRole("tab", { name: "Material" }).click();
    const card = page.getByRole("tabpanel", { name: "Material" });

    const inicioDoTeste = Date.now();
    await card.getByLabel("Escolher arquivos para enviar").setInputFiles(arquivo);
    const dialogo = page.getByRole("dialog", { name: "Teste dos vídeos nesta máquina" });
    const destino = dialogo.getByText(/Processa nesta máquina, cerca de|Processa no servidor|Fica para o próximo envio/);
    await expect(destino).toBeVisible({ timeout: 120_000 });
    const decisao = (await destino.textContent())?.trim() ?? "";
    const segundosDoTeste = (Date.now() - inicioDoTeste) / 1000;
    expect(decisao, "o vídeo precisa ser processado nesta máquina para a medição valer").toMatch(/Processa nesta máquina/);
    await dialogo.getByRole("button", { name: "Enviar 1 arquivo" }).click();

    const inicio = Date.now();
    const amostras: Array<{ s: number; heapMB: number | null; opfsMB: number | null; etapa: string }> = [];
    const linha = card.getByRole("listitem").filter({ hasText: nome });
    const envios = card.getByRole("region", { name: "Envios" });
    for (;;) {
      const m = await page.evaluate(async () => {
        const memoria = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
        const espaco = await navigator.storage.estimate();
        return { heap: memoria ? memoria.usedJSHeapSize : null, usado: espaco.usage ?? null };
      });
      const etapa = ((await envios.textContent().catch(() => "")) ?? "").replace(/\s+/g, " ").slice(0, 160);
      const amostra = {
        s: Math.round((Date.now() - inicio) / 1000),
        heapMB: m.heap === null ? null : Math.round(m.heap / 1e6),
        opfsMB: m.usado === null ? null : Math.round(m.usado / 1e6),
        etapa,
      };
      amostras.push(amostra);
      console.log(JSON.stringify(amostra));
      if (await linha.getByText("Pronto", { exact: true }).isVisible()) break;
      if (await linha.getByText("Erro", { exact: true }).isVisible()) throw new Error(`a mídia falhou: ${etapa}`);
      await page.waitForTimeout(AMOSTRA_MS);
    }
    const segundosAtePronto = (Date.now() - inicio) / 1000;

    const [midia] = await lerTabela<{ id: string; status: string }>(request, sessao, "edition_media", {
      select: "id,status",
      property_id: `eq.${edicao}`,
    });
    expect(midia.status).toBe("pronto");
    const objetos = await lerTabela<{ variant: string; size_bytes: number; mime_type: string }>(request, sessao, "edition_media_objects", {
      select: "variant,size_bytes,mime_type",
      media_id: `eq.${midia.id}`,
      status: "eq.enviado",
      order: "variant",
    });
    expect(objetos.map((o) => o.variant)).toEqual(["analise", "miniatura", "original", "sinais"]);
    expect(objetos.find((o) => o.variant === "original")?.size_bytes).toBe(tamanho);

    const leitura = await request.post(`${supabaseUrl}/functions/v1/midia-r2`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${sessao.token}` },
      data: { acao: "ler", media_id: midia.id, variante: "sinais" },
    });
    expect(leitura.ok()).toBeTruthy();
    const sinais = (await (await request.get(((await leitura.json()) as { url: string }).url)).json()) as {
      duracaoSegundos: number;
      cenas: { trocas: unknown[] };
      audio: { dbfs: number[] } | null;
    };

    // Depois do envio, a versão de análise guardada no OPFS é apagada.
    const opfsNoFim = await page.evaluate(async () => (await navigator.storage.estimate()).usage ?? null);
    const heaps = amostras.map((a) => a.heapMB).filter((v): v is number => v !== null);
    const opfs = amostras.map((a) => a.opfsMB).filter((v): v is number => v !== null);
    const medicao = {
      arquivo: nome,
      tamanhoMB: Math.round(tamanho / 1e6),
      navegador: `${info.project.name}${process.env.E2E_CANAL ? ` (${process.env.E2E_CANAL})` : ""}`,
      decisao,
      segundosDoTeste: Math.round(segundosDoTeste),
      segundosAtePronto: Math.round(segundosAtePronto),
      picoDeHeapMB: heaps.length ? Math.max(...heaps) : null,
      picoDeOpfsMB: opfs.length ? Math.max(...opfs) : null,
      opfsNoFimMB: opfsNoFim === null ? null : Math.round(opfsNoFim / 1e6),
      objetosMB: Object.fromEntries(objetos.map((o) => [o.variant, Math.round(o.size_bytes / 1e3) / 1e3])),
      sinais: { duracaoSegundos: sinais.duracaoSegundos, trocas: sinais.cenas.trocas.length, segundosDeAudio: sinais.audio?.dbfs.length ?? 0 },
      amostras,
    };
    console.log(JSON.stringify({ ...medicao, amostras: undefined }, null, 2));
    await info.attach("medicao.json", { body: JSON.stringify(medicao, null, 2), contentType: "application/json" });
  });
});
