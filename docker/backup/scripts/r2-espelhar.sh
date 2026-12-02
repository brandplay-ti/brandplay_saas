#!/bin/sh
# Espelho diario do bucket do Cloudflare R2 na VPS de backup (ADR-0019,
# docs/runbooks/backup-r2.md).
#
#   1. `rclone sync` do bucket para $ESPELHO_DIR/atual, com a chave SO
#      LEITURA. O que mudou ou sumiu no R2 nao e apagado aqui: vai para
#      $ESPELHO_DIR/antigos/<rodada>/ (`--backup-dir`) e fica la por
#      ESPELHO_RETENCAO_DIAS;
#   2. confere que todo objeto que ja existia no R2 no inicio da rodada esta
#      no espelho com o mesmo tamanho (e o mesmo md5, quando o R2 informa);
#   3. apaga as rodadas de `antigos/` fora da retencao.
#
# Recusa, antes de mexer em qualquer coisa, a rodada que tiraria mais de
# ESPELHO_MAX_APAGAR objetos do espelho (bucket esvaziado por engano ou de
# proposito, chave apontando para o bucket errado): o espelho fica como
# estava e a falha aparece no status. Para
# aceitar uma exclusao grande e legitima, rode uma vez com
# `ESPELHO_MAX_APAGAR=-1` (sem limite).

TAREFA=espelho-r2
. /opt/backup/comum.sh
. /opt/backup/r2-comum.sh

exigir ESPELHO_R2_BUCKET ESPELHO_R2_ACCESS_KEY_ID ESPELHO_R2_SECRET_ACCESS_KEY
RETENCAO_DIAS="${ESPELHO_RETENCAO_DIAS:-90}"
MAX_APAGAR="${ESPELHO_MAX_APAGAR:-1000}"

mkdir -p "$ESPELHO_ATUAL" "$ESPELHO_ANTIGOS" "$ESTADO_DIR"
exec 9>"$ESTADO_DIR/espelho-r2.lock"
flock -n 9 || falhar "outro espelho em andamento"

INICIO="$(date +%s)"
TMP="$(mktemp -d)"
finalizar() {
  codigo=$?
  rm -rf "$TMP"
  if [ "$codigo" -ne 0 ]; then
    registrar_resultado 0 "$INICIO"
    log "FALHOU (codigo $codigo)"
  fi
}
trap finalizar EXIT

configurar_remoto ORIGEM "$ESPELHO_R2_ACCESS_KEY_ID" "$ESPELHO_R2_SECRET_ACCESS_KEY"
RODADA="$(date -u +%Y-%m-%dT%H%M%SZ)"
log "inicio: bucket $ESPELHO_R2_BUCKET, rodada $RODADA"

# ─── Trava de exclusao em massa ──────────────────────────────────────
# Conta ANTES quantos objetos sairiam do espelho. O `--max-delete` do rclone
# sozinho para so depois de apagar N, e a rodada recusada deixaria o espelho
# pela metade. Custa uma listagem a mais do bucket (classe A, 1 por 1.000).
rclone lsf -R --files-only --fast-list "origem:$ESPELHO_R2_BUCKET" 2> "$TMP/erro" \
  | sort > "$TMP/no-r2" || falhar "nao consegui listar o bucket: $(tail -n1 "$TMP/erro")"
rclone lsf -R --files-only "$ESPELHO_ATUAL" | sort > "$TMP/no-espelho"
SAIRIAM="$(comm -13 "$TMP/no-r2" "$TMP/no-espelho" | wc -l)"
if [ "$MAX_APAGAR" -ge 0 ] && [ "$SAIRIAM" -gt "$MAX_APAGAR" ]; then
  falhar "a rodada tiraria $SAIRIAM objetos do espelho (limite ESPELHO_MAX_APAGAR=$MAX_APAGAR; o bucket tem $(wc -l < "$TMP/no-r2")). Nada foi alterado. Confira o bucket antes de liberar (docs/runbooks/backup-r2.md)"
fi

