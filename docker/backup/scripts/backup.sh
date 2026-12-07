#!/bin/sh
# Backup completo do ambiente, num snapshot restic so:
#
#   /backup/banco/papeis.sql       papeis do cluster (sem senha — ver abaixo)
#   /backup/banco/postgres.dump    o banco `postgres` INTEIRO (pg_dump -Fc)
#   /backup/banco/contagens.txt    linhas por tabela restaurada  \  no mesmo
#   /backup/banco/migrations.txt   migrations aplicadas           > instante
#   /backup/banco/versoes.txt      versoes de auth/storage/pg    /  do dump
#   /dados/storage                 arquivos do Storage
#   /dados/db-config               chave raiz do pgsodium (Vault)
#
# O dump e tirado uma vez e o mesmo conteudo vai para cada destino
# configurado: o rest-server da VPS de backup (`principal`, ADR-0009) e o
# bucket do Cloudflare R2 (`r2`, ADR-0021). A falha num destino nao impede o
# outro; cada um tem a propria tarefa no status (`backup`, `backup-r2`) e o
# proprio ping. O script sai com erro se algum destino falhou.
#
# Uso: backup.sh [tag] [destino]
#   tag      padrao `diario`; a restauracao usa `pre-restauracao` para guardar
#            o estado que vai sobrescrever.
#   destino  `principal` ou `r2`; padrao: todos os configurados. A
#            restauracao passa o destino de onde esta restaurando, que e o que
#            se sabe estar acessivel.

TAREFA=backup
. /opt/backup/comum.sh

TAG="${1:-diario}"
DESTINOS="${2:-$(destinos_configurados)}"
[ -n "$DESTINOS" ] || falhar "nenhum destino: defina BACKUP_REPOSITORY ou BACKUP_R2_REPOSITORY"
exigir PGPASSWORD BACKUP_ORIGEM
[ -d "$STORAGE_DIR" ] || falhar "$STORAGE_DIR nao esta montado: o backup sairia sem os arquivos do Storage"
[ -d "$DB_CONFIG_DIR" ] || falhar "$DB_CONFIG_DIR nao esta montado: o backup sairia sem a chave do Vault"

mkdir -p "$ESTADO_DIR"
exec 9>"$ESTADO_DIR/backup.lock"
flock -n 9 || falhar "outro backup em andamento"

INICIO="$(date +%s)"
TMP="$(mktemp -d)"
CONTROLE_PID=""
# Destinos cujo resultado ainda nao foi registrado. Se o script morrer antes
# de envia-los (no dump, por exemplo), todos ficam com falha no status.
PENDENTES="$DESTINOS"
finalizar() {
  codigo=$?
  [ -n "$CONTROLE_PID" ] && kill "$CONTROLE_PID" 2>/dev/null
  rm -rf "$TMP" "$BANCO_DIR"
  if [ "$codigo" -ne 0 ]; then
    for destino in $PENDENTES; do registrar_falha "$destino"; done
    TAREFA=backup
    log "FALHOU (codigo $codigo)"
  fi
}
trap finalizar EXIT

registrar_falha() {
  TAREFA="backup$(sufixo_destino "$1")"
  registrar_resultado 0 "$INICIO"
  log "FALHOU"
  TAREFA=backup
}

log "inicio: origem $BACKUP_ORIGEM, tag $TAG, destinos: $DESTINOS"

# ─── Um instante so para o dump e para o manifesto ───────────────────
#
# Uma sessao de controle abre uma transacao repeatable read e exporta o
# snapshot dela; o pg_dump usa esse snapshot, e as contagens rodam dentro da
# mesma transacao. Com o banco recebendo escrita, contar antes ou depois do
# dump daria numeros que nao batem com o que foi salvo — e a restauracao
# confere linha a linha contra eles.
mkdir -p "$BANCO_DIR"
mkfifo "$TMP/controle"
psql -v ON_ERROR_STOP=1 -tAq -f "$TMP/controle" 2>"$TMP/erro" &
CONTROLE_PID=$!
exec 8>"$TMP/controle"
cat >&8 <<SQL
begin isolation level repeatable read read only;
\o $TMP/snapshot
select pg_export_snapshot();
\o
SQL

for _ in $(seq 1 150); do
  [ -s "$TMP/snapshot" ] && break
  kill -0 "$CONTROLE_PID" 2>/dev/null || break
  sleep 0.2
