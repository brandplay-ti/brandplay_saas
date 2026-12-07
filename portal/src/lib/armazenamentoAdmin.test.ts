import { describe, expect, it } from "vitest";
import {
  arvoreDeProjetos,
  centavosDoPreco,
  formatarCrescimento,
  pontosDaEvolucao,
  temHistorico,
  type EvolucaoDoArmazenamento,
  filtrarClientes,
  filtrosParaRpc,
  idCurto,
  indicadoresDaPlataforma,
  limitesDaFaixaDeArquivo,
  linhasDoCsv,
  ordenarClientes,
  rotuloDoFormato,
  rotuloDoProjeto,
  rotuloDoProjetoComNome,
  rotuloDaEdicao,
  pastasDaEdicao,
  nomeDoUsuario,
  type NomesDoArmazenamento,
  type ClienteDoArmazenamento,
  type FiltrosDosClientes,
  rotuloDoUso,
  rotuloDosProblemas,
  separarAlertas,
  type AlertaDeArmazenamento,
} from "./armazenamentoAdmin";

const GB = 1_000_000_000;

const cliente = (parcial: Partial<ClienteDoArmazenamento>): ClienteDoArmazenamento => ({
  organization_id: "org",
  name: "Cliente",
  client_type: "agencia",
  plan_id: "pro",
  plan_name: "Pro",
  subscription_status: "ativa",
  total_bytes: 0,
  video_bytes: 0,
  foto_bytes: 0,
  arquivos: 0,
  objetos: 0,
  projetos_com_arquivos: 0,
  ultimo_envio_em: null,
  arquivos_com_erro: 0,
  envios_parados: 0,
  ...parcial,
});

const AGORA = new Date("2026-12-01T12:00:00Z");

const alfa = cliente({
  organization_id: "a",
  name: "Alfa Esportes",
  total_bytes: 50 * GB,
  arquivos: 10,
  ultimo_envio_em: "2026-11-30T10:00:00Z",
});
const beta = cliente({
  organization_id: "b",
  name: "Beta Marca",
  client_type: "marca",
  plan_id: "basico",
  subscription_status: null,
  total_bytes: 500_000_000,
  arquivos: 40,
  ultimo_envio_em: "2026-05-01T10:00:00Z",
  envios_parados: 1,
});
const gama = cliente({ organization_id: "c", name: "Gama", total_bytes: 0 });

const semFiltro: FiltrosDosClientes = {
  busca: "",
  planId: "todos",
  status: "todos",
  tipo: "todos",
  faixa: "todas",
  comErro: false,
  semEnvio: false,
};

describe("filtrarClientes", () => {
  it("sem filtro devolve todos", () => {
    expect(filtrarClientes([alfa, beta, gama], semFiltro, AGORA)).toHaveLength(3);
  });

  it("busca pelo nome, sem diferença de maiúsculas", () => {
    expect(filtrarClientes([alfa, beta], { ...semFiltro, busca: "  beta " }, AGORA)).toEqual([beta]);
  });

  it("filtra por plano, tipo e assinatura (inclusive sem assinatura)", () => {
    expect(filtrarClientes([alfa, beta], { ...semFiltro, planId: "basico" }, AGORA)).toEqual([beta]);
    expect(filtrarClientes([alfa, beta], { ...semFiltro, tipo: "marca" }, AGORA)).toEqual([beta]);
    expect(filtrarClientes([alfa, beta], { ...semFiltro, status: "sem_assinatura" }, AGORA)).toEqual([beta]);
    expect(filtrarClientes([alfa, beta], { ...semFiltro, status: "ativa" }, AGORA)).toEqual([alfa]);
  });

  it("filtra por faixa de tamanho", () => {
    expect(filtrarClientes([alfa, beta, gama], { ...semFiltro, faixa: "ate_1gb" }, AGORA)).toEqual([beta, gama]);
    expect(filtrarClientes([alfa, beta, gama], { ...semFiltro, faixa: "10gb_100gb" }, AGORA)).toEqual([alfa]);
  });

  it("com erro conta envio parado; sem envio inclui quem nunca enviou", () => {
    expect(filtrarClientes([alfa, beta], { ...semFiltro, comErro: true }, AGORA)).toEqual([beta]);
    expect(filtrarClientes([alfa, beta, gama], { ...semFiltro, semEnvio: true }, AGORA)).toEqual([beta, gama]);
  });
});

