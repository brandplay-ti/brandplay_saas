#!/bin/sh
# Restaura um snapshot no banco e no Storage DESTE ambiente
# (docs/runbooks/restore.md).
#
# Uso: restaurar.sh [--snapshot ID] [--origem NOME] [--repositorio r2]
#                   [--sem-storage] [--sem-backup-previo] [--confirmo]
#
#   --snapshot ID         padrao: o ultimo backup `diario` da origem
#   --origem NOME         ambiente que gerou o backup; padrao: BACKUP_ORIGEM
#                         (restaurar producao em homologacao: --origem
#                         brandplay-producao, rodando no container de hml)
#   --repositorio NOME    `principal` (padrao, o rest-server da VPS de backup)
#                         ou `r2` (segunda copia no Cloudflare R2, ADR-0021;
#                         exige as BACKUP_R2_*)
#   --sem-storage         so o banco
#   --sem-backup-previo   nao salva o estado atual antes (stack recem-criado
#                         ou ensaio)
#   --confirmo            sem ele, o script so SIMULA: confere tudo e nao
#                         altera nada
#
# O que volta e o DADO de public, auth e storage. A estrutura vem das
# migrations e dos proprios servicos, por isso o destino precisa estar na
# mesma versao que a origem tinha no backup — o script confere antes e recusa
# se nao estiver. Os dados entram numa transacao so: ou tudo, ou nada.

TAREFA=restaurar
. /opt/backup/comum.sh

SNAPSHOT=""
ORIGEM="${BACKUP_ORIGEM:-}"
REPOSITORIO=principal
COM_STORAGE=1
BACKUP_PREVIO=1
CONFIRMADO=0
while [ $# -gt 0 ]; do
  case "$1" in
    --snapshot) SNAPSHOT="${2:?--snapshot exige um ID}"; shift 2 ;;
    --origem) ORIGEM="${2:?--origem exige um nome}"; shift 2 ;;
    --repositorio) REPOSITORIO="${2:?--repositorio exige principal ou r2}"; shift 2 ;;
    --sem-storage) COM_STORAGE=0; shift ;;
    --sem-backup-previo) BACKUP_PREVIO=0; shift ;;
    --confirmo) CONFIRMADO=1; shift ;;
    *) falhar "argumento desconhecido: $1" ;;
  esac
done

exigir PGPASSWORD ORIGEM
usar_destino "$REPOSITORIO"
[ "$COM_STORAGE" -eq 0 ] || [ -w "$STORAGE_DIR" ] || falhar "$STORAGE_DIR nao esta montado com escrita (use --sem-storage para so o banco)"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# ─── Qual snapshot ───────────────────────────────────────────────────
if [ -z "$SNAPSHOT" ]; then
  SNAPSHOT="$(restic snapshots --host "$ORIGEM" --tag diario --json | jq -r 'sort_by(.time) | last | .short_id // empty')"
  [ -n "$SNAPSHOT" ] || falhar "nenhum backup diario de $ORIGEM no repositorio"
