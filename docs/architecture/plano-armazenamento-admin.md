# Plano: armazenamento na área do administrador (BP-54)

- **Data**: 2026-12-01
- **Item no Plane**: BP-54 (feature-mãe), demandas `BP-54.NN` como filhas
- **Regras de negócio**: `docs/business/armazenamento.md`
- **Decisão de arquitetura**: ADR-0017 (R2 como armazenamento único) e
  ADR-0018 (arquivos públicos por URL pré-assinada, D-C)
- **Base**: mídia da edição no R2 (BP-7, ADR-0015, migrations 0049 e 0052),
  view `edition_storage_usage`, `portal/src/lib/armazenamento.ts`, área
  `/admin` (ADR-0008) e perfil de suporte (0046)

## 1. Objetivo

1. Dar à equipe da plataforma uma visão do armazenamento de cada cliente:
   - uma seção **Armazenamento** no detalhe do cliente (`/admin/clientes/:id`);
   - uma tela dedicada **`/admin/armazenamento`** com o total de cada cliente
     e a quantidade de arquivos;
   - um **detalhe por cliente** com os arquivos mais pesados, mais leves e
     recentes, filtráveis por projeto, edição e outros critérios.
2. Concentrar todos os arquivos no **Cloudflare R2** e descontinuar o
   Supabase Storage, para que a medição tenha uma fonte só.

## 2. Decisões

### Fechadas (2026-12-01)

| # | Decisão |
|---|---|
| D1 | Tamanho em base decimal, nunca em bytes na tela: a partir de 1 GB, GB com 1 casa (`1,0 GB`); abaixo, MB inteiro (`100 MB`); abaixo de 1 MB, `< 1 MB`. Detalhe em `docs/business/armazenamento.md` |
| D2 | A tabela de clientes não tem coluna de variação de 30 dias, nem ordenação por crescimento. O crescimento aparece só nos indicadores do topo e no gráfico de evolução (fase 2) |
| D3 | Caminho no R2 só com identificadores: organização → projeto → edição → mídia → variante. Nenhum id de usuário no caminho; quem enviou fica no banco |
| D4 | O R2 é o armazenamento único. Arquivo novo não vai para o Supabase Storage; os 11 buckets atuais migram para o R2 (fase 3) |
| D5 | Tamanho que conta é o `size_bytes` lido no R2 pelo servidor, de objetos `enviado`. Nunca o declarado pelo navegador |
| D6 | A equipe da plataforma nunca recebe URL pré-assinada nem miniatura. A `midia-r2` continua só para membros |
| D7 | Métricas (nível 1) visíveis ao superadmin e ao suporte (`is_platform_staff()`); em métricas, projeto e edição aparecem como número ("Projeto 3 › Edição 3.2"), sem nome |
| D8 | Entrega em 4 fases (seção 5) |

### Em aberto (nenhuma bloqueia a fase 1)

| # | Pergunta | Recomendação |
|---|---|---|
| D-A | O id da pasta entra no caminho do R2? | **Não.** Mantém a D10 da BP-7 (pastas só no banco). Com a pasta no caminho, mover arquivo de pasta exige copiar e apagar o objeto no R2 (o S3 não renomeia), caro para vídeo de dezenas de GB. O `/admin` agrupa por pasta pelo banco do mesmo jeito |
| D-B | Nomes de projeto, edição, pasta e arquivo no `/admin` | Só com **sessão de suporte ativa** na organização (0035), com o acesso gravado em `platform_admin_audit_log`. Pede ADR que revise o escopo da ADR-0008. **Aprovada** em 2026-12-06: ADR-0020, entregue na BP-54.17 (0063) |
| D-C | Como servir os arquivos hoje públicos (logos, fotos de ativos, mídia do projeto no media kit `/p/:slug`) | **ADR-0018 (Accepted em 2026-12-06, spike BP-54.09, implementada na BP-54.13, 0062):** bucket sempre privado; o media kit e a `report-view` recebem URL pré-assinada de uma função pública que decide no banco o que é público (nada com menores), assinada em janela fixa de 1 hora para o navegador guardar a imagem; versões `miniatura` e `exibicao` geradas no envio, no lugar do imgproxy. Bucket público em domínio próprio rejeitado: tudo no bucket ficaria público, sem revogar ao despublicar, e exige a zona DNS na Cloudflare. |
| D-D | Caminho dos arquivos que não pertencem a projeto | **Confirmada na BP-54.10 (0056)**, com uma área a mais, `checklist`: segmento de área depois da organização (tabela abaixo). A evidência do checklist é do item, não da entrega |

