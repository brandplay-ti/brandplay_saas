-- 0052_fotos_do_r2_no_relatorio.sql
--
-- Fotos da edição no R2 no relatório em landing page (BP-7.16, RF8, parte das
-- fotos; os cortes de vídeo dependem da revisão de segmentos, BP-7.13).
--
--   1. edition_media ganha a curadoria que a galeria do projeto já tem
--      (property_media, 0040): legenda, momento, patrocinador, etiquetas e
--      "contém menores", mais "usar no relatório".
--   2. report_landing_fotos_r2(_report_id, _publico): as fotos do R2 que a
--      Edge Function report-view assina e junta às da galeria.
--
-- Decisões:
--
--   1. Só entra no relatório a foto marcada (`in_report`, desligado por
--      padrão). Uma edição tem dezenas de GB: tudo o que foi enviado não pode
--      ir para a página. A galeria do projeto continua como era (toda foto
--      entra).
--   2. Só foto (`kind = 'foto'`) pode ser marcada. Corte de vídeo entra com a
--      revisão de segmentos (BP-7.13).
--   3. A página usa só a versão `relatorio` (WebP leve, BP-7.09), enviada. Foto
--      sem essa versão não aparece, mesmo marcada: o original pode ter dezenas
--      de MB.
--   4. Mesmas regras da galeria em report_landing_data (0040): no modo público,
--      nada marcado com menores (D10); relatório de patrocinador sem foto de
--      outro patrocinador; arquivada não entra.
--   5. Patrocinador e momento validados pelo tg_relatorio_vinculos (0040,
--      texto na 0048): precisam ser da organização e do projeto da foto.
--   6. A função devolve a chave do objeto no R2, nunca uma URL: quem assina,
--      com validade curta, é a report-view. Executável só por service_role,
--      como a report_landing_data.
--   7. Teto de 200 fotos por relatório, para a report-view não assinar sem
--      limite.

-- ─── 1. Curadoria da foto ───────────────────────────────────────────────────
alter table public.edition_media
  add column caption text,
  add column event_id uuid references public.property_events (id) on delete set null,
  add column sponsor_id uuid references public.sponsors (id) on delete set null,
  add column tags text[] not null default '{}'::text[],
  add column contains_minors boolean not null default false,
  add column in_report boolean not null default false;

alter table public.edition_media
  add constraint edition_media_caption_check check (caption is null or length(caption) <= 300),
  add constraint edition_media_tags_check check (cardinality(tags) <= 12),
  add constraint edition_media_in_report_check check (kind = 'foto' or not in_report);

comment on column public.edition_media.contains_minors is
  'Mídia com menores de idade: nunca sai em relatório público (D10, 0052).';
comment on column public.edition_media.in_report is
  'Foto escolhida para o relatório do projeto (BP-7.16, 0052). Só foto; desligado por padrão.';

create index edition_media_no_relatorio_idx
  on public.edition_media (property_id)
  where in_report and archived_at is null;
create index edition_media_event_id_idx on public.edition_media (event_id);
create index edition_media_sponsor_id_idx on public.edition_media (sponsor_id);

-- Depois das regras da 0049 (10_regras), antes do updated_at.
create trigger trg_edition_media_20_vinculos
  before insert or update of event_id, sponsor_id, property_id on public.edition_media
  for each row
  when (new.event_id is not null or new.sponsor_id is not null)
  execute function public.tg_relatorio_vinculos();

-- ─── 2. Fotos do R2 para a página ───────────────────────────────────────────
create or replace function public.report_landing_fotos_r2(_report_id uuid, _publico boolean)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id,
           'chave', x.object_key,
           'legenda', x.caption,
           'momento_id', x.event_id,
           'etiquetas', to_jsonb(x.tags),
           'capa', false,
           'do_patrocinador', x.do_patrocinador
         ) order by x.do_patrocinador desc, x.created_at), '[]'::jsonb)
    from (
      select m.id, o.object_key, m.caption, m.event_id, m.tags, m.created_at,
             coalesce(m.sponsor_id = r.sponsor_id, false) as do_patrocinador
        from public.reports r
        join public.edition_media m
          on m.property_id = r.property_id
         and m.organization_id = r.organization_id
        join public.edition_media_objects o
          on o.media_id = m.id
         and o.variant = 'relatorio'
         and o.status = 'enviado'
       where r.id = _report_id
         and r.status <> 'excluido'
         and m.kind = 'foto'
         and m.in_report
         and m.archived_at is null
         and (not _publico or not m.contains_minors)
         and (m.sponsor_id is null or r.sponsor_id is null or m.sponsor_id = r.sponsor_id)
       order by do_patrocinador desc, m.created_at
       limit 200
    ) x;
$$;

revoke all on function public.report_landing_fotos_r2(uuid, boolean) from public, anon, authenticated;
grant execute on function public.report_landing_fotos_r2(uuid, boolean) to service_role;

comment on function public.report_landing_fotos_r2(uuid, boolean) is
  'Fotos da edição no R2 marcadas para o relatório (0052), só para a report-view: chave da versão relatorio, sem menores no modo público (D10), sem foto de outro patrocinador. Até 200.';

insert into migrations.schema_migrations (version)
values ('0052_fotos_do_r2_no_relatorio');