describe("ordenarClientes", () => {
  it("ordena por total, arquivos, envio recente e nome", () => {
    const lista = [beta, gama, alfa];
    expect(ordenarClientes(lista, "total").map((c) => c.name)).toEqual(["Alfa Esportes", "Beta Marca", "Gama"]);
    expect(ordenarClientes(lista, "arquivos")[0]).toBe(beta);
    expect(ordenarClientes(lista, "recente").map((c) => c.organization_id)).toEqual(["a", "b", "c"]);
    expect(ordenarClientes(lista, "nome")[0]).toBe(alfa);
    expect(lista[0]).toBe(beta); // não muda a lista original
  });
});

describe("indicadoresDaPlataforma", () => {
  it("soma bytes e arquivos e conta acima do limite e com erro", () => {
    expect(indicadoresDaPlataforma([alfa, beta, gama], 10 * GB)).toEqual({
      totalBytes: 50 * GB + 500_000_000,
      arquivos: 50,
      clientesComArquivos: 2,
      acimaDoLimite: 1,
      comErro: 1,
    });
  });

  it("limite zero desliga a contagem", () => {
    expect(indicadoresDaPlataforma([alfa], 0).acimaDoLimite).toBe(0);
  });
});

describe("linhasDoCsv", () => {
  it("traz o tamanho em bytes e na formatação da D1", () => {
    const [linha] = linhasDoCsv([alfa], () => "Agência");
    expect(linha["Total (bytes)"]).toBe(50 * GB);
    expect(linha.Total).toBe("50,0 GB");
    expect(linha.Tipo).toBe("Agência");
  });
});

describe("rótulos", () => {
  it("mostra projeto e edição por número, nunca nome", () => {
    expect(rotuloDoProjeto(3)).toBe("Projeto 3");
    expect(rotuloDoProjeto(3, 2)).toBe("Projeto 3 › Edição 3.2");
    expect(rotuloDoProjeto(null)).toBe("Projeto sem número");
  });

  it("formato pelo subtipo do MIME", () => {
    expect(rotuloDoFormato("video/mp4")).toBe("MP4");
    expect(rotuloDoFormato("video/x-matroska")).toBe("MATROSKA");
    expect(rotuloDoFormato(null)).toBe("—");
  });

  it("id curto com 8 caracteres", () => {
    expect(idCurto("e5000000-0000-4000-8000-000000000001")).toBe("e5000000");
  });
});

describe("arvoreDeProjetos", () => {
  it("agrupa edições sob o projeto, na ordem dos números", () => {
    const arvore = arvoreDeProjetos([
      { property_id: "p2", raiz_id: "p2", projeto_numero: 2, edicao_numero: null, bytes: 5, arquivos: 1 },
      { property_id: "e12", raiz_id: "p1", projeto_numero: 1, edicao_numero: 2, bytes: 30, arquivos: 3 },
      { property_id: "e11", raiz_id: "p1", projeto_numero: 1, edicao_numero: 1, bytes: 10, arquivos: 1 },
      { property_id: "p1", raiz_id: "p1", projeto_numero: 1, edicao_numero: null, bytes: 1, arquivos: 1 },
    ]);
    expect(arvore.map((p) => p.projeto_numero)).toEqual([1, 2]);
    expect(arvore[0].bytes).toBe(41);
    expect(arvore[0].arquivos).toBe(5);
    expect(arvore[0].edicoes.map((e) => e.property_id)).toEqual(["p1", "e11", "e12"]);
  });

  it("projeto fora da árvore vira grupo próprio no fim", () => {
    const arvore = arvoreDeProjetos([
      { property_id: "x", raiz_id: null, projeto_numero: null, edicao_numero: null, bytes: 1, arquivos: 1 },
      { property_id: "p1", raiz_id: "p1", projeto_numero: 1, edicao_numero: null, bytes: 1, arquivos: 1 },
    ]);
    expect(arvore.map((p) => p.chave)).toEqual(["p1", "sem-numero:x"]);
  });
});

