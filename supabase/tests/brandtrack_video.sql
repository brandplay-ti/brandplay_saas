-- BrandTrack nos vídeos da edição (0068, BP-7.15).
--
--   npm run supabase:test
--
-- Transação revertida no fim. A = owner da Org A, B = owner da Org B.

\echo ''
\echo '=== Testes do BrandTrack nos vídeos da edição (transação revertida no fim) ==='

begin;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', '68000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'btvideo.a@teste.local', '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-000000000000', '68000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'btvideo.b@teste.local', '{"full_name":"Owner B"}');

insert into public.organizations (id, owner_id, name) values
  ('c6800000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-00000000000a', 'Org A (BrandTrack vídeo)'),
  ('c6800000-0000-4000-8000-000000000002', '68000000-0000-4000-8000-00000000000b', 'Org B (BrandTrack vídeo)');

-- Duas edições na Org A, uma na Org B.
insert into public.sports_properties (id, organization_id, owner_id, name, category) values
  ('96800000-0000-4000-8000-000000000001', 'c6800000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-00000000000a', 'Edição A1', 'campeonato'),
  ('96800000-0000-4000-8000-000000000002', 'c6800000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-00000000000a', 'Edição A2', 'campeonato'),
  ('96800000-0000-4000-8000-000000000003', 'c6800000-0000-4000-8000-000000000002', '68000000-0000-4000-8000-00000000000b', 'Edição B1', 'campeonato');

insert into public.brandtrack_events (id, organization_id, owner_id, name, property_id) values
  ('b6800000-0000-4000-8000-000000000001', 'c6800000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-00000000000a', 'Edição A1', '96800000-0000-4000-8000-000000000001'),
  ('b6800000-0000-4000-8000-000000000002', 'c6800000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-00000000000a', 'Edição A2', '96800000-0000-4000-8000-000000000002'),
  ('b6800000-0000-4000-8000-000000000003', 'c6800000-0000-4000-8000-000000000002', '68000000-0000-4000-8000-00000000000b', 'Edição B1', '96800000-0000-4000-8000-000000000003');

-- (a) o vídeo da edição entra no BrandTrack da edição, na organização dela ----
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"68000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
declare _linha record;
begin
  insert into public.edition_media (id, organization_id, property_id, kind, file_name, mime_type) values
    ('e6800000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', '96800000-0000-4000-8000-000000000001', 'video', 'jogo.mp4', 'video/mp4'),
    ('e6800000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', '96800000-0000-4000-8000-000000000001', 'foto', 'foto.jpg', 'image/jpeg');

  -- media_type enviado errado: o gatilho grava 'video'.
  insert into public.brandtrack_media (id, title, owner_id, media_type, event_id, edition_media_id)
  values ('a6800000-0000-4000-8000-000000000001', 'jogo.mp4', '68000000-0000-4000-8000-00000000000a', 'image',
          'b6800000-0000-4000-8000-000000000001', 'e6800000-0000-4000-8000-000000000001');
  select organization_id, media_type into _linha from public.brandtrack_media where id = 'a6800000-0000-4000-8000-000000000001';
  if _linha.organization_id <> 'c6800000-0000-4000-8000-000000000001' or _linha.media_type <> 'video' then
    raise exception 'FALHA (a): linha gravada com %', row_to_json(_linha);
  end if;
  raise notice 'OK (a): vídeo da edição ligado ao BrandTrack da edição, organização e tipo do banco';
end $$;

-- (b) foto da edição não vai para o BrandTrack de vídeo ----------------------
do $$
begin
  begin
    insert into public.brandtrack_media (title, owner_id, media_type, event_id, edition_media_id)
    values ('foto.jpg', '68000000-0000-4000-8000-00000000000a', 'video',
            'b6800000-0000-4000-8000-000000000001', 'e6800000-0000-4000-8000-000000000002');
    raise exception 'FALHA (b): foto da edição aceita';
  exception when sqlstate '22023' then null;
  end;
  raise notice 'OK (b): só vídeo da edição entra';
end $$;