fi
restic snapshots --json "$SNAPSHOT" > "$TMP/snapshot.json" 2>/dev/null || falhar "snapshot $SNAPSHOT nao encontrado"
DESCRICAO="$(jq -r '.[0] | "\(.short_id) de \(.time[0:19]), origem \(.hostname), tags \(.tags // [] | join(","))"' "$TMP/snapshot.json")"
log "snapshot: $DESCRICAO (repositorio $REPOSITORIO)"
log "destino:  $PGUSER@$PGHOST:$PGPORT/$PGDATABASE"

restic restore "$SNAPSHOT:$BANCO_DIR" --target "$TMP/banco" --quiet
DUMP="$TMP/banco/postgres.dump"
[ -s "$DUMP" ] || falhar "o snapshot nao contem $BANCO_DIR/postgres.dump"

# ─── O destino esta na mesma versao? ─────────────────────────────────
[ "$(psql_valor "select to_regclass('migrations.schema_migrations') is not null")" = "t" ] \
  || falhar "o destino nao tem migrations aplicadas; rode supabase/tools/migrate.sh antes"

psql_valor "select version from migrations.schema_migrations order by 1;" > "$TMP/migrations-destino.txt"
psql_valor "
  select 'auth ' || coalesce(max(version)::text, '-') from auth.schema_migrations
  union all select 'storage ' || coalesce(max(id)::text, '-') from storage.migrations
  union all select 'postgres ' || (current_setting('server_version_num')::int / 10000)::text;" > "$TMP/versoes-destino.txt"

incompativel=0
if ! diff "$TMP/banco/migrations.txt" "$TMP/migrations-destino.txt" > "$TMP/diff-migrations"; then
  log "migrations diferentes (- backup, + destino):"
  grep '^[-+][^-+]' "$TMP/diff-migrations" | sed 's/^/    /'
  incompativel=1
fi
if ! diff "$TMP/banco/versoes.txt" "$TMP/versoes-destino.txt" > "$TMP/diff-versoes"; then
  log "versoes de servico diferentes (- backup, + destino):"
  grep '^[-+][^-+]' "$TMP/diff-versoes" | sed 's/^/    /'
  incompativel=1
fi
[ "$incompativel" -eq 0 ] || falhar "destino incompativel com o backup; alinhe migrations e imagens (docs/runbooks/restore.md)"
log "destino compativel: $(wc -l < "$TMP/migrations-destino.txt") migrations, $(tr '\n' ' ' < "$TMP/versoes-destino.txt")"

# ─── O que entra ─────────────────────────────────────────────────────
pg_restore -l "$DUMP" | awk -v schemas="$SCHEMAS_RESTAURADOS" -v excluidas="$TABELAS_EXCLUIDAS" '
  BEGIN {
    n = split(schemas, s, " "); for (i = 1; i <= n; i++) incluir[s[i]] = 1
    n = split(excluidas, e, " "); for (i = 1; i <= n; i++) fora[e[i]] = 1
  }
  /^[0-9]+;/ && (($4 == "TABLE" && $5 == "DATA") || ($4 == "SEQUENCE" && $5 == "SET")) \
    && ($6 in incluir) && !(($6 "." $7) in fora)
' > "$TMP/toc"
TRUNCAR="$(psql_valor "$SQL_TABELAS" | tr '\n' ',' | sed 's/,$//')"
[ -n "$TRUNCAR" ] || falhar "nenhuma tabela a restaurar no destino"
log "plano: substituir $(grep -c 'TABLE DATA' "$TMP/toc") tabelas de $SCHEMAS_RESTAURADOS$([ "$COM_STORAGE" -eq 1 ] && echo ' e os arquivos do Storage')"

if [ "$CONFIRMADO" -eq 0 ]; then
  log "SIMULACAO: nada foi alterado. Para restaurar, repita com --confirmo."
  exit 0
fi

# ─── Restauracao ─────────────────────────────────────────────────────
if [ "$BACKUP_PREVIO" -eq 1 ]; then
  # So no repositorio de onde a restauracao le: e o que se sabe estar de pe.
  # Restaurar do R2 porque a VPS de backup se perdeu nao pode depender dela.
  log "salvando o estado atual (tag pre-restauracao, repositorio $REPOSITORIO)"
  /opt/backup/backup.sh pre-restauracao "$REPOSITORIO"
fi

# `begin`/`commit` explicitos, e nao `psql --single-transaction`: se o
# pg_restore falhar no meio, o `commit` nunca e enviado e o fim da entrada
# derruba a sessao com a transacao aberta — rollback. Com
# --single-transaction, o psql confirmaria o que tivesse recebido ate ali, com
# as tabelas ja truncadas.
#
# `session_replication_role = replica` desliga gatilhos e checagem de FK
# durante a carga: os gatilhos de cadastro e de limite de plano nao podem
# disparar sobre dado que ja passou por eles na origem.
log "restaurando o banco"
{
  echo "begin;"
  echo "set local session_replication_role = replica;"
  echo "truncate table $TRUNCAR;"
  pg_restore --data-only -L "$TMP/toc" -f - "$DUMP" || exit 1
  echo "commit;"
} | psql -v ON_ERROR_STOP=1 -q -f - > /dev/null

if [ "$COM_STORAGE" -eq 1 ]; then
  log "restaurando os arquivos do Storage"
  # `--delete` remove o que nao existia no snapshot: arquivo orfao de um
  # objeto que o banco restaurado nao conhece mais.
  restic restore "$SNAPSHOT:$STORAGE_DIR" --target "$STORAGE_DIR" --delete --quiet
fi

# ─── Conferencia ─────────────────────────────────────────────────────
psql_valor "$SQL_CONTAGENS" > "$TMP/contagens-destino.txt"
if ! diff "$TMP/banco/contagens.txt" "$TMP/contagens-destino.txt" > "$TMP/diff-contagens"; then
  log "contagens divergentes (- backup, + destino):"
  grep '^[-+][^-+]' "$TMP/diff-contagens" | sed 's/^/    /'
  falhar "o banco foi restaurado, mas as contagens nao batem — houve escrita durante a restauracao? Confira antes de liberar o acesso"
fi

log "ok: $(wc -l < "$TMP/contagens-destino.txt") tabelas conferidas linha a linha com o backup"
log "proximo passo: npm run supabase:checar e os fluxos criticos (docs/runbooks/restore.md)"
