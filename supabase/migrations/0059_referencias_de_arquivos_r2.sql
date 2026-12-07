-- 0059_referencias_de_arquivos_r2.sql
--
-- Buckets privados no R2 (BP-54.11, ADR-0017). As telas de contrato,
-- documento e interação do patrocinador, comentário da oportunidade,
-- evidência da entrega e do checklist passam a enviar o arquivo para o R2
-- pela Edge Function `arquivos-r2` (0056). Arquivo novo não vai mais para o
-- Supabase Storage; o antigo continua lido de lá até a migração (BP-54.15).
--
-- Decisões:
--
--   1. A coluna de caminho que já existe guarda a referência ao arquivo no
--      R2, no formato `r2:<stored_files.id>`. Sem coluna nova: as colunas são
--      NOT NULL em parte das tabelas, e a convivência com o caminho antigo
--      do Storage fica numa coluna só, que a tela lê com uma função só
--      (`portal/src/lib/arquivosR2.ts`). A BP-54.15 reescreve os caminhos
--      antigos para o mesmo formato.
--
--        tabela                            coluna           área            dono
--        contracts                         file_path        contratos       id
--        sponsor_documents                 file_path        patrocinadores  sponsor_id
--        sponsor_interactions              attachment_url   patrocinadores  sponsor_id
--        opportunity_comment_attachments   storage_path     oportunidades   opportunity_id
--        delivery_attachments              storage_path     entregas        delivery_id
--        property_checklist_items          evidence_path    checklist       id
--
--   2. A referência só vale para um arquivo da mesma área e do mesmo dono da
--      linha. Sem isso, quem grava a linha apontaria para o arquivo de outro
--      registro (ou de outra organização), e o gatilho do item 3 apagaria um
--      arquivo que não é dele, ou a `report-view` assinaria um arquivo que
--      não é do relatório.
--   3. Linha apagada, ou referência trocada ou limpa: o arquivo antigo é
--      apagado (a chave vai para a fila de órfãos da 0053). Assim a tela não
--      precisa lembrar de apagar, e o arquivo nunca fica ocupando espaço sem
--      dono. O dono (contrato, patrocinador, ...) apagado já leva os
--      arquivos dele pela 0056.

create or replace function public.tg_referencia_de_arquivo_r2()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _coluna constant text := tg_argv[0];
  _area constant text := tg_argv[1];
  _dono constant text := tg_argv[2];
  _novo text;
  _antigo text;
  _id uuid;
begin
  if tg_op in ('INSERT', 'UPDATE') then
    _novo := to_jsonb(new) ->> _coluna;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    _antigo := to_jsonb(old) ->> _coluna;
  end if;

  if tg_when = 'BEFORE' then
    -- Confere sempre, não só quando a referência muda: o dono da linha
    -- também pode mudar (gatilho em `update of <coluna>, <dono>`).
    if _novo like 'r2:%' then
      begin
        _id := substr(_novo, 4)::uuid;
      exception when invalid_text_representation then
        raise exception 'Referência de arquivo inválida' using errcode = '22P02';
      end;
      if not exists (
        select 1
          from public.stored_files f
         where f.id = _id
           and f.area = _area
           and f.resource_id = (to_jsonb(new) ->> _dono)::uuid
      ) then
        raise exception 'Arquivo não pertence a este registro' using errcode = '23503';
      end if;
    end if;
    return new;
  end if;

  -- AFTER: apaga o arquivo que deixou de ser referenciado.
  if _antigo like 'r2:%' and _antigo is distinct from _novo then
    begin
      _id := substr(_antigo, 4)::uuid;
    exception when invalid_text_representation then
      return null;
    end;
    delete from public.stored_files f
     where f.id = _id
       and f.area = _area
       and f.resource_id = (to_jsonb(old) ->> _dono)::uuid;
  end if;
  return null;
end;
$$;

revoke all on function public.tg_referencia_de_arquivo_r2() from public, anon, authenticated;
grant execute on function public.tg_referencia_de_arquivo_r2() to service_role;

comment on function public.tg_referencia_de_arquivo_r2() is
  'Arquivos no R2 (0059, BP-54.11): a coluna de caminho (arg 0) com "r2:<id>" só aponta para arquivo da área (arg 1) e do dono (coluna do arg 2) da linha; linha apagada ou referência trocada apaga o arquivo antigo.';

create trigger trg_contracts_05_arquivo_r2
  before insert or update of file_path on public.contracts
  for each row execute function public.tg_referencia_de_arquivo_r2('file_path', 'contratos', 'id');
create trigger trg_contracts_zz_arquivo_r2_apagado
  after update of file_path or delete on public.contracts
  for each row execute function public.tg_referencia_de_arquivo_r2('file_path', 'contratos', 'id');

create trigger trg_sponsor_documents_05_arquivo_r2
  before insert or update of file_path, sponsor_id on public.sponsor_documents
  for each row execute function public.tg_referencia_de_arquivo_r2('file_path', 'patrocinadores', 'sponsor_id');
create trigger trg_sponsor_documents_zz_arquivo_r2_apagado
  after update of file_path or delete on public.sponsor_documents
  for each row execute function public.tg_referencia_de_arquivo_r2('file_path', 'patrocinadores', 'sponsor_id');

create trigger trg_sponsor_interactions_05_arquivo_r2
  before insert or update of attachment_url, sponsor_id on public.sponsor_interactions
  for each row execute function public.tg_referencia_de_arquivo_r2('attachment_url', 'patrocinadores', 'sponsor_id');
create trigger trg_sponsor_interactions_zz_arquivo_r2_apagado
  after update of attachment_url or delete on public.sponsor_interactions
  for each row execute function public.tg_referencia_de_arquivo_r2('attachment_url', 'patrocinadores', 'sponsor_id');

create trigger trg_opportunity_comment_attachments_05_arquivo_r2
  before insert or update of storage_path, opportunity_id on public.opportunity_comment_attachments
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'oportunidades', 'opportunity_id');
create trigger trg_opportunity_comment_attachments_zz_arquivo_r2_apagado
  after update of storage_path or delete on public.opportunity_comment_attachments
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'oportunidades', 'opportunity_id');

create trigger trg_delivery_attachments_05_arquivo_r2
  before insert or update of storage_path, delivery_id on public.delivery_attachments
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'entregas', 'delivery_id');
create trigger trg_delivery_attachments_zz_arquivo_r2_apagado
  after update of storage_path or delete on public.delivery_attachments
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'entregas', 'delivery_id');

create trigger trg_property_checklist_items_05_arquivo_r2
  before insert or update of evidence_path on public.property_checklist_items
  for each row execute function public.tg_referencia_de_arquivo_r2('evidence_path', 'checklist', 'id');
create trigger trg_property_checklist_items_zz_arquivo_r2_apagado
  after update of evidence_path or delete on public.property_checklist_items
  for each row execute function public.tg_referencia_de_arquivo_r2('evidence_path', 'checklist', 'id');

insert into migrations.schema_migrations (version)
values ('0059_referencias_de_arquivos_r2');
