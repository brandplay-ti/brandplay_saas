# ADR-0017: Cloudflare R2 como armazenamento único de arquivos

Status: Accepted

Revisa: [ADR-0015](0015-midia-da-edicao-no-cloudflare-r2.md), só no ponto "Os
11 buckets do Supabase Storage ficam como estão". O resto da 0015 continua.

## Contexto

Desde a BP-7 (ADR-0015), a mídia da edição vai direto entre o navegador e o
Cloudflare R2. Os demais arquivos (contratos, propostas, documentos e logos
de patrocinador, evidências de entrega, fotos de ativos, mídia do projeto,
BrandTrack) continuam em 11 buckets do Supabase Storage, no disco da VPS
(0007).

Isso deixa o armazenamento do cliente em dois lugares, com dois modelos de
caminho. Vários buckets do Storage usam `{user_id}/` no início do caminho, e
o `brandtrack-media` não tem nem o id do recurso. Atribuir esses arquivos a
uma organização exige join com a tabela dona e, no BrandTrack, nem isso
resolve (um usuário pode estar em várias organizações).

A feature BP-54 (armazenamento na área do administrador,
`docs/architecture/plano-armazenamento-admin.md`) precisa medir o uso de cada
cliente com uma fonte só. O disco da VPS também não é lugar para arquivos que
crescem com o uso.

## Decisão

1. **O R2 é o armazenamento único de arquivos de cliente.** Arquivo novo não
   vai para o Supabase Storage. Os arquivos existentes migram para o R2
   (BP-54, fase 3) e, depois de um período de convivência, os buckets do
   Storage são descontinuados.
2. **Caminho só com identificadores, montado no banco.** Começa pela
   organização, depois projeto e edição quando o arquivo é de um projeto:
   `<organizacao_id>/<projeto_raiz_id>/<edicao_id>/<midia_id>/<variante>`
   (já é o caminho da 0049). **Nenhum id de usuário** entra no caminho; quem
   enviou fica no banco (`created_by`). Arquivo que não é de projeto usa um
   segmento de área depois da organização (decisão D-D do plano, a confirmar
   na BP-54.10).
3. **Pastas continuam só no banco** (D10 da BP-7), salvo decisão contrária na
   D-A do plano: mover arquivo de pasta não pode exigir copiar objeto no R2.
4. **Mesmas regras da 0015 para todo arquivo:** URL pré-assinada emitida por
   Edge Function depois de ler a linha com o token do usuário; caminho só o
   do banco; tamanho que conta é o lido no R2 pelo servidor.
5. **Medição pela plataforma:** a equipe da plataforma vê métricas de
   armazenamento por cliente pelas funções `admin_armazenamento_*`, nunca o
   conteúdo nem URL do arquivo (ADR-0008).

## Consequências

- Uma Edge Function passa a assinar todos os tipos de arquivo (generalização
  da `midia-r2`, BP-54.10). As policies de `storage.objects` da 0007 deixam
  de ser a fronteira de segurança desses arquivos; a fronteira passa a ser a
  RLS da tabela dona, lida com o token do usuário.
- Os arquivos públicos de hoje (media kit `/p/:slug`, logos) não têm como ser
  lidos de um bucket privado sem URL assinada. Como servi-los é a decisão D-C
  do plano, que pede ADR própria (BP-54.09).
- `generate-contract-pdf` e `generate-proposal-pdf` passam a gravar no R2.
- O backup restic da ADR-0009 cobre a VPS, não o R2. Com todos os arquivos no
  R2, o backup dele vira requisito (BP-54.16, resolvido na
  [ADR-0019](0019-backup-do-r2-por-espelho.md)).
- O limite de `FILE_SIZE_LIMIT` e os limites por bucket viram regra da Edge
  Function, por tipo de arquivo.
- A migração dos arquivos existentes é uma operação de dados em cada ambiente,
  com conferência de tamanho e checksum e runbook próprio (BP-54.15). Entregue
  na 0064: o inventário parte das colunas, não do bucket (o dono vem da linha
  que referencia); a Edge Function `migrar-storage-r2` confere o MD5 de cada
  pedaço com o ETag do R2 e o tamanho final; nada sai do Storage antes da
  BP-54.18. Runbook: `docs/runbooks/migracao-storage-r2.md`.