# `-M` leva os metadados (content-type, content-disposition, x-amz-meta-*)
# para atributos estendidos do arquivo, e a restauracao os devolve: a chave do
# objeto nao tem extensao, entao sem eles o tipo voltaria como
# application/octet-stream.
#
# `--fast-list` lista o bucket com uma requisicao por 1.000 objetos (classe A
# do R2). O download e gratis (sem egress no R2), mas cada GET e classe B: so
# baixa o que mudou (tamanho e data).
#
# Se a listagem falhar no meio, o rclone nao apaga nada do espelho.
if ! rclone sync "origem:$ESPELHO_R2_BUCKET" "$ESPELHO_ATUAL" \
  --backup-dir "$ESPELHO_ANTIGOS/$RODADA" \
  --max-delete "$MAX_APAGAR" \
  -M --fast-list --transfers "${ESPELHO_TRANSFERENCIAS:-4}" --checkers 16 \
  --stats 1h --stats-log-level NOTICE --use-json-log --log-level NOTICE \
  2> "$TMP/sync.log"; then
  grep -o '"msg":"[^"]*"' "$TMP/sync.log" | tail -n 5 | sed 's/^/    /' >&2
  # O `--max-delete` so dispara se o bucket mudou entre a listagem e o sync;
  # o que ja saiu foi para antigos/, nao se perdeu.
  falhar "rclone sync falhou"
fi
STATS="$(jq -c 'select(.stats != null) | .stats' "$TMP/sync.log" 2>/dev/null | tail -n1 || true)"
[ -n "$STATS" ] || STATS='{}'
COPIADOS="$(echo "$STATS" | jq -r '.transfers // 0')"
COPIADOS_BYTES="$(echo "$STATS" | jq -r '.bytes // 0')"
APAGADOS="$(echo "$STATS" | jq -r '.serverSideMoves // 0')"

# ─── Conferencia ─────────────────────────────────────────────────────
# So objetos mais velhos que o inicio da rodada (com folga de 1 min): o que
# chegou ao R2 durante o sync entra na rodada de amanha e nao e falha.
IDADE_MINIMA="$(($(date +%s) - INICIO + 60))s"
if ! rclone check "origem:$ESPELHO_R2_BUCKET" "$ESPELHO_ATUAL" --one-way \
  --min-age "$IDADE_MINIMA" --fast-list --checkers 16 \
  --use-json-log --log-level NOTICE 2> "$TMP/check.log"; then
  grep -o '"msg":"[^"]*"' "$TMP/check.log" | tail -n 10 | sed 's/^/    /' >&2
  falhar "o espelho nao confere com o bucket"
fi

# ─── Retencao das versoes antigas ────────────────────────────────────
# O nome da pasta e a data da rodada em UTC: comparar como texto basta.
LIMITE="$(date -u -d "@$(($(date +%s) - RETENCAO_DIAS * 86400))" +%Y-%m-%dT%H%M%SZ)"
for pasta in "$ESPELHO_ANTIGOS"/*; do
  [ -d "$pasta" ] || continue
  nome="$(basename "$pasta")"
  if [ "$nome" \< "$LIMITE" ]; then
    log "retencao: removendo $nome (mais de $RETENCAO_DIAS dias)"
    rm -rf "$pasta"
  fi
done

read -r OBJETOS BYTES <<EOF
$(tamanho_local "$ESPELHO_ATUAL")
EOF
read -r OBJETOS_ANTIGOS BYTES_ANTIGOS <<EOF
$(tamanho_local "$ESPELHO_ANTIGOS")
EOF
{
  echo "brandplay_espelho_r2_objetos $OBJETOS"
  echo "brandplay_espelho_r2_bytes $BYTES"
  echo "brandplay_espelho_r2_antigos_objetos $OBJETOS_ANTIGOS"
  echo "brandplay_espelho_r2_antigos_bytes $BYTES_ANTIGOS"
  echo "brandplay_espelho_r2_copiados_bytes $COPIADOS_BYTES"
} > "$TMP/extras"
registrar_resultado 1 "$INICIO" "$TMP/extras"

log "ok: $OBJETOS objetos ($BYTES bytes) no espelho; $COPIADOS copiados ($COPIADOS_BYTES bytes), $APAGADOS para antigos/; $(($(date +%s) - INICIO))s"
pingar "${ESPELHO_PING_URL:-}"
