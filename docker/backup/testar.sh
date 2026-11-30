#!/usr/bin/env sh
# Teste de ponta a ponta do backup e da restauracao, contra um stack local ja
# migrado e com seed (o CI roda depois de `supabase:test`):
#
#   1. sobe o servico `backup` (profile `backup`) e confere que, sem
#      BACKUP_REPOSITORY, ele nao agenda nada;
#   2. grava um objeto de verdade pela API do Storage;
#   3. backup para um rest-server descartavel em --append-only;
#   4. prova que o append-only recusa apagar snapshot;
#   5. estraga banco e Storage;
#   6. prova que a restauracao recusa destino incompativel sem tocar em nada,
#      e que sem --confirmo so simula;
#   7. restaura e compara o CONTEUDO de cada tabela (md5 linha a linha) com o
#      de antes do backup, os buckets e o objeto, lido de volta pela API;
#   8. roda a verificacao e a retencao da VPS de backup no mesmo repositorio.
#
# DESTRUTIVO para o stack apontado: apaga dados e os restaura. Por isso exige
# BACKUP_TESTE_DESTRUTIVO=sim. Rode num stack proprio de validacao, nao no
# banco em que voce esta trabalhando.
#
#   BACKUP_TESTE_DESTRUTIVO=sim npm run supabase:test:backup
#   BACKUP_TESTE_ENV_FILE=/caminho/.env  outro stack (padrao docker/supabase/.env)

set -eu
# Git Bash no Windows reescreve /caminhos dos argumentos do docker.
export MSYS_NO_PATHCONV=1

# `pwd -W` (so no Git Bash) da o caminho em formato Windows, que o docker.exe
# entende; com MSYS_NO_PATHCONV ligado, um `/c/...` chegaria a ele cru.
RAIZ="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && { pwd -W 2>/dev/null || pwd; })"
ENV_FILE="${BACKUP_TESTE_ENV_FILE:-$RAIZ/docker/supabase/.env}"

if [ "${BACKUP_TESTE_DESTRUTIVO:-}" != "sim" ]; then
  echo "este teste apaga e restaura os dados do stack de $ENV_FILE." >&2
  echo "Confirme com BACKUP_TESTE_DESTRUTIVO=sim." >&2
  exit 2
fi

compose() {
  docker compose --env-file "$ENV_FILE" \
    -f "$RAIZ/docker/supabase/docker-compose.yml" \
    -f "$RAIZ/docker/supabase/docker-compose.local.yml" --profile backup "$@"
}

PROJETO="$(compose config | sed -n 's/^name: //p' | head -n1)"
[ -n "$PROJETO" ] || { echo "nao consegui ler o nome do projeto Compose" >&2; exit 1; }
REST="$PROJETO-teste-backup-rest"
VOLUME="$PROJETO-teste-backup-repo"
REPO="rest:http://$REST:8000/teste"
SENHA="senha-de-teste-do-backup"

# Objetos de teste num bucket privado criado pelas migrations (0007).
BUCKET=delivery-evidence
ORIGINAL="teste-backup/original.txt"
LIXO="teste-backup/lixo.txt"

no_backup() {
  compose exec -T -e RESTIC_REPOSITORY="$REPO" -e RESTIC_PASSWORD="$SENHA" backup "$@"
}
sql() {
  compose exec -T db psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -tAq -c "$1"
}
passo() { echo; echo "==> $*"; }
falha() { echo "FALHA: $*" >&2; exit 1; }

