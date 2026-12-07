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
# E a segunda copia no R2 (ADR-0021), contra um Garage descartavel na rede do
# stack: o mesmo backup chega aos dois destinos, a falha do principal nao
# impede o R2, a retencao do R2 nao apaga nada recente nos prefixos que o
# bucket lock trava, a verificacao le o R2, e a restauracao a partir do R2
# devolve o mesmo conteudo.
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
. "$(dirname -- "$0")/teste-garage.sh"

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
# Senha do principal no proximo `no_backup` (o teste da falha usa uma errada).
SENHA_PRINCIPAL="$SENHA"

# Segunda copia (ADR-0021): Garage no papel do R2, regiao `auto` como a do R2,
# para o backup usar o padrao de BACKUP_R2_REGIAO.
S3="$PROJETO-teste-backup-s3"
S3_CONF_VOL="$PROJETO-teste-backup-s3-conf"
BUCKET_R2=brandplay-backup-teste
R2_REPO="s3:http://$S3:3900/$BUCKET_R2/producao"
R2_CHAVE="$(garage_chave 5)"
R2_SEGREDO="$(garage_segredo 6)"
R2_SENHA="senha-de-teste-da-copia-r2"
TMPT="$(mktemp -d)"

# Objetos de teste num bucket privado criado pelas migrations (0007).
BUCKET=delivery-evidence
ORIGINAL="teste-backup/original.txt"
LIXO="teste-backup/lixo.txt"

