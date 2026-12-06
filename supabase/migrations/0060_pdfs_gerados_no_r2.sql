-- 0060_pdfs_gerados_no_r2.sql
--
-- PDFs gerados no R2 (BP-54.12, ADR-0017). As Edge Functions
-- `generate-contract-pdf` e `generate-proposal-pdf` deixam de gravar nos
-- buckets `contracts` e `proposals` do Supabase Storage e passam a gravar o
-- PDF no R2, como arquivo de `stored_files` (0056) da área `contratos` ou
-- `propostas`, dono = o próprio contrato ou proposta.
--
-- Decisões:
--
--   1. A proposta já guardava o caminho do PDF em `proposals.pdf_path`, que
--      passa a ter `r2:<stored_files.id>` (mesma convenção da 0059). O
--      contrato não guardava: cada geração deixava um PDF novo no bucket, sem
--      referência, ocupando espaço para sempre. Ganha `contracts.pdf_path`,
--      com a mesma regra.
--   2. As duas colunas usam o gatilho da 0059: só aceitam arquivo da mesma
--      área e do mesmo dono, e gerar de novo (referência trocada) apaga o PDF
--      anterior. Fica no R2 só o último PDF gerado de cada contrato ou
--      proposta.
--   3. Gerar o PDF continua sendo leitura, como era no Storage (a policy do
--      bucket aceitava qualquer membro da organização): a função lê a linha
--      com o token do usuário e só então grava o arquivo e a coluna com a
--      service role. O conteúdo do PDF vem do banco, nunca do corpo.

alter table public.contracts add column if not exists pdf_path text;

comment on column public.contracts.pdf_path is
  'Último PDF gerado pela generate-contract-pdf: r2:<stored_files.id> (0060, BP-54.12).';

create trigger trg_contracts_06_pdf_r2
  before insert or update of pdf_path on public.contracts
  for each row execute function public.tg_referencia_de_arquivo_r2('pdf_path', 'contratos', 'id');
create trigger trg_contracts_zz_pdf_r2_apagado
  after update of pdf_path or delete on public.contracts
  for each row execute function public.tg_referencia_de_arquivo_r2('pdf_path', 'contratos', 'id');

create trigger trg_proposals_05_pdf_r2
  before insert or update of pdf_path on public.proposals
  for each row execute function public.tg_referencia_de_arquivo_r2('pdf_path', 'propostas', 'id');
create trigger trg_proposals_zz_pdf_r2_apagado
  after update of pdf_path or delete on public.proposals
  for each row execute function public.tg_referencia_de_arquivo_r2('pdf_path', 'propostas', 'id');

insert into migrations.schema_migrations (version)
values ('0060_pdfs_gerados_no_r2');
