// Guia de cada tela no primeiro uso (BP-49, docs/business/primeiros-passos.md).
//
// As telas do guia "Primeiros passos" mostram um painel que explica para que
// servem e por onde começar. Ele abre sozinho até o membro dispensar (tabela
// `user_page_guides`, 0050), abre sempre que a pessoa chega por um passo do
// guia (`?passo=`) e volta pelo botão "Como funciona esta tela".
//
// O identificador da tela é gravado no banco: só letras minúsculas, dígitos e
// hífen (o banco confere o mesmo formato). Renomear um id faz o guia daquela
// tela reaparecer para quem já o tinha dispensado.

import type { TipoDeCliente } from "@/lib/permissoes";

export type IdDaTela =
  | "configuracoes"
  | "projetos"
  | "projeto-cotas"
  | "patrocinadores"
  | "pipeline"
  | "propostas"
  | "contratos"
  | "entregas"
  | "equipe"
  | "portal-acesso";

export type GuiaDaTela = {
  /** Nome da tela, como no menu. */
  titulo: string;
  /** Para que a tela serve, em uma ou duas frases. */
  oQueE: string;
  /** Por onde começar, na ordem. */
  comoComecar: string[];
};

type Textos = { agencia: GuiaDaTela; marca?: GuiaDaTela };