# A API do Storage chamada de dentro do proprio container `storage`, com a
# service role dele. Prova o caminho que o portal usa — linha em
# storage.objects, arquivo no volume e os atributos estendidos que o backend
# de arquivo grava nele —, e nao so o disco.
#   storage_api <METODO> <caminho> [corpo] [content-type]
storage_api() {
  compose exec -T -e METODO="$1" -e CAMINHO="$2" -e CORPO="${3:-}" -e TIPO="${4:-text/plain}" \
    storage node -e '
      (async () => {
        const { METODO, CAMINHO, CORPO, TIPO, SERVICE_KEY } = process.env;
        const headers = { authorization: `Bearer ${SERVICE_KEY}` };
        if (METODO !== "GET") Object.assign(headers, { "content-type": TIPO, "x-upsert": "true" });
        const r = await fetch(`http://storage:5000${CAMINHO}`, {
          method: METODO,
          headers,
          body: METODO === "GET" ? undefined : CORPO,
        });
        const texto = await r.text();
        if (!r.ok) {
          console.error(`${METODO} ${CAMINHO}: ${r.status} ${texto}`);
          process.exit(1);
        }
        process.stdout.write(texto);
      })().catch((erro) => { console.error(erro); process.exit(1); });'
}
apagar_objetos() {
  lista=""
  for nome in "$@"; do lista="$lista${lista:+,}\"$nome\""; done
  storage_api DELETE "/object/$BUCKET" "{\"prefixes\":[$lista]}" application/json > /dev/null
}
# Ha arquivo do objeto no volume do Storage? O backend de arquivo guarda em
# <tenant>/<bucket>/<nome>[/<versao>]; o padrao cobre os dois formatos.
arquivo_no_volume() {
  compose exec -T backup find /dados/storage -path "*/$BUCKET/$1*" -type f | grep -q .
}

# md5 do conteudo de cada tabela restaurada, combinado num so. Independe do
# que o restaurar.sh confere (contagens): aqui e o dado inteiro.
IMPRESSAO="
  select md5(string_agg(tabela || ':' || h, ',' order by tabela)) from (
    select format('%I.%I', schemaname, tablename) as tabela,
      (xpath('/row/h/text()', query_to_xml(format(
        'select md5(coalesce(string_agg(t::text, %L order by t::text), %L)) as h from %I.%I t',
        E'\n', '', schemaname, tablename), false, true, '')))[1]::text as h
    from pg_tables
    where schemaname in ('public', 'auth', 'storage')
      and schemaname || '.' || tablename not in ('auth.schema_migrations', 'storage.migrations')
  ) x;"
BUCKETS="select string_agg(id, ',' order by id) from storage.buckets;"

JA_ESTAVA_DE_PE="$(compose ps -q backup 2>/dev/null || true)"

limpar() {
  codigo=$?
  docker rm -f "$REST" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  apagar_objetos "$ORIGINAL" "$LIXO" >/dev/null 2>&1 || true
  sql "delete from migrations.schema_migrations where version = '9999_teste_backup';" >/dev/null 2>&1 || true
  # Sai como entrou: o servico so existe com o profile, e o `supabase:down`
  # sem ele deixaria o container pendurado na rede do stack.
  [ -n "$JA_ESTAVA_DE_PE" ] || compose rm -fs backup >/dev/null 2>&1 || true
  [ "$codigo" -eq 0 ] && echo && echo "OK: backup e restauracao conferidos de ponta a ponta."
  exit "$codigo"
}
trap limpar EXIT

passo "servico backup (profile backup) no projeto $PROJETO"
compose up -d --build --no-deps backup
for _ in $(seq 1 30); do
  compose exec -T backup test -s /estado/metricas/metricas.prom 2>/dev/null && break
  sleep 1
done
compose exec -T backup test -s /estado/metricas/metricas.prom || falha "o servico backup nao terminou de subir"
if [ -z "$(compose exec -T backup printenv RESTIC_REPOSITORY 2>/dev/null || true)" ]; then
  compose exec -T backup grep -qx 'brandplay_backup_configurado 0' /estado/metricas/metricas.prom \
    || falha "sem BACKUP_REPOSITORY o status deveria dizer brandplay_backup_configurado 0"
  if compose exec -T backup test -s /etc/crontabs/root; then
    falha "sem BACKUP_REPOSITORY o servico agendou tarefa"
  fi
  echo "sem BACKUP_REPOSITORY: nada agendado, como esperado"
fi

passo "rest-server descartavel em --append-only na rede ${PROJETO}_default"
docker rm -f "$REST" >/dev/null 2>&1 || true
docker run -d --name "$REST" --network "${PROJETO}_default" -v "$VOLUME:/data" \
  -e DISABLE_AUTHENTICATION=1 -e OPTIONS=--append-only restic/rest-server:0.13.0 >/dev/null

passo "estado de referencia"
storage_api POST "/object/$BUCKET/$ORIGINAL" original > /dev/null
arquivo_no_volume "$ORIGINAL" || falha "o upload nao gravou o arquivo no volume do Storage"
ANTES="$(sql "$IMPRESSAO")"
ANTES_BUCKETS="$(sql "$BUCKETS")"
USUARIOS="$(sql "select count(*) from auth.users;")"
[ "$USUARIOS" -gt 0 ] || falha "o stack nao tem usuarios; rode o seed antes (npm run supabase:seed)"
echo "impressao $ANTES ($USUARIOS usuarios; buckets $ANTES_BUCKETS)"