describe("filtros da lista de arquivos", () => {
  it("faixa vira min e max inclusivos", () => {
    expect(limitesDaFaixaDeArquivo("todas")).toEqual({});
    expect(limitesDaFaixaDeArquivo("ate_10mb")).toEqual({ max_bytes: 9_999_999 });
    expect(limitesDaFaixaDeArquivo("1gb_10gb")).toEqual({ min_bytes: GB, max_bytes: 10 * GB - 1 });
    expect(limitesDaFaixaDeArquivo("acima_10gb")).toEqual({ min_bytes: 10 * GB });
  });

  it("tira os vazios antes da RPC, mantendo false", () => {
    expect(
      filtrosParaRpc({ tipo: "video", formato: undefined, enviado_de: "", arquivados: false, min_bytes: Number.NaN }),
    ).toEqual({ tipo: "video", arquivados: false });
  });
});

describe("evolução do armazenamento (BP-54.08)", () => {
  const evolucao = (bytes: Array<number | null>): EvolucaoDoArmazenamento => ({
    meses: bytes.length,
    serie: bytes.map((b, i) => ({
      mes: `2026-${String(i + 10).padStart(2, "0")}`,
      dia: b === null ? null : `2026-${String(i + 10).padStart(2, "0")}-28`,
      bytes: b,
      video_bytes: b,
      foto_bytes: null,
      documento_bytes: null,
    })),
    atual: null,
    base_do_mes: null,
    crescimento_mes_bytes: null,
    custo_visivel: false,
    preco_gb_mes_centavos: null,
    custo_centavos: null,
  });

  it("formata o crescimento com sinal e a D1", () => {
    expect(formatarCrescimento(1_500_000_000)).toBe("+1,5 GB");
    expect(formatarCrescimento(-200_000_000)).toBe("−200 MB");
    expect(formatarCrescimento(0)).toBe("Sem variação");
    expect(formatarCrescimento(null)).toBe("—");
  });

  it("reconhece série sem nenhum registro", () => {
    expect(temHistorico(evolucao([null, null]))).toBe(false);
    expect(temHistorico(evolucao([null, 10]))).toBe(true);
    expect(temHistorico(null)).toBe(false);
  });

  it("monta os pontos do gráfico mantendo o mês vazio", () => {
    expect(pontosDaEvolucao(evolucao([null, 2_000_000_000]))).toEqual([
      { mes: "out/26", bytes: null },
      { mes: "nov/26", bytes: 2_000_000_000 },
    ]);
  });

  it("converte o preço do campo em centavos", () => {
    expect(centavosDoPreco("0.08")).toBe(8);
    expect(centavosDoPreco("1.5")).toBe(150);
    expect(centavosDoPreco("")).toBeNull();
    expect(centavosDoPreco("-1")).toBeNull();
  });
});