const GUIAS: Record<IdDaTela, Textos> = {
  configuracoes: {
    agencia: {
      titulo: "Configurações",
      oQueE: "Dados da organização e identidade visual. As cores e o logo vão para propostas, contratos e relatórios.",
      comoComecar: [
        "Envie o logo e escolha as cores da organização.",
        "Confira o nome e os dados de contato que aparecem nos documentos.",
      ],
    },
    marca: {
      titulo: "Configurações",
      oQueE: "Dados da organização e identidade visual. As cores e o logo vão para relatórios e documentos.",
      comoComecar: [
        "Envie o logo e escolha as cores da organização.",
        "Confira o nome e os dados de contato que aparecem nos documentos.",
      ],
    },
  },
  projetos: {
    agencia: {
      titulo: "Projetos",
      oQueE: "O time, evento, campeonato ou atleta que você oferece aos patrocinadores. Cotas, contratos e entregas partem do projeto.",
      comoComecar: [
        "Clique em Novo projeto e preencha nome, categoria e público.",
        "Abra o projeto para montar as cotas de patrocínio na aba Cotas.",
        "Projetos que se repetem a cada ano viram temporadas dentro do mesmo projeto.",
      ],
    },
    marca: {
      titulo: "Projetos",
      oQueE: "O time, evento ou atleta em que a sua marca aparece. Cotas, contratos e entregas partem do projeto.",
      comoComecar: [
        "Clique em Novo projeto e cadastre o que a sua marca patrocina.",
        "Abra o projeto para registrar a cota comprada na aba Cotas.",
      ],
    },
  },
  "projeto-cotas": {
    agencia: {
      titulo: "Cotas do projeto",
      oQueE: "As cotas são os pacotes que você vende: valor, número de vagas e os ativos que cada uma inclui.",
      comoComecar: [
        "Clique em Nova cota ou use um dos templates rápidos (Master, Ouro, Prata...).",
        "Defina valor e vagas e marque os ativos inclusos. Sem ativo no projeto, crie um ali mesmo em Novo ativo.",
        "Depois, as cotas entram nas propostas e nos contratos.",
      ],
    },
    marca: {
      titulo: "Cotas do projeto",
      oQueE: "A cota é o pacote que a sua marca comprou: valor e as contrapartidas que o projeto entrega.",
      comoComecar: [
        "Clique em Nova cota e informe o valor pago.",
        "Marque os ativos inclusos. Sem ativo no projeto, crie um ali mesmo em Novo ativo.",
      ],
    },
  },
  patrocinadores: {
    agencia: {
      titulo: "Patrocinadores",
      oQueE: "As empresas que você quer captar ou já patrocinam, com os contatos de quem decide.",
      comoComecar: [
        "Clique em Nova conta e preencha a empresa e o segmento.",
        "Cadastre os contatos: eles recebem propostas e acessam o portal.",
      ],
    },
    marca: {
      titulo: "Marcas",
      oQueE: "A sua marca, ou as marcas do grupo, que aparecem nos contratos e relatórios.",
      comoComecar: [
        "Clique em Nova conta e cadastre a sua marca.",
        "Se o grupo tem mais de uma marca, cadastre cada uma separadamente.",
      ],
    },
  },
  pipeline: {
    agencia: {
      titulo: "Pipeline comercial",
      oQueE: "O funil das negociações com patrocinadores, do primeiro contato ao fechamento.",
      comoComecar: [
        "Clique em Nova oportunidade e escolha o patrocinador e o projeto.",
        "Mova o card entre as etapas conforme a negociação avança.",
        "Ao ganhar, gere a proposta ou o contrato a partir da oportunidade.",
      ],
    },
  },
  propostas: {
    agencia: {
      titulo: "Propostas",
      oQueE: "Propostas montadas com as cotas e os ativos do projeto, com PDF para enviar ao patrocinador.",
      comoComecar: [
        "Clique em Nova proposta e escolha o patrocinador e o projeto.",
        "Inclua as cotas ou os ativos, revise os valores e gere o PDF.",
        "Proposta aceita vira contrato.",
      ],
    },
  },
  contratos: {
    agencia: {
      titulo: "Contratos",
      oQueE: "O contrato fechado com o patrocinador. Ele gera as parcelas a receber e as entregas a cumprir.",
      comoComecar: [
        "Clique em Novo contrato, ou converta uma oportunidade ganha ou uma proposta aceita.",
        "Informe valor, vigência e forma de pagamento: as parcelas saem disso.",
        "Anexe o arquivo assinado quando tiver.",
      ],
    },
    marca: {
      titulo: "Contratos",
      oQueE: "O contrato de patrocínio da sua marca. Ele gera as parcelas a pagar e organiza as contrapartidas a cobrar.",
      comoComecar: [
        "Clique em Novo contrato e escolha a marca e o projeto.",
        "Informe valor, vigência e forma de pagamento: as parcelas saem disso.",
      ],
    },
  },
  entregas: {
    agencia: {
      titulo: "Entregas",
      oQueE: "As contrapartidas dos contratos: o que foi prometido ao patrocinador e a comprovação de cada uma.",
      comoComecar: [
        "Clique em Nova entrega e informe o contrato e a data prevista.",
        "Anexe fotos e links como comprovação e envie para aprovação do patrocinador.",
      ],
    },
    marca: {
      titulo: "Entregas",
      oQueE: "As contrapartidas que o projeto deve entregar à sua marca.",
      comoComecar: [
        "Clique em Nova entrega e cadastre o que o contrato prevê.",
        "Confira as comprovações e aprove o que foi entregue.",
      ],
    },
  },
  equipe: {
    agencia: {
      titulo: "Equipe",
      oQueE: "Quem trabalha na organização e o que cada um acessa.",
      comoComecar: [
        "Convide as pessoas por e-mail ou crie a conta delas.",
        "Escolha o papel de cada uma: comercial, operacional ou financeiro.",
      ],
    },
  },
  "portal-acesso": {
    agencia: {
      titulo: "Acessos ao Portal",
      oQueE: "O portal deixa o patrocinador acompanhar contratos, entregas e relatórios sem entrar no seu painel.",
      comoComecar: [
        "Clique em Autorizar novo acesso, escolha o patrocinador e informe o e-mail de quem vai acessar.",
        "Você pode revogar o acesso quando quiser.",
      ],
    },
  },
};

/** Texto do guia da tela para o tipo de cliente; a marca herda o da agência onde não há texto próprio. */
export function guiaDaTela(tela: IdDaTela, clientType: TipoDeCliente): GuiaDaTela {
  const textos = GUIAS[tela];
  return (clientType === "marca" && textos.marca) || textos.agencia;
}

/** Todas as telas que têm guia (o banco guarda só estes ids). */
export const TELAS_COM_GUIA = Object.keys(GUIAS) as IdDaTela[];

/** Mesmo formato conferido pela `user_page_guides_page_formato` (0050). */
export const FORMATO_DO_ID_DA_TELA = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * O painel abre quando a pessoa chega por um passo do guia, quando pede pelo
 * botão, ou sozinho enquanto ela não dispensou. Sem saber se dispensou (ainda
 * carregando ou erro), não abre sozinho: melhor faltar que piscar.
 */
export function painelAberto(estado: {
  pedidoPeloBotao: boolean;
  veioDoGuia: boolean;
  dispensado: boolean | null;
}): boolean {
  return estado.pedidoPeloBotao || estado.veioDoGuia || estado.dispensado === false;
}