done
SNAPSHOT="$(head -n1 "$TMP/snapshot" 2>/dev/null || true)"
[ -n "$SNAPSHOT" ] || falhar "nao foi possivel exportar o snapshot: $(cat "$TMP/erro")"

# Sem senha: elas derivam do POSTGRES_PASSWORD do ambiente, e restaurar o hash
# de outro ambiente trancaria os servicos do destino fora do banco. O arquivo
# e registro dos papeis e atributos, nao algo que a restauracao aplique.
pg_dumpall --globals-only --no-role-passwords -f "$BANCO_DIR/papeis.sql"

# `-Z 0`: o restic comprime e deduplica. Um dump ja comprimido muda por inteiro
# a cada dia e seria enviado inteiro toda noite.
pg_dump --snapshot="$SNAPSHOT" -Fc -Z 0 -f "$BANCO_DIR/postgres.dump"

cat >&8 <<SQL
\o $BANCO_DIR/contagens.txt
$SQL_CONTAGENS
\o $BANCO_DIR/migrations.txt
select version from migrations.schema_migrations order by 1;
\o $BANCO_DIR/versoes.txt
select 'auth ' || coalesce(max(version)::text, '-') from auth.schema_migrations
union all select 'storage ' || coalesce(max(id)::text, '-') from storage.migrations
union all select 'postgres ' || (current_setting('server_version_num')::int / 10000)::text;
\o
commit;
SQL
exec 8>&-
wait "$CONTROLE_PID" || { CONTROLE_PID=""; falhar "sessao de controle falhou: $(cat "$TMP/erro")"; }
CONTROLE_PID=""

log "dump pronto: $(du -h "$BANCO_DIR/postgres.dump" | cut -f1), $(wc -l < "$BANCO_DIR/contagens.txt") tabelas"

# Tamanho do que foi salvo: e o mesmo para todos os destinos.
mkdir -p "$METRICAS_DIR"
{
  echo "brandplay_backup_banco_bytes $(wc -c < "$BANCO_DIR/postgres.dump")"
  echo "brandplay_backup_storage_bytes $(($(du -sk "$STORAGE_DIR" | cut -f1) * 1024))"
} > "$METRICAS_DIR/dump.parte"

# ─── Envio, um destino por vez ───────────────────────────────────────
#
# Cada envio roda num subshell com `set -e` proprio: um erro encerra so aquele
# destino. O `set +e` em volta e necessario porque o `set -e` de dentro e
# ignorado quando o subshell esta num `if`, `&&` ou `||`.
enviar() {
  destino="$1"
  TAREFA="backup$(sufixo_destino "$destino")"
  inicio_destino="$(date +%s)"
  usar_destino "$destino"
  garantir_repositorio

  restic backup --host "$BACKUP_ORIGEM" --tag "$TAG" --json \
    "$BANCO_DIR" "$STORAGE_DIR" "$DB_CONFIG_DIR" > "$TMP/restic-$destino.json"

  resumo="$(jq -c 'select(.message_type == "summary")' "$TMP/restic-$destino.json")"
  [ -n "$resumo" ] || falhar "o restic nao devolveu resumo do snapshot"
  snapshot_id="$(echo "$resumo" | jq -r '.snapshot_id[0:8]')"
  enviado="$(echo "$resumo" | jq -r '.data_added')"

  echo "brandplay_backup_enviado_bytes{tarefa=\"$TAREFA\"} $enviado" > "$TMP/extras-$destino"
  registrar_resultado 1 "$inicio_destino" "$TMP/extras-$destino"
  log "ok: snapshot $snapshot_id, $enviado bytes novos enviados, $(($(date +%s) - inicio_destino))s"

  if [ "$destino" = r2 ]; then pingar "${BACKUP_R2_PING_URL:-}"; else pingar "${BACKUP_PING_URL:-}"; fi
}

FALHAS=""
for destino in $DESTINOS; do
  set +e
  ( set -e; enviar "$destino" )
  codigo=$?
  set -e
  if [ "$codigo" -ne 0 ]; then
    registrar_falha "$destino"
    FALHAS="${FALHAS:+$FALHAS }$destino"
  fi
  PENDENTES="$(echo " $PENDENTES " | sed "s/ $destino / /; s/^ *//; s/ *$//")"
done

[ -z "$FALHAS" ] || { log "terminou com falha em: $FALHAS"; exit 1; }
log "ok: $DESTINOS em $(($(date +%s) - INICIO))s"
