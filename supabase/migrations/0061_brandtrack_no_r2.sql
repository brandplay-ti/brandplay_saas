-- 0061_brandtrack_no_r2.sql
--
-- BrandTrack no R2 (BP-54.14, ADR-0017). A mídia enviada em BrandTrack →
-- Uploads e o quadro de vídeo que a `brandtrack-detect-image` guarda como
-- evidência deixam o bucket `brandtrack-media` (caminho `<user_id>/...`, sem
-- id de recurso) e vão para o R2, como arquivos de `stored_files` da área
-- `brandtrack`, dono = o projeto do BrandTrack (`brandtrack_events`, 0056).
--
-- Decisões:
--
--   1. `brandtrack_media.storage_path` guarda `r2:<id>` (convenção da 0059)
--      e usa o gatilho da 0059: só arquivo do mesmo projeto da mídia; mídia
--      apagada ou referência trocada apaga o arquivo.
--      O BEFORE confere só quando `storage_path` muda, não quando `event_id`
--      muda: a FK `event_id` é `on delete set null`, e conferir ali faria a
--      exclusão do projeto (e a da organização, em cascata) falhar. Projeto
--      apagado leva os arquivos dele (0056); a mídia fica sem arquivo, como
--      fica sem projeto. A tela não apaga projeto nem muda mídia de projeto.
--   2. `brandtrack_detections.evidence_path` não pode usar o gatilho da 0059:
--      na imagem, a evidência é o próprio arquivo da mídia, e no vídeo várias
--      detecções do mesmo quadro apontam para o mesmo arquivo. Gatilho
--      próprio: só aceita arquivo da área `brandtrack` do projeto da mídia, e
--      só apaga o arquivo quando nenhuma outra detecção nem a mídia o
--      referenciam mais. Reanalisar (a função apaga as detecções) apaga os
--      quadros antigos.

create trigger trg_brandtrack_media_05_arquivo_r2
  before insert or update of storage_path on public.brandtrack_media
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'brandtrack', 'event_id');
create trigger trg_brandtrack_media_zz_arquivo_r2_apagado
  after update of storage_path or delete on public.brandtrack_media
  for each row execute function public.tg_referencia_de_arquivo_r2('storage_path', 'brandtrack', 'event_id');

create or replace function public.tg_evidencia_brandtrack_r2()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _id uuid;
begin
  if tg_when = 'BEFORE' then
    if new.evidence_path like 'r2:%' then
      begin
        _id := substr(new.evidence_path, 4)::uuid;
      exception when invalid_text_representation then
        raise exception 'Referência de arquivo inválida' using errcode = '22P02';
      end;
      if not exists (
        select 1
          from public.stored_files f
          join public.brandtrack_media m on m.event_id = f.resource_id
         where f.id = _id
           and f.area = 'brandtrack'
           and m.id = new.media_id
      ) then
        raise exception 'Arquivo não pertence a este registro' using errcode = '23503';
      end if;
    end if;
    return new;
  end if;

  -- AFTER: apaga o quadro que ninguém mais referencia.
  if old.evidence_path like 'r2:%'
     and (tg_op = 'DELETE' or old.evidence_path is distinct from new.evidence_path) then
    begin
      _id := substr(old.evidence_path, 4)::uuid;
    exception when invalid_text_representation then
      return null;
    end;
    if not exists (select 1 from public.brandtrack_detections d where d.evidence_path = old.evidence_path)
       and not exists (select 1 from public.brandtrack_media m where m.storage_path = old.evidence_path) then
      delete from public.stored_files f where f.id = _id and f.area = 'brandtrack';
    end if;
  end if;
  return null;
end;
$$;

revoke all on function public.tg_evidencia_brandtrack_r2() from public, anon, authenticated;
grant execute on function public.tg_evidencia_brandtrack_r2() to service_role;

comment on function public.tg_evidencia_brandtrack_r2() is
  'BrandTrack no R2 (0061, BP-54.14): evidence_path com "r2:<id>" só aponta arquivo brandtrack do projeto da mídia; o arquivo é apagado quando nenhuma detecção nem a mídia o referenciam.';

create trigger trg_brandtrack_detections_05_evidencia_r2
  before insert or update of evidence_path, media_id on public.brandtrack_detections
  for each row execute function public.tg_evidencia_brandtrack_r2();
create trigger trg_brandtrack_detections_zz_evidencia_r2_apagada
  after update of evidence_path or delete on public.brandtrack_detections
  for each row execute function public.tg_evidencia_brandtrack_r2();

-- Procura de "outra detecção com o mesmo quadro" no gatilho acima.
create index if not exists brandtrack_detections_evidencia_r2_idx
  on public.brandtrack_detections (evidence_path)
  where evidence_path like 'r2:%';

insert into migrations.schema_migrations (version)
values ('0061_brandtrack_no_r2');
