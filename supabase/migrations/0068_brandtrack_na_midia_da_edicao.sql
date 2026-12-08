-- 0068_brandtrack_na_midia_da_edicao.sql
--
-- BP-7.15: exposição de marca nos vídeos da edição (RF10). O BrandTrack passa
-- a analisar quadros da versão de análise da mídia da edição (0049), em vez
-- do arquivo escolhido de novo no navegador.
--
-- Decisões:
--
--   1. Sem tabela nova: o vídeo da edição ganha uma linha em
--      `brandtrack_media` (`edition_media_id`), no projeto do BrandTrack da
--      edição (`brandtrack_events.property_id` = a edição). Detecções, revisão
--      humana, painel e relatório do BrandTrack continuam os mesmos.
--   2. Uma linha de BrandTrack por vídeo da edição (índice único). Analisar de
--      novo apaga as detecções da linha e refaz, como no BrandTrack de hoje.
--   3. O gatilho confere o vínculo: a mídia da edição precisa ser vídeo,
--      visível para quem grava (o gatilho é `security invoker`, então a RLS
--      da 0049 vale), da mesma organização da linha e da edição do projeto do
--      BrandTrack. A organização da linha vem da mídia, nunca do cliente.
--   4. `analyzed_until_seconds`: até onde o vídeo já foi analisado, gravado
--      pela `brandtrack-detect-image` a cada quadro, para retomar depois de
--      recarregar a página sem repetir (nem pagar de novo) os quadros feitos.
--   5. RLS sem mudança: `brandtrack_media` segue o padrão 1 (0005) e a função
--      exige o módulo operacional para analisar.

alter table public.brandtrack_media
  add column edition_media_id uuid references public.edition_media (id) on delete set null,
  add column analyzed_until_seconds numeric;

alter table public.brandtrack_media
  add constraint brandtrack_media_analyzed_until_check
  check (analyzed_until_seconds is null or analyzed_until_seconds >= 0);

create unique index brandtrack_media_edition_media_uniq
  on public.brandtrack_media (edition_media_id)
  where edition_media_id is not null;

comment on column public.brandtrack_media.edition_media_id is
  'Vídeo da edição (0049) analisado pelo BrandTrack sobre a versão de análise (BP-7.15). Uma linha por vídeo.';
comment on column public.brandtrack_media.analyzed_until_seconds is
  'Até onde o vídeo já foi analisado, em segundos; a análise retoma daqui (BP-7.15).';

create or replace function public.tg_brandtrack_media_da_edicao()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  _midia record;
  _evento record;
begin
  if new.edition_media_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.edition_media_id is not distinct from old.edition_media_id
     and new.event_id is not distinct from old.event_id
     and new.organization_id is not distinct from old.organization_id then
    return new;
  end if;

  select m.organization_id, m.property_id, m.kind
    into _midia
    from public.edition_media m
   where m.id = new.edition_media_id;
  if not found then
    raise exception 'Mídia da edição não encontrada.' using errcode = '23503';
  end if;
  if _midia.kind <> 'video' then
    raise exception 'Só vídeo da edição vai para o BrandTrack.' using errcode = '22023';
  end if;
  if new.organization_id is not null and new.organization_id <> _midia.organization_id then
    raise exception 'A mídia da edição é de outra organização.' using errcode = '42501';
  end if;
  new.organization_id := _midia.organization_id;

  select e.organization_id, e.property_id
    into _evento
    from public.brandtrack_events e
   where e.id = new.event_id;
  if not found
     or _evento.organization_id is distinct from _midia.organization_id
     or _evento.property_id is distinct from _midia.property_id then
    raise exception 'O projeto do BrandTrack precisa ser o da edição do vídeo.' using errcode = '22023';
  end if;

  new.media_type := 'video';
  return new;
end;
$$;

revoke all on function public.tg_brandtrack_media_da_edicao() from public, anon, authenticated;
grant execute on function public.tg_brandtrack_media_da_edicao() to service_role;

-- Depois do `trg_brandtrack_media_org` (ordem alfabética dos gatilhos BEFORE).
create trigger trg_brandtrack_media_zz_edicao
  before insert or update on public.brandtrack_media
  for each row execute function public.tg_brandtrack_media_da_edicao();

insert into migrations.schema_migrations (version)
values ('0068_brandtrack_na_midia_da_edicao');