Proposta para a D-D:

| Hoje (bucket do Storage) | No R2 |
|---|---|
| `property-media`, `asset-photos` | `<org>/<projeto>/<edicao>/<arquivo_id>/<variante>`, como a mídia da edição |
| `contracts` | `<org>/contratos/<contrato_id>/<arquivo_id>` |
| `proposals` | `<org>/propostas/<proposta_id>/<arquivo_id>` |
| `sponsor-documents`, `sponsor-interactions`, `sponsor-logos` | `<org>/patrocinadores/<sponsor_id>/<arquivo_id>` |
| `opportunity-comments` | `<org>/oportunidades/<opp_id>/<arquivo_id>` |
| `delivery-evidence` | `<org>/entregas/<entrega_id>/<arquivo_id>` (anexos da entrega) e `<org>/checklist/<item_id>/<arquivo_id>` (evidência do item) |
| `org-logos` | `<org>/marca/<arquivo_id>` |
| `brandtrack-media` | `<org>/brandtrack/<evento_id>/<arquivo_id>` (hoje usa `{user_id}/`) |

Na 0056, o arquivo tem `area` e `resource_id` (a linha dona) em `stored_files`; quem lê é quem vê a linha dona, e quem envia ou apaga é quem pode alterá-la (detalhe em `supabase/migrations/SCHEMA_NOTES.md`). A `marca` usa `<org>/marca/<arquivo_id>`, sem dono no caminho.

## 3. Telas

Todas com react-query, `ListaResponsiva`, `FiltrosMobile`, `useFiltroSalvo`
(`{ escopo: "plataforma" }`) e a formatação de tamanho da D1.

### 3.1 Seção "Armazenamento" no detalhe do cliente

Card em `AdminClientDetail`, ao lado de "Uso":

- total armazenado e quantidade de arquivos;
- divisão por tipo: vídeo, foto e, depois da fase 3, documentos;
- custo estimado do mês (fase 2);
- pendências: objetos em `erro`, ou em `enviando` há mais de 24 horas;
- botão **Ver detalhes**, que abre `/admin/armazenamento/:orgId`.

### 3.2 `/admin/armazenamento`

Item novo no menu do `AdminLayout`.

**Indicadores no topo:** total da plataforma, total de arquivos, crescimento
no mês e custo estimado do R2 (os dois últimos na fase 2), clientes acima de
um limite configurável, envios com erro.

**Tabela de clientes:**

| Cliente | Plano | Total | Vídeo | Foto | Documentos | Arquivos | Projetos c/ arquivos | Último envio | Erros |
|---|---|---|---|---|---|---|---|---|---|

- **Filtros:** busca por nome, plano, status de cobrança, tipo de cliente
  (agência ou marca), faixa de tamanho, "com erro", "sem envio há 90 dias".
- **Ordenação:** maior total, mais arquivos, envio mais recente, nome.
- **Gráficos:** 10 maiores clientes (barras); evolução da plataforma em 12
  meses (linha, fase 2).
- **Exportar CSV** do que está filtrado (tamanho em bytes e na formatação da D1).

### 3.3 `/admin/armazenamento/:orgId`

**Resumo:** total, quantidade de arquivos, tamanho médio e mediano, maior
arquivo, distribuição por tipo.

**Por projeto e edição:** árvore projeto → edição (`parent_property_id`) com
tamanho, arquivos e % do total, reaproveitando o agrupamento de
`lib/armazenamento.ts`.

**Lista de arquivos:** atalhos **Mais pesados**, **Mais leves** e
**Recentes**, com paginação no servidor.

- **Filtros:** projeto, edição, pasta, tipo (vídeo, foto, documento),
  formato (MIME), status (`enviado`, `enviando`, `erro`,
  `aguardando_envio`), variante, período de envio, faixa de tamanho,
  arquivados, marcados para o relatório (0052).
- **Colunas:** identificador (nome com D-B), projeto, edição, tipo,
  formato, tamanho, versões, status, data de envio.

**Outros dados:**

- divergência entre o tamanho declarado e o real (`declared_size_bytes` ×
  soma de `size_bytes`), que indica envio corrompido;
