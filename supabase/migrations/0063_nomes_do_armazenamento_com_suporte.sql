-- 0063: nomes no armazenamento do /admin com sessão de suporte (BP-54.17,
-- decisão D-B do plano em docs/architecture/plano-armazenamento-admin.md,
-- ADR-0020, que revisa o escopo da ADR-0008).
--
--   admin_armazenamento_nomes(org, media_ids)
--
-- Devolve o que as funções da 0055 deixam de fora de propósito: nome de
-- projeto e edição, nome e projeto de cada pasta, nome dos arquivos pedidos e
-- envios por usuário. Regras:
--
--   1. Só a equipe da plataforma (`platform_staff_require`), e só com sessão
--      de suporte vigente NAQUELA organização (`sessao_suporte_vigente`, 0035:
--      aberta por quem chama, não encerrada, não expirada, por quem continua
--      na equipe). Sem sessão, erro 42501 com hint
--      `sessao_suporte_necessaria`, para a tela oferecer abrir.
--   2. Cada chamada vai para `platform_admin_audit_log`
--      (`armazenamento_nomes_lidos`), ligada à sessão, com quantos nomes de
--      arquivo foram lidos. A função grava, então é `volatile`.
--   3. Continua sem caminho, chave do objeto, URL, legenda, etiqueta ou
--      mensagem de erro (D6). Nome de arquivo só dos ids pedidos (até 200, a
--      página da lista) e só da própria organização.
--   4. Envios por usuário levam o nome do perfil (`profiles.full_name`), nunca
--      o e-mail: até 50 pessoas, por bytes enviados.
--   5. As funções de métricas da 0055 não mudam: sem sessão, a tela continua
--      com "Projeto 3 › Edição 3.2".

create or replace function public.admin_armazenamento_nomes(
  _org_id    uuid,
  _media_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  _sessao   uuid;
  _ids      uuid[] := coalesce(_media_ids, '{}'::uuid[]);
  _projetos jsonb;
  _pastas   jsonb;
  _arquivos jsonb;
  _usuarios jsonb;
begin
  perform public.platform_staff_require();

  if cardinality(_ids) > 200 then
    raise exception 'No máximo 200 arquivos por pedido' using errcode = '22023';
  end if;

  if not public.sessao_suporte_vigente(_org_id) then
    raise exception 'Abra uma sessão de suporte neste cliente para ver os nomes.'
      using errcode = '42501', hint = 'sessao_suporte_necessaria';
  end if;

  select s.id
    into _sessao
    from public.platform_support_sessions s
   where s.admin_user_id = auth.uid()
     and s.organization_id = _org_id
     and s.ended_at is null
     and s.expires_at > now()
   order by s.created_at desc
   limit 1;

  select coalesce(jsonb_object_agg(p.id, p.name), '{}'::jsonb)
    into _projetos
    from public.sports_properties p
   where p.organization_id = _org_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id,
           'property_id', f.property_id,
           'nome', f.name,
           'arquivada', f.archived_at is not null
         ) order by f.name, f.id), '[]'::jsonb)
    into _pastas
    from public.edition_folders f
   where f.organization_id = _org_id;

  select coalesce(jsonb_object_agg(m.id, m.file_name), '{}'::jsonb)
    into _arquivos
    from public.edition_media m
   where m.organization_id = _org_id
     and m.id = any (_ids);

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', u.user_id,
           'nome', u.nome,
           'arquivos', u.arquivos,
           'bytes', u.bytes,
           'ultimo_envio_em', u.ultimo_envio_em
         ) order by u.bytes desc, u.arquivos desc, u.user_id), '[]'::jsonb)
    into _usuarios
    from (
      select m.created_by as user_id,
             pr.full_name as nome,
             count(*)::integer as arquivos,
             coalesce(sum(a.bytes), 0)::bigint as bytes,
             max(a.enviado_em) as ultimo_envio_em
        from public.armazenamento_arquivos_base(_org_id) a
        join public.edition_media m on m.id = a.media_id
        left join public.profiles pr on pr.id = m.created_by
       group by m.created_by, pr.full_name
       order by coalesce(sum(a.bytes), 0) desc, count(*) desc, m.created_by
       limit 50
    ) u;

  insert into public.platform_admin_audit_log
    (admin_user_id, action, organization_id, target_type, target_id, after)
  values
    (auth.uid(), 'armazenamento_nomes_lidos', _org_id, 'platform_support_session', _sessao::text,
     jsonb_build_object('arquivos', (select count(*) from jsonb_object_keys(_arquivos))));

  return jsonb_build_object(
    'projetos', _projetos,
    'pastas', _pastas,
    'arquivos', _arquivos,
    'envios_por_usuario', _usuarios
  );
end;
$$;

comment on function public.admin_armazenamento_nomes(uuid, uuid[]) is
  'Armazenamento no /admin (0063, BP-54.17, D-B): nomes de projeto, edição, pasta e arquivo e envios por usuário, só com sessão de suporte vigente na organização. Cada leitura é auditada. Sem caminho nem URL.';

revoke all on function public.admin_armazenamento_nomes(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.admin_armazenamento_nomes(uuid, uuid[]) to authenticated;

insert into migrations.schema_migrations (version)
values ('0063_nomes_do_armazenamento_com_suporte');