passo "backup"
no_backup backup.sh
no_backup cat /estado/metricas/metricas.prom | grep -q '^brandplay_backup_ultimo_status{tarefa="backup"} 1$' \
  || falha "status de sucesso ausente em /estado/metricas/metricas.prom"

passo "append-only recusa apagar snapshot"
# Confere o snapshot, e nao o codigo de saida: o `restic forget` 0.18 sai com 0
# mesmo quando o servidor responde 403 a remocao.
SNAP="$(no_backup sh -c 'restic snapshots --json | jq -r ".[0].short_id"')"
no_backup restic forget "$SNAP" >/dev/null 2>&1 || true
no_backup restic snapshots --json "$SNAP" | grep -q "\"short_id\":\"$SNAP\"" \
  || falha "o repositorio aceitou apagar o snapshot $SNAP"
echo "snapshot $SNAP continua no repositorio, como esperado"

passo "estragando banco e Storage"
apagar_objetos "$ORIGINAL"
storage_api POST "/object/$BUCKET/$LIXO" lixo > /dev/null
sql "set session_replication_role = replica;
  delete from public.organizations;
  delete from auth.users;
  delete from storage.buckets where id <> '$BUCKET';" >/dev/null
ESTRAGADO="$(sql "$IMPRESSAO")"
[ "$ESTRAGADO" != "$ANTES" ] || falha "o estrago nao mudou nada"

passo "destino incompativel e recusado sem tocar no banco"
sql "insert into migrations.schema_migrations (version) values ('9999_teste_backup');" >/dev/null
if no_backup restaurar.sh --confirmo --sem-backup-previo; then
  falha "restaurou num destino com migrations diferentes"
fi
[ "$(sql "$IMPRESSAO")" = "$ESTRAGADO" ] || falha "a recusa alterou o banco"
sql "delete from migrations.schema_migrations where version = '9999_teste_backup';" >/dev/null

passo "sem --confirmo so simula"
no_backup restaurar.sh
[ "$(sql "$IMPRESSAO")" = "$ESTRAGADO" ] || falha "a simulacao alterou o banco"

passo "restauracao"
no_backup restaurar.sh --confirmo
# A impressao vem antes de qualquer leitura pela API, que poderia tocar em
# colunas de acesso de storage.objects.
DEPOIS="$(sql "$IMPRESSAO")"
[ "$DEPOIS" = "$ANTES" ] || falha "conteudo restaurado difere do original ($DEPOIS != $ANTES)"
[ "$(sql "$BUCKETS")" = "$ANTES_BUCKETS" ] || falha "os buckets nao voltaram ($ANTES_BUCKETS)"
[ "$(storage_api GET "/object/$BUCKET/$ORIGINAL")" = "original" ] \
  || falha "o objeto $ORIGINAL nao voltou legivel pela API do Storage"
if storage_api GET "/object/$BUCKET/$LIXO" >/dev/null 2>&1; then
  falha "objeto criado depois do backup continuou acessivel"
fi
if arquivo_no_volume "$LIXO"; then
  falha "arquivo criado depois do backup continuou no volume do Storage"
fi
no_backup restic snapshots --tag pre-restauracao --json | grep -q short_id || falha "sem snapshot pre-restauracao"
echo "conteudo identico ao de antes do backup; objeto de volta pela API"

passo "verificacao (lado da VPS de backup)"
compose exec -T -e RESTIC_REPOSITORY="$REPO" -e RESTIC_PASSWORD="$SENHA" \
  -e VERIFICACAO_ORIGEM="$PROJETO" -e VERIFICACAO_AMOSTRA=100% backup verificar.sh

passo "retencao direto no volume (lado da VPS de backup)"
docker run --rm -v "$VOLUME:/repositorios" -e RESTIC_REPOSITORY=/repositorios/teste \
  -e RESTIC_PASSWORD="$SENHA" --entrypoint /opt/backup/retencao.sh "$PROJETO-backup"
no_backup restic snapshots --tag pre-restauracao --json | grep -q short_id \
  || falha "a retencao apagou o snapshot pre-restauracao"
