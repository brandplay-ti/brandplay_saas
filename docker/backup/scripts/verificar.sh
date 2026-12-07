#!/bin/sh
# Confere o repositorio e o ultimo backup de uma origem. Roda na VPS de backup
# (docker/backup-servidor/), longe da producao: se o backup parar de chegar,
# quem percebe e este lado, mesmo com a VPS de producao fora do ar.
#
# Falha quando:
#   * a estrutura do repositorio ou uma amostra dos dados esta corrompida
#     (`restic check --read-data-subset`);
#   * o ultimo backup `diario` e mais velho que VERIFICACAO_IDADE_MAXIMA_HORAS;
#   * o dump nao le ate o fim (`pg_restore` completo para /dev/null) ou chegou
#     sem as contagens.
#
# A prova de que a restauracao funciona e outra: o teste de backup do CI
# (docker/backup/testar.sh) e o ensaio periodico em homologacao.
#
# Uso: verificar.sh [principal|r2]   padrao `principal`; `r2` confere a
# segunda copia (ADR-0021), com tarefa e ping proprios.

TAREFA=verificacao
. /opt/backup/comum.sh

DESTINO="${1:-principal}"
TAREFA="verificacao$(sufixo_destino "$DESTINO")"
usar_destino "$DESTINO"
exigir VERIFICACAO_ORIGEM
IDADE_MAXIMA_HORAS="${VERIFICACAO_IDADE_MAXIMA_HORAS:-26}"

INICIO="$(date +%s)"
TMP="$(mktemp -d)"
finalizar() {
  codigo=$?
  rm -rf "$TMP"
  if [ "$codigo" -ne 0 ]; then
    registrar_resultado 0 "$INICIO" "$TMP.extras"
    log "FALHOU (codigo $codigo)"
  fi
  rm -f "$TMP.extras"
}
trap finalizar EXIT

log "conferindo a estrutura e ${VERIFICACAO_AMOSTRA:-5%} dos dados do repositorio"
restic check --read-data-subset "${VERIFICACAO_AMOSTRA:-5%}" --quiet

restic snapshots --host "$VERIFICACAO_ORIGEM" --tag diario --json > "$TMP/snapshots.json"
SNAPSHOT="$(jq -r 'sort_by(.time) | last | .short_id // empty' "$TMP/snapshots.json")"
[ -n "$SNAPSHOT" ] || falhar "nenhum backup diario de $VERIFICACAO_ORIGEM"

# Horario do snapshot em epoch. O restic grava com o fuso de quem fez o backup
# (`-03:00`), que o `fromdateiso8601` do jq nao aceita: converte a mao.
CRIADO="$(jq -r '
  sort_by(.time) | last | .time
  | capture("^(?<d>[^.]{19})(\\.[0-9]+)?(?<z>Z|[+-][0-9]{2}:[0-9]{2})$")
  | ((.d + "Z") | fromdateiso8601) -
    (if .z == "Z" then 0
     else (if .z[0:1] == "-" then -1 else 1 end)
          * ((.z[1:3] | tonumber) * 3600 + (.z[4:6] | tonumber) * 60)
     end)' "$TMP/snapshots.json")"
IDADE=$(($(date +%s) - CRIADO))
echo "brandplay_backup_idade_ultimo_snapshot_seconds{origem=\"$VERIFICACAO_ORIGEM\",tarefa=\"$TAREFA\"} $IDADE" > "$TMP.extras"
[ "$IDADE" -le $((IDADE_MAXIMA_HORAS * 3600)) ] \
  || falhar "ultimo backup de $VERIFICACAO_ORIGEM tem $((IDADE / 3600))h (limite ${IDADE_MAXIMA_HORAS}h): o backup da producao parou?"

restic restore "$SNAPSHOT:$BANCO_DIR" --target "$TMP/banco" --quiet
[ -s "$TMP/banco/contagens.txt" ] || falhar "snapshot $SNAPSHOT sem contagens.txt"
pg_restore -l "$TMP/banco/postgres.dump" > /dev/null
pg_restore -f /dev/null "$TMP/banco/postgres.dump"

LINHAS="$(awk '{ total += $2 } END { print total + 0 }' "$TMP/banco/contagens.txt")"
echo "brandplay_backup_linhas_ultimo_snapshot{origem=\"$VERIFICACAO_ORIGEM\",tarefa=\"$TAREFA\"} $LINHAS" >> "$TMP.extras"
registrar_resultado 1 "$INICIO" "$TMP.extras"

log "ok: snapshot $SNAPSHOT com $((IDADE / 3600))h, $LINHAS linhas, dump legivel ate o fim"
if [ "$DESTINO" = r2 ]; then pingar "${VERIFICACAO_R2_PING_URL:-}"; else pingar "${VERIFICACAO_PING_URL:-}"; fi