no_backup() {
  compose exec -T -e RESTIC_REPOSITORY="$REPO" -e RESTIC_PASSWORD="$SENHA_PRINCIPAL" \
    -e BACKUP_R2_REPOSITORY="$R2_REPO" -e BACKUP_R2_RESTIC_PASSWORD="$R2_SENHA" \
    -e BACKUP_R2_ACCESS_KEY_ID="$R2_CHAVE" -e BACKUP_R2_SECRET_ACCESS_KEY="$R2_SEGREDO" \
    backup "$@"
}
# Um comando com o restic apontado para o repositorio do R2.
no_r2() {
  no_backup sh -c '. /opt/backup/comum.sh; usar_destino r2; "$@"' sh "$@"
}
status_de() {
  no_backup cat /estado/metricas/metricas.prom | sed -n "s/^brandplay_backup_ultimo_status{tarefa=\"$1\"} //p"
}
# Objetos do repositorio do R2 nos prefixos que o bucket lock trava (ADR-0021),
# lidos direto do bucket e nao pelo restic.
travados() {
  compose exec -T -e RCLONE_CONFIG_T_TYPE=s3 -e RCLONE_CONFIG_T_PROVIDER=Other \
    -e RCLONE_CONFIG_T_ENDPOINT="http://$S3:3900" -e RCLONE_CONFIG_T_REGION=auto \
    -e RCLONE_CONFIG_T_FORCE_PATH_STYLE=true -e RCLONE_CONFIG_T_ACCESS_KEY_ID="$R2_CHAVE" \
    -e RCLONE_CONFIG_T_SECRET_ACCESS_KEY="$R2_SEGREDO" backup \
    rclone lsf -R --files-only "t:$BUCKET_R2/producao" | grep -E '^(data/|snapshots/|keys/|config$)' | sort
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
  docker rm -f "$REST" "$S3" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" "$S3_CONF_VOL" >/dev/null 2>&1 || true
  rm -rf "$TMPT"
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

passo "Garage descartavel no papel do R2 (bucket e chave so dele)"
docker rm -f "$S3" >/dev/null 2>&1 || true
docker volume rm "$S3_CONF_VOL" >/dev/null 2>&1 || true
garage_subir "$S3" "${PROJETO}_default" "$S3_CONF_VOL" "$PROJETO-backup" auto
garage bucket create "$BUCKET_R2" >/dev/null
garage key import --yes -n backup-escrita "$R2_CHAVE" "$R2_SEGREDO" >/dev/null
garage bucket allow --read --write "$BUCKET_R2" --key backup-escrita >/dev/null

passo "estado de referencia"
storage_api POST "/object/$BUCKET/$ORIGINAL" original > /dev/null
arquivo_no_volume "$ORIGINAL" || falha "o upload nao gravou o arquivo no volume do Storage"
ANTES="$(sql "$IMPRESSAO")"
ANTES_BUCKETS="$(sql "$BUCKETS")"
USUARIOS="$(sql "select count(*) from auth.users;")"
[ "$USUARIOS" -gt 0 ] || falha "o stack nao tem usuarios; rode o seed antes (npm run supabase:seed)"
echo "impressao $ANTES ($USUARIOS usuarios; buckets $ANTES_BUCKETS)"

passo "backup nos dois destinos"
no_backup backup.sh
[ "$(status_de backup)" = 1 ] || falha "status de sucesso do principal ausente em /estado/metricas/metricas.prom"
[ "$(status_de backup-r2)" = 1 ] || falha "status de sucesso do R2 ausente em /estado/metricas/metricas.prom"
[ "$(no_r2 sh -c 'restic snapshots --json | jq length')" = 1 ] || falha "o backup nao chegou ao R2"

passo "falha no principal nao impede o R2"
SENHA_PRINCIPAL=senha-errada
if no_backup backup.sh; then falha "o backup saiu com sucesso sem conseguir gravar no principal"; fi
SENHA_PRINCIPAL="$SENHA"
[ "$(status_de backup)" = 0 ] || falha "a falha do principal nao ficou no status"
[ "$(status_de backup-r2)" = 1 ] || falha "o R2 nao ficou com sucesso"
[ "$(no_r2 sh -c 'restic snapshots --json | jq length')" = 2 ] || falha "o R2 nao recebeu o backup com o principal fora"
echo "principal com falha no status, R2 com o snapshot novo"

passo "append-only recusa apagar snapshot"
# Confere o snapshot, e nao o codigo de saida: o `restic forget` 0.18 sai com 0
# mesmo quando o servidor responde 403 a remocao.
SNAP="$(no_backup sh -c 'restic snapshots --json | jq -r ".[0].short_id"')"
no_backup restic forget "$SNAP" >/dev/null 2>&1 || true
no_backup restic snapshots --json "$SNAP" | grep -q "\"short_id\":\"$SNAP\"" \
  || falha "o repositorio aceitou apagar o snapshot $SNAP"
echo "snapshot $SNAP continua no repositorio, como esperado"

passo "trava do R2: a retencao da segunda copia nao apaga nada recente"
# Snapshots com data de 2 a 12 dias atras e um de 40, como se o backup tivesse
# rodado esses dias. No R2 real os objetos teriam essa idade; aqui sao todos de
# agora, entao a retencao so pode apagar o snapshot de 40 dias (que o R2 ja
# teria liberado) e nada mais nos prefixos travados.
no_r2 sh -c 'for d in 2 3 4 5 6 7 8 9 10 11 12 40; do
  restic backup -q --host "$BACKUP_ORIGEM" --tag diario \
    --time "$(date -d "@$(($(date +%s) - d * 86400))" "+%Y-%m-%d %H:%M:%S")" /dados/db-config
done'
VELHO="$(no_r2 sh -c 'restic snapshots --json | jq -r "sort_by(.time) | .[0].id"')"
travados > "$TMPT/antes"
# Sem o --keep-within, a mesma politica esqueceria snapshots recentes, que o
# bucket lock recusaria apagar.
SEM_DENTRO="$(no_r2 sh -c 'restic forget --dry-run --json --tag diario --group-by host,tags --keep-daily 1 \
  | jq "[.[] | (.remove // []) | length] | add"')"
[ "$SEM_DENTRO" -gt 1 ] || falha "o teste deveria ter snapshots recentes fora de --keep-daily 1"
no_backup env RETENCAO_DIARIOS=1 RETENCAO_SEMANAIS=0 RETENCAO_MENSAIS=0 retencao.sh r2
travados > "$TMPT/depois"
APAGADOS="$(comm -23 "$TMPT/antes" "$TMPT/depois")"
[ "$APAGADOS" = "snapshots/$VELHO" ] || falha "a retencao do R2 apagou alem do snapshot de 40 dias:
$APAGADOS"
[ "$(status_de retencao-r2)" = 1 ] || falha "status da retencao do R2 ausente"
echo "so snapshots/${VELHO%"${VELHO#????????}"} saiu; sem --keep-within sairiam $SEM_DENTRO, inclusive os recentes"

passo "verificacao do R2 (lado da VPS de backup)"
no_backup env VERIFICACAO_ORIGEM="$PROJETO" VERIFICACAO_AMOSTRA=100% verificar.sh r2
[ "$(status_de verificacao-r2)" = 1 ] || falha "status da verificacao do R2 ausente"

estragar() {
  passo "estragando banco e Storage"
  apagar_objetos "$ORIGINAL"
  storage_api POST "/object/$BUCKET/$LIXO" lixo > /dev/null
  sql "set session_replication_role = replica;
    delete from public.organizations;
    delete from auth.users;
    delete from storage.buckets where id <> '$BUCKET';" >/dev/null
  ESTRAGADO="$(sql "$IMPRESSAO")"
  [ "$ESTRAGADO" != "$ANTES" ] || falha "o estrago nao mudou nada"
}

# Conteudo, buckets e objetos iguais aos de antes do backup.
conferir_restauracao() {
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
}

estragar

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
conferir_restauracao
no_backup restic snapshots --tag pre-restauracao --json | grep -q short_id || falha "sem snapshot pre-restauracao"
no_r2 restic snapshots --tag pre-restauracao --json | grep -q short_id \
  && falha "o estado anterior foi para o R2, mas a restauracao leu do principal"
echo "conteudo identico ao de antes do backup; objeto de volta pela API"

estragar

passo "restauracao a partir do R2"
no_backup restaurar.sh --repositorio r2 --confirmo
conferir_restauracao
no_r2 restic snapshots --tag pre-restauracao --json | grep -q short_id \
  || falha "sem snapshot pre-restauracao no R2"
echo "conteudo identico ao de antes do backup, lido do R2"

passo "verificacao (lado da VPS de backup)"
compose exec -T -e RESTIC_REPOSITORY="$REPO" -e RESTIC_PASSWORD="$SENHA" \
  -e VERIFICACAO_ORIGEM="$PROJETO" -e VERIFICACAO_AMOSTRA=100% backup verificar.sh

passo "retencao direto no volume (lado da VPS de backup)"
docker run --rm -v "$VOLUME:/repositorios" -e RESTIC_REPOSITORY=/repositorios/teste \
  -e RESTIC_PASSWORD="$SENHA" --entrypoint /opt/backup/retencao.sh "$PROJETO-backup"
no_backup restic snapshots --tag pre-restauracao --json | grep -q short_id \
  || falha "a retencao apagou o snapshot pre-restauracao"

passo "agenda: so com a segunda copia, o backup e a retencao e verificacao do R2"
AGENDA="$(docker run --rm -e BACKUP_R2_REPOSITORY="$R2_REPO" -e BACKUP_CRON='0 1 * * *' \
  -e RETENCAO_CRON='0 5 * * *' -e RETENCAO_R2_CRON='30 5 * * *' -e VERIFICACAO_R2_CRON='30 6 * * *' \
  --entrypoint sh "$PROJETO-backup" -c '/opt/backup/entrypoint.sh & sleep 2; cat /etc/crontabs/root')"
echo "$AGENDA" | grep -q '/opt/backup/backup.sh >' || falha "sem BACKUP_REPOSITORY, o backup para o R2 nao foi agendado"
echo "$AGENDA" | grep -q '/opt/backup/retencao.sh r2 >' || falha "a retencao do R2 nao foi agendada"
echo "$AGENDA" | grep -q '/opt/backup/verificar.sh r2 >' || falha "a verificacao do R2 nao foi agendada"
if echo "$AGENDA" | grep -q '/opt/backup/retencao.sh >'; then
  falha "agendou a retencao do principal sem BACKUP_REPOSITORY"
fi
