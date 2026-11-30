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

TAREFA=retencao
. /opt/backup/comum.sh

exigir RESTIC_REPOSITORY RESTIC_PASSWORD

INICIO="$(date +%s)"
trap 'codigo=$?; [ "$codigo" -eq 0 ] || { registrar_resultado 0 "$INICIO"; log "FALHOU (codigo $codigo)"; }' EXIT

log "aplicando retencao: ${RETENCAO_DIARIOS:-7} diarios, ${RETENCAO_SEMANAIS:-4} semanais, ${RETENCAO_MENSAIS:-6} mensais"
restic forget --tag diario --group-by host,tags \
  --keep-daily "${RETENCAO_DIARIOS:-7}" \
  --keep-weekly "${RETENCAO_SEMANAIS:-4}" \
  --keep-monthly "${RETENCAO_MENSAIS:-6}" \
  --prune

registrar_resultado 1 "$INICIO"
log "ok"
