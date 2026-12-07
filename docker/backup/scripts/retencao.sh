#!/bin/sh
# Apaga os snapshots `diario` fora da politica de retencao e libera o espaco.
#
# Roda SO na VPS de backup, direto no diretorio do repositorio: a producao
# escreve pelo rest-server em modo append-only e nao tem como apagar nada —
# e e isso que protege os backups de quem invadir a producao.
#
# Snapshots `pre-restauracao` ficam de fora de proposito (`--tag diario`): eles
# guardam o estado anterior a uma restauracao e saem so a mao, depois que o
# incidente estiver encerrado. Agrupar por tag impede tambem que um deles
# ocupe a vaga do backup diario daquele dia.
#
# Uso: retencao.sh [principal|r2]   padrao `principal`
#
# No repositorio do R2 (ADR-0021) quem protege e a trava do bucket, que recusa
# apagar objeto com menos de 30 dias em data/, snapshots/, keys/ e config. Ali
# a politica ganha `--keep-within RETENCAO_R2_DENTRO` (padrao 31d, um dia a
# mais que a trava): o `forget` so esquece snapshot mais velho que a trava, e o
# `prune` so solta pacote que nenhum snapshot recente usa. O indice (index/)
# fica fora da trava porque o `prune` o reescreve inteiro a cada rodada.

TAREFA=retencao
. /opt/backup/comum.sh

DESTINO="${1:-principal}"
TAREFA="retencao$(sufixo_destino "$DESTINO")"
usar_destino "$DESTINO"
DENTRO=""
[ "$DESTINO" = r2 ] && DENTRO="${RETENCAO_R2_DENTRO:-31d}"

INICIO="$(date +%s)"
trap 'codigo=$?; [ "$codigo" -eq 0 ] || { registrar_resultado 0 "$INICIO"; log "FALHOU (codigo $codigo)"; }' EXIT

log "aplicando retencao: ${RETENCAO_DIARIOS:-7} diarios, ${RETENCAO_SEMANAIS:-4} semanais, ${RETENCAO_MENSAIS:-6} mensais${DENTRO:+, tudo dos ultimos $DENTRO}"
# shellcheck disable=SC2046 # a opcao opcional vira zero ou duas palavras
restic forget --tag diario --group-by host,tags \
  $([ -n "$DENTRO" ] && echo "--keep-within $DENTRO") \
  --keep-daily "${RETENCAO_DIARIOS:-7}" \
  --keep-weekly "${RETENCAO_SEMANAIS:-4}" \
  --keep-monthly "${RETENCAO_MENSAIS:-6}" \
  --prune

registrar_resultado 1 "$INICIO"
log "ok"