- arquivados ainda ocupando espaço (quanto dá para recuperar);
- histograma de tamanhos: `< 10 MB`, `10–100 MB`, `100 MB–1 GB`,
  `1–10 GB`, `> 10 GB`;
- envios por mês;
- envios por usuário, só com D-B (é dado pessoal).

### 3.4 O que a fase 1 entregou (BP-54.03–05)

- Telas em `AdminArmazenamento.tsx`, `AdminArmazenamentoCliente.tsx` e o card
  `ArmazenamentoClienteCard.tsx`, abertas ao superadmin e ao suporte (D7). Os
  cálculos de tela (filtros, ordenação, indicadores, árvore, CSV) ficam em
  `lib/armazenamentoAdmin.ts`, com testes.
- A lista de clientes vem inteira do banco e é filtrada na tela, como a de
  Clientes. A de arquivos é filtrada e paginada no servidor (50 por página).
- O arquivo aparece pelo id curto (8 caracteres), sem nome, miniatura nem link.
- Ficaram para depois: filtro por **pasta** (sem nome de pasta, a tela não tem
  como oferecer a lista; volta com a D-B), crescimento no mês, custo estimado e
  evolução em 12 meses (fase 2), coluna "Documentos" (fase 3) e envios por
  usuário (D-B). Filtro por pasta e envios por usuário vieram na BP-54.17
  (0063, ADR-0020), só com sessão de suporte; o card "Ver nomes" abre a sessão
  por 2 horas.
- O limite de "clientes acima de X GB" é uma preferência da tela
  (`useFiltroSalvo`), não uma regra do banco; o limite por plano é a fase 4.

## 4. Banco e servidor

- **Funções** `admin_armazenamento_clientes(filtros)`,
  `admin_armazenamento_cliente(org)` e
  `admin_armazenamento_arquivos(org, filtros, ordem, pagina)`, `SECURITY
  DEFINER`, começando por `platform_staff_require()` (D7), com `revoke all
  ... from public, anon, authenticated` e `grant` só a `authenticated`.
  Devolvem métricas e ids; nome só com D-B (`admin_armazenamento_nomes`, 0063). Mesmo molde de
  `admin_ia_clientes`/`admin_ia_cliente_detalhe`.
- **Índices** em `edition_media_objects (organization_id, status)` e em
  `edition_media (organization_id, created_at desc)`; conferir o plano de
  execução com volume do teste de carga.
- **Histórico diário** (fase 2): tabela `storage_usage_daily
  (organization_id, dia, tipo, bytes, objetos)`, gravada por `pg_cron`
  (ADR-0014). Dado da plataforma: policy de leitura do superadmin, sem
  escrita para `authenticated`, e entrada na lista de exceções do teste `(m)`
  de `supabase/tests/cobranca.sql`.
  Entregue na 0057 (BP-54.07): job às 23:55 em Brasília, com documentos
  (`stored_files`) como terceiro tipo; detalhe em `SCHEMA_NOTES.md`.