-- (c) o BrandTrack precisa ser o da edição do vídeo --------------------------
do $$
begin
  begin
    insert into public.edition_media (id, organization_id, property_id, kind, file_name, mime_type) values
      ('e6800000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', '96800000-0000-4000-8000-000000000001', 'video', 'outro.mp4', 'video/mp4');
    insert into public.brandtrack_media (title, owner_id, media_type, event_id, edition_media_id)
    values ('outro.mp4', '68000000-0000-4000-8000-00000000000a', 'video',
            'b6800000-0000-4000-8000-000000000002', 'e6800000-0000-4000-8000-000000000003');
    raise exception 'FALHA (c): vídeo da A1 aceito no BrandTrack da A2';
  exception when sqlstate '22023' then null;
  end;
  begin
    update public.brandtrack_media set event_id = 'b6800000-0000-4000-8000-000000000002'
     where id = 'a6800000-0000-4000-8000-000000000001';
    raise exception 'FALHA (c): linha movida para o BrandTrack de outra edição';
  exception when sqlstate '22023' then null;
  end;
  raise notice 'OK (c): projeto do BrandTrack diferente da edição do vídeo é recusado (insert e update)';
end $$;

-- (d) uma linha de BrandTrack por vídeo da edição ----------------------------
do $$
begin
  begin
    insert into public.brandtrack_media (title, owner_id, media_type, event_id, edition_media_id)
    values ('jogo.mp4', '68000000-0000-4000-8000-00000000000a', 'video',
            'b6800000-0000-4000-8000-000000000001', 'e6800000-0000-4000-8000-000000000001');
    raise exception 'FALHA (d): segunda linha para o mesmo vídeo aceita';
  exception when unique_violation then null;
  end;
  raise notice 'OK (d): uma linha por vídeo da edição';
end $$;

-- (e) analyzed_until_seconds não aceita negativo; o progresso grava ------------
do $$
begin
  update public.brandtrack_media set analyzed_until_seconds = 42.5 where id = 'a6800000-0000-4000-8000-000000000001';
  begin
    update public.brandtrack_media set analyzed_until_seconds = -1 where id = 'a6800000-0000-4000-8000-000000000001';
    raise exception 'FALHA (e): analyzed_until_seconds negativo aceito';
  exception when check_violation then null;
  end;
  if (select analyzed_until_seconds from public.brandtrack_media where id = 'a6800000-0000-4000-8000-000000000001') <> 42.5 then
    raise exception 'FALHA (e): progresso da análise não gravado';
  end if;
  raise notice 'OK (e): progresso da análise grava e não aceita negativo';
end $$;
reset role;

-- (f) a Org B não liga o vídeo da Org A ao próprio BrandTrack nem o vê --------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"68000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
do $$
begin
  begin
    insert into public.brandtrack_media (title, owner_id, media_type, event_id, edition_media_id)
    values ('jogo.mp4', '68000000-0000-4000-8000-00000000000b', 'video',
            'b6800000-0000-4000-8000-000000000003', 'e6800000-0000-4000-8000-000000000001');
    raise exception 'FALHA (f): Org B ligou vídeo da Org A';
  exception when sqlstate '23503' then null;
  end;
  if exists (select 1 from public.brandtrack_media where id = 'a6800000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (f): Org B leu a análise da Org A';
  end if;
  raise notice 'OK (f): vídeo de outra organização não é visto nem ligado';
end $$;
reset role;

-- (g) mídia de BrandTrack sem vídeo da edição continua como antes -------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"68000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  insert into public.brandtrack_media (title, owner_id, media_type, event_id)
  values ('foto-avulsa.jpg', '68000000-0000-4000-8000-00000000000a', 'image', 'b6800000-0000-4000-8000-000000000001');
  if not exists (select 1 from public.brandtrack_media where title = 'foto-avulsa.jpg' and media_type = 'image'
                   and organization_id = 'c6800000-0000-4000-8000-000000000001') then
    raise exception 'FALHA (g): mídia avulsa do BrandTrack mudou de comportamento';
  end if;
  raise notice 'OK (g): mídia avulsa do BrandTrack segue como antes';
end $$;
reset role;

rollback;