describe("alertas de armazenamento (BP-54.20)", () => {
  const alerta = (parcial: Partial<AlertaDeArmazenamento>): AlertaDeArmazenamento => ({
    organization_id: "org",
    name: "Org",
    plan_name: "Pro",
    uso_bytes: 0,
    limite_bytes: 100 * GB,
    percentual: 0,
    arquivos_com_erro: 0,
    envios_parados: 0,
    ...parcial,
  });

  it("separa perto do limite e envios com problema, e o mesmo cliente pode estar nos dois", () => {
    const cheio = alerta({ organization_id: "a", uso_bytes: 85 * GB, percentual: 85, arquivos_com_erro: 1 });
    const erro = alerta({ organization_id: "b", percentual: 10, envios_parados: 2 });
    const semTeto = alerta({ organization_id: "c", limite_bytes: null, percentual: null, arquivos_com_erro: 3 });
    const { pertoDoLimite, comProblema } = separarAlertas([cheio, erro, semTeto]);
    expect(pertoDoLimite.map((a) => a.organization_id)).toEqual(["a"]);
    expect(comProblema.map((a) => a.organization_id)).toEqual(["a", "b", "c"]);
  });

  it("rótulos de uso e de problemas", () => {
    expect(rotuloDoUso(alerta({ uso_bytes: 85 * GB, percentual: 85 }))).toBe("85,0 GB de 100,0 GB (85%)");
    expect(rotuloDoUso(alerta({ uso_bytes: 2 * GB, limite_bytes: null, percentual: null }))).toBe("2,0 GB");
    expect(rotuloDosProblemas(alerta({ arquivos_com_erro: 2, envios_parados: 1 }))).toBe("2 com erro · 1 parado");
    expect(rotuloDosProblemas(alerta({ envios_parados: 3 }))).toBe("3 parados");
  });
});

describe("nomes com sessão de suporte (BP-54.17)", () => {
  const nomes: NomesDoArmazenamento = {
    projetos: { raiz: "Copa Sul", ed1: "Edição 2025" },
    pastas: [
      { id: "p2", property_id: "ed1", nome: "Treinos", arquivada: true },
      { id: "p1", property_id: "ed1", nome: "Jogos", arquivada: false },
      { id: "p3", property_id: "outra", nome: "Bastidores", arquivada: false },
    ],
    arquivos: {},
    envios_por_usuario: [],
  };

  it("sem nomes, continua pelo número", () => {
    expect(rotuloDoProjetoComNome(3, 2, { raiz_id: "raiz", property_id: "ed1" }, null)).toBe("Projeto 3 › Edição 3.2");
  });

  it("com nomes, projeto e edição pelo nome", () => {
    expect(rotuloDoProjetoComNome(3, 2, { raiz_id: "raiz", property_id: "ed1" }, nomes)).toBe("Copa Sul › Edição 2025");
    expect(rotuloDoProjetoComNome(3, null, { raiz_id: "raiz", property_id: "raiz" }, nomes)).toBe("Copa Sul");
  });

  it("nome que falta cai no número, sem misturar ids de fora", () => {
    expect(rotuloDoProjetoComNome(3, 4, { raiz_id: "raiz", property_id: "sumida" }, nomes)).toBe("Copa Sul › Edição 3.4");
    expect(rotuloDoProjetoComNome(5, null, { raiz_id: "outra-raiz" }, nomes)).toBe("Projeto 5");
    expect(rotuloDoProjetoComNome(null, null, { raiz_id: null, property_id: "raiz" }, nomes)).toBe("Copa Sul");
  });

  it("edição na árvore", () => {
    expect(rotuloDaEdicao(3, null, "raiz", nomes)).toBe("Direto no projeto");
    expect(rotuloDaEdicao(3, 2, "ed1", nomes)).toBe("Edição 2025");
    expect(rotuloDaEdicao(3, 2, "ed1", null)).toBe("Edição 3.2");
  });

  it("pastas da edição, ativas primeiro", () => {
    expect(pastasDaEdicao(nomes, "ed1").map((p) => p.nome)).toEqual(["Jogos", "Treinos"]);
    expect(pastasDaEdicao(nomes, null)).toHaveLength(3);
    expect(pastasDaEdicao(null, "ed1")).toEqual([]);
  });

  it("quem enviou, sem e-mail", () => {
    expect(nomeDoUsuario({ user_id: "u1", nome: " Ana " })).toBe("Ana");
    expect(nomeDoUsuario({ user_id: "u1", nome: null })).toBe("Sem nome no perfil");
    expect(nomeDoUsuario({ user_id: null, nome: null })).toBe("Sem autor registrado");
  });
});