- **Custo estimado** (fase 2): preço por GB-mês configurável pelo
  superadmin, na mesma linha dos preços de IA (`/admin/ia/precos`).
  Entregue na 0058 (BP-54.08): preço em centavos em `storage_settings`,
  definido pelo superadmin em `/admin/armazenamento` (diálogo "Definir
  preço", auditado). Custo, crescimento no mês e evolução em 12 meses vêm de
  `admin_armazenamento_evolucao`; o suporte vê evolução e crescimento, mas
  não o custo.
- **Testes** em `supabase/tests/`: membro de organização, owner e anônimo
  recebem erro; suporte e superadmin recebem só métricas; nenhuma função
  devolve URL ou nome sem D-B.

## 5. Fases e demandas

Tamanho: P ≤ 1 dia, M = 2–3 dias, G = 4–5 dias (estimativa, não compromisso).
Definition of Done comum: CLAUDE.md §11.

### Fase 1 — métricas do R2 no `/admin`

| ID | Demanda | Tam. | Depende de |
|---|---|---|---|
| BP-54.01 | Formatação de tamanho GB/MB (D1) em `lib/armazenamento.ts` e troca nas telas que já mostram tamanho (Plano e cobrança) | P | — |
| BP-54.02 | Funções `admin_armazenamento_*`, índices e testes de acesso | G | — |
| BP-54.03 | Seção "Armazenamento" no detalhe do cliente | P | 54.01, 54.02 |
| BP-54.04 | Tela `/admin/armazenamento` (indicadores, tabela, filtros, CSV) | M | 54.01, 54.02 |
| BP-54.05 | Detalhe `/admin/armazenamento/:orgId` (resumo, árvore, lista de arquivos, histograma) | G | 54.02 |
| BP-54.06 | E2E do armazenamento no `/admin` (desktop e `@mobile`) | P | 54.03–54.05 |

### Fase 2 — histórico, crescimento e custo

| ID | Demanda | Tam. | Depende de |
|---|---|---|---|
| BP-54.07 | Histórico diário `storage_usage_daily` com `pg_cron` | M | 54.02 |
| BP-54.08 | Crescimento no mês, evolução em 12 meses e custo estimado (preço por GB configurável) | M | 54.07 |

### Fase 3 — tudo no R2

| ID | Demanda | Tam. | Depende de |
|---|---|---|---|
| BP-54.09 | Spike: servir arquivos públicos a partir do R2 (D-C) e ADR | P | — |
| BP-54.10 | Edge Function de arquivos no R2 para os demais tipos (generaliza a `midia-r2`; confirma D-D) | G | — |
| BP-54.11 | Envio dos buckets privados para o R2 (`contracts`, `proposals`, `sponsor-documents`, `sponsor-interactions`, `opportunity-comments`, `delivery-evidence`) | G | 54.10 |
| BP-54.12 | PDFs gerados (`generate-contract-pdf`, `generate-proposal-pdf`) gravando no R2 | M | 54.10 |
| BP-54.13 | Envio dos buckets públicos para o R2 (`asset-photos`, `property-media`, `sponsor-logos`, `org-logos`) com versões `miniatura`/`exibicao`, função pública do media kit, `report-view` assinando logos e galeria, e o que a ADR-0018 deixou a conferir | G | 54.09, 54.10 |
| BP-54.14 | BrandTrack no R2 (`brandtrack-media`, sem `user_id` no caminho) | M | 54.10 |
| BP-54.15 | Migração dos arquivos existentes do Storage para o R2, com conferência de tamanho e checksum, e runbook | G | 54.11–54.14 |
| BP-54.16 | Backup do R2 (o restic da ADR-0009 cobre só a VPS) | M | — |
| BP-54.17 | Nomes no `/admin` com sessão de suporte ativa e auditoria (D-B), com ADR que revisa a 0008 | M | 54.05, D-B |
| BP-54.18 | Descontinuar os buckets do Supabase Storage depois da convivência | P | 54.15 |
| BP-54.21 | Segunda cópia do backup do banco (restic, ADR-0009) num bucket do R2 com trava de 30 dias. **Feita:** ADR-0021, `backup.sh` com dois destinos, retenção e verificação do R2 na VPS de backup | M | — |

BP-54.15 entregue na 0064 (Edge Function `migrar-storage-r2`, runbook
`docs/runbooks/migracao-storage-r2.md`). Ficam para a BP-54.18: os objetos
`sem_referencia` e `sem_dono` listados pelo inventário (decidir antes de
apagar os buckets), o bucket `billing-receipts`, que não é um dos 11, e a capa
do projeto no portal do patrocinador (`PortalReports`), que some depois da
migração porque o patrocinador não lê `stored_files`.

### Fase 4 — limite por plano

| ID | Demanda | Tam. | Depende de |
|---|---|---|---|
| BP-54.19 | Limite de armazenamento por plano (`billing_plans`) com gatilho `trg_zz_billing_limit` (`hint = 'limite_plano:armazenamento'`). **Feita (0065):** 100 GB em todo plano, com bloqueio do início do envio (decisão de 2026-12-06, regras em `docs/business/armazenamento.md`) | M | 54.15 |
| BP-54.20 | Alertas de cliente perto do limite e de envios com erro na Visão geral do `/admin`. **Feita (0066):** cartões "Perto do limite de armazenamento" (a partir de 80% do plano) e "Envios com erro" (erro ou parado há mais de 24 horas), pela `admin_armazenamento_alertas` | P | 54.19 |

## 6. Fora do escopo

- Apagar ou mover arquivo do cliente pelo `/admin`.
- Política de retenção ou limpeza automática de arquivos ativos (a limpeza de
  órfãos já existe, BP-7.20).
- Cobrança automática por excedente de armazenamento.
