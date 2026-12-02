#!/bin/sh
# Devolve ao R2 os objetos que faltam, a partir do espelho (ADR-0019,
# docs/runbooks/backup-r2.md, "Restaurar").
#
# Uso: r2-restaurar.sh [--bucket NOME] [--prefixo CAMINHO]
#                      [--apagados-desde AAAA-MM-DD] [--confirmo]
#
#   --bucket NOME              destino; padrao ESPELHO_R2_BUCKET (o mesmo de
#                              origem). Outro bucket da mesma conta serve para
#                              ensaio ou para um bucket recriado
#   --prefixo CAMINHO          so objetos sob este caminho, por exemplo
#                              `<organizacao_id>/` ou
#                              `<organizacao_id>/<projeto_id>/`
#   --apagados-desde DATA      tambem devolve objetos que o espelho tirou do
#                              R2 a partir desta data (UTC), pegando a versao
#                              mais recente de cada um em antigos/
#   --confirmo                 sem ele, so SIMULA e lista o que enviaria
#
# NUNCA sobrescreve nem apaga nada no destino: so envia o objeto cuja chave
# nao existe la (`rclone copy --ignore-existing`). Objeto do R2 nao muda de
# conteudo com a mesma chave (o caminho e montado pelo banco com ids), entao
# o que ja esta no destino e o certo.
#
# A chave do espelho e so leitura. A de escrita vem SO na hora, pelo
# ambiente desta execucao, e nao fica no Dockploy:
#   RESTAURAR_R2_ACCESS_KEY_ID, RESTAURAR_R2_SECRET_ACCESS_KEY

TAREFA=restaurar-r2
. /opt/backup/comum.sh
. /opt/backup/r2-comum.sh

BUCKET="${ESPELHO_R2_BUCKET:-}"
PREFIXO=""
DESDE=""
CONFIRMADO=0
while [ $# -gt 0 ]; do
  case "$1" in
    --bucket) BUCKET="${2:?--bucket exige um nome}"; shift 2 ;;
    --prefixo) PREFIXO="${2:?--prefixo exige um caminho}"; shift 2 ;;
    --apagados-desde) DESDE="${2:?--apagados-desde exige AAAA-MM-DD}"; shift 2 ;;
    --confirmo) CONFIRMADO=1; shift ;;
    *) falhar "argumento desconhecido: $1" ;;
  esac
done

[ -n "$BUCKET" ] || falhar "defina ESPELHO_R2_BUCKET ou passe --bucket"
exigir RESTAURAR_R2_ACCESS_KEY_ID RESTAURAR_R2_SECRET_ACCESS_KEY
# O caminho no R2 e so de ids (uuid) e nomes de variante: nada de `..`,
# curingas do rclone nem barra inicial.
if [ -n "$PREFIXO" ]; then
  echo "$PREFIXO" | grep -Eq '^[A-Za-z0-9_-]+(/[A-Za-z0-9_.-]+)*/?$' \
    || falhar "prefixo invalido: use ids separados por /, sem curingas"
  echo "$PREFIXO" | grep -q '\.\.' && falhar "prefixo invalido: '..'"
fi
if [ -n "$DESDE" ]; then
  echo "$DESDE" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' || falhar "--apagados-desde exige AAAA-MM-DD"
fi
[ -d "$ESPELHO_ATUAL" ] || falhar "$ESPELHO_ATUAL nao existe: o espelho nunca rodou nesta VPS?"

configurar_remoto DESTINO "$RESTAURAR_R2_ACCESS_KEY_ID" "$RESTAURAR_R2_SECRET_ACCESS_KEY"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

FILTRO=""
[ -n "$PREFIXO" ] && FILTRO="/${PREFIXO%/}/**"
SIMULAR="--dry-run"
[ "$CONFIRMADO" -eq 1 ] && SIMULAR=""

# Fontes, nesta ordem: o espelho atual e, com --apagados-desde, as rodadas de
# antigos/ da mais nova para a mais velha. Como nada e sobrescrito, a primeira
# fonte que tem a chave vence: a versao mais recente.
echo "$ESPELHO_ATUAL" > "$TMP/fontes"
if [ -n "$DESDE" ]; then
  for pasta in $(ls -1 "$ESPELHO_ANTIGOS" 2>/dev/null | sort -r); do
    [ "$pasta" \< "$DESDE" ] && continue
    echo "$ESPELHO_ANTIGOS/$pasta" >> "$TMP/fontes"
  done
fi

log "destino: bucket $BUCKET${PREFIXO:+, prefixo $PREFIXO}${DESDE:+, apagados desde $DESDE}"
# O destino responde com esta chave? Um erro aqui (chave errada, bucket
# inexistente) aparece antes de qualquer envio.
rclone lsf "destino:$BUCKET" --max-depth 1 > /dev/null 2> "$TMP/erro" \
  || falhar "o destino nao respondeu: $(tail -n1 "$TMP/erro")"

total=0
while read -r fonte; do
  # `-M` devolve content-type e os demais metadados guardados no espelho.
  # shellcheck disable=SC2086 # SIMULAR vazio ou --dry-run
  rclone copy "$fonte" "destino:$BUCKET" --ignore-existing -M \
    ${FILTRO:+--include "$FILTRO"} $SIMULAR \
    --transfers "${ESPELHO_TRANSFERENCIAS:-4}" --checkers 16 \
    --use-json-log --log-level NOTICE --stats 1h --stats-log-level NOTICE \
    2> "$TMP/copia.log" || {
      grep -o '"msg":"[^"]*"' "$TMP/copia.log" | tail -n 5 | sed 's/^/    /' >&2
      falhar "falha ao copiar de $fonte"
    }
  if [ "$CONFIRMADO" -eq 1 ]; then
    n="$(jq -r 'select(.stats != null) | .stats.transfers' "$TMP/copia.log" | tail -n1)"
  else
    n="$(grep -c 'Skipped copy as --dry-run' "$TMP/copia.log" || true)"
    jq -r 'select(.object != null and (.msg | test("dry-run"))) | "    " + .object' "$TMP/copia.log" | head -n 20
  fi
  n="${n:-0}"
  log "$(basename "$fonte"): $n objeto(s) $([ "$CONFIRMADO" -eq 1 ] && echo enviados || echo a enviar)"
  total=$((total + n))
done < "$TMP/fontes"

if [ "$CONFIRMADO" -eq 0 ]; then
  log "SIMULACAO: $total objeto(s) seriam enviados; nada foi alterado. Para restaurar, repita com --confirmo."
  exit 0
fi

# ─── Conferencia ─────────────────────────────────────────────────────
# Todo objeto do espelho atual (dentro do prefixo) tem de estar no destino com
# o mesmo tamanho.
rclone check "$ESPELHO_ATUAL" "destino:$BUCKET" --one-way \
  ${FILTRO:+--include "$FILTRO"} --checkers 16 \
  --use-json-log --log-level NOTICE 2> "$TMP/check.log" || {
    grep -o '"msg":"[^"]*"' "$TMP/check.log" | tail -n 10 | sed 's/^/    /' >&2
    falhar "objetos enviados, mas o destino nao confere com o espelho"
  }
log "ok: $total objeto(s) enviados; o destino tem todo o espelho${PREFIXO:+ sob $PREFIXO}"
