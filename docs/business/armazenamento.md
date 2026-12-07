# Armazenamento de arquivos

Regras de negócio do armazenamento de arquivos dos clientes e de como ele
aparece na plataforma. Decisão de arquitetura na ADR-0017; plano, telas e
demandas (BP-54) em `docs/architecture/plano-armazenamento-admin.md`;
operação do R2 em `docs/runbooks/armazenamento-r2.md`.

## Onde os arquivos ficam

- Todo arquivo de cliente fica no **Cloudflare R2**. O Supabase Storage deixa
  de receber arquivo novo e os que já estão lá migram para o R2 (BP-54,
  fase 3). Até a migração terminar, os dois convivem.
- O caminho do objeto é montado no banco **só com identificadores**, nunca
  com nome de arquivo nem id de usuário:

  ```
  <organizacao_id>/<projeto_raiz_id>/<edicao_id>/<midia_id>/<variante>
  ```

  É o caminho da mídia da edição desde a 0049. Arquivo que não pertence a
  projeto (contrato, proposta, documento do patrocinador, logo) segue o
  esquema da decisão D-D do plano.
- **Quem enviou** cada arquivo fica só no banco (`created_by`), nunca no
  caminho.
- O bucket do R2 é **sempre privado**, inclusive para o que aparece em página
  pública (ADR-0018). O media kit (`/p/:slug`) e o relatório (`/r/:slug`)
  recebem URL assinada de uma função que decide no banco o que é público:
  projeto publicado, nada marcado com menores. Despublicar encerra o acesso
  em até 2 horas. Link de imagem copiado da página para de abrir.
- Foto de projeto e de ativo ganha, no envio, as versões `miniatura`
  (720 px) e `exibicao` (1.920 px). A página pública só recebe as versões,
  nunca o original. As versões contam no armazenamento do cliente.

## Tamanho que conta

O tamanho de um arquivo é o lido no R2 pelo servidor depois do envio
(`size_bytes`), nunca o informado pelo navegador (ADR-0015, RNF2). Só conta
objeto com status `enviado`. Um arquivo pode ter mais de um objeto (original e
versões, como a `relatorio` das fotos); o tamanho do arquivo é a soma deles.

## Limite do plano

Decisão do produto (2026-12-06, BP-54.19, migration 0065): **todo plano tem
100 GB de armazenamento, e o limite bloqueia**.

- **O que conta:** a soma do tamanho real (seção anterior) de tudo o que a
  organização guarda no R2: mídia das edições (com as variantes `analise`,
  `miniatura`, `relatorio`) e os demais arquivos (contratos, propostas,
  documentos, logos, fotos, PDFs gerados, com as versões de foto). Arquivados
  contam, porque continuam ocupando o R2. Envio em andamento só conta quando
  termina.
- **O que bloqueia:** o **início** de um envio novo, quando o uso já chegou a
  100 GB ou quando o arquivo (pelo tamanho que o navegador informa) não cabe
  no que resta. Vale também para recomeçar um envio de mídia que deu erro e
  para gerar o PDF de contrato ou proposta. A mensagem diz o uso e o limite e
  pede para apagar arquivos.
- **O que não bloqueia:** envio que já começou termina, mesmo que outro
  envio simultâneo passe do limite (o uso pode ultrapassar os 100 GB por pouco
  nesse caso). Versões de foto e variantes da mídia, geradas a partir de um
  original já aceito, também não bloqueiam, mas contam. A migração dos
  arquivos antigos do Supabase Storage (BP-54.15) passa fora do limite.
- **Ninguém perde nada:** acima do limite, o cliente continua vendo e baixando
  tudo; só não envia arquivo novo. Apagar arquivos libera espaço na hora.
- **Onde aparece:** no cartão do plano, em Plano e cobrança (`X de 100,0 GB`),
  no catálogo de planos e na lista de planos do `/admin`. O superadmin muda o
  teto de um plano em `/admin/planos` (em GB; vazio = sem limite).
- **Alerta para a plataforma** (BP-54.20): a Visão geral do `/admin` lista os
  clientes a partir de **80%** do limite e os que têm envio com erro ou parado
  há mais de 24 horas, com atalho para o armazenamento do cliente. Só números
  e o nome da organização, sem nome de arquivo ou projeto.
- **Troca de plano** é recusada se o armazenamento atual não couber no plano
  novo, como projetos e usuários. Hoje todos os planos têm o mesmo teto.

## Como o tamanho aparece na tela

O banco guarda bytes. A tela **nunca** mostra bytes. A conversão é em base
decimal (1 GB = 1.000 MB = 1.000.000.000 bytes, como o R2 cobra):

| Tamanho | Exibição | Exemplos |
|---|---|---|
| A partir de 1 GB | GB com 1 casa decimal | `1,0 GB`, `12,5 GB`, `1.240,3 GB` |
| Abaixo de 1 GB | MB inteiro | `100 MB`, `999 MB` |
| Abaixo de 1 MB, mas maior que zero | `< 1 MB` | arquivo de 300 KB |
| Zero | `0 MB` | — |

- O arredondamento é feito em MB primeiro: se der 1.000 MB, a tela mostra
  `1,0 GB` (nunca `1000 MB`).
- Totais (cliente, projeto, plataforma) seguem a mesma regra.
- Filtros por faixa de tamanho também são em MB/GB (`> 1 GB`, `< 10 MB`).
- Ordenação e somas são feitas sobre os bytes, não sobre o texto exibido.

Uma função única em `portal/src/lib/armazenamento.ts` faz essa conversão para
todo o portal (cliente e `/admin`).

## Quem vê o quê

| Quem | O que vê |
|---|---|
| Membros da organização | O uso da própria organização em Plano e cobrança (BP-7.17) e a mídia que a RLS deixa ver |
| Equipe da plataforma (superadmin e suporte) | **Métricas**: totais, quantidade de arquivos, tipo, formato, status, datas e tamanhos, por cliente; projeto e edição identificados por número, sem nome |
| Equipe da plataforma com sessão de suporte ativa na organização | Também os nomes de projeto, edição, pasta e arquivo e os envios por usuário (nome do perfil), com cada leitura na auditoria (ADR-0020). A sessão se abre pela própria tela ("Ver nomes", 2 horas) |

A equipe da plataforma nunca recebe link do arquivo nem miniatura: ver o
conteúdo continua só com os membros (ADR-0008).
