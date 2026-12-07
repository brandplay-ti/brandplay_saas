#!/bin/sh
# Agenda as tarefas configuradas por variavel.
#
#   BACKUP_CRON       backup.sh    (stack do ambiente)
#   RETENCAO_CRON     retencao.sh  (VPS de backup)
#   VERIFICACAO_CRON  verificar.sh (VPS de backup)
#   ESPELHO_CRON      r2-espelhar.sh (VPS de backup, ADR-0019)
#
# As tres primeiras dependem de RESTIC_REPOSITORY; o espelho do R2, de
# ESPELHO_R2_BUCKET. Sem nenhum dos dois nada e agendado e o container so fica
# de pe — e o caso de homologacao, onde o servico existe so para o ensaio de
# restauracao.
# `brandplay_backup_configurado 0` no arquivo de status deixa isso visivel.

TAREFA=agenda
. /opt/backup/comum.sh

mkdir -p "$METRICAS_DIR" "$RESTIC_CACHE_DIR" /etc/crontabs

# O crond nao repassa o ambiente do container as tarefas. O arquivo fica fora
# do volume de estado, so neste container, legivel so pelo root.
( umask 077; export -p > /run/backup.env )

: > /etc/crontabs/root
agendadas=0
if [ -n "${RESTIC_REPOSITORY:-}" ]; then
  for par in "BACKUP_CRON backup.sh" "RETENCAO_CRON retencao.sh" "VERIFICACAO_CRON verificar.sh"; do
    variavel="${par% *}"
    script="${par#* }"
    eval "quando=\${$variavel:-}"
    [ -n "$quando" ] || continue
    echo "$quando . /run/backup.env; /opt/backup/$script > /proc/1/fd/1 2>&1" >> /etc/crontabs/root
    log "agendado: $script em '$quando' (${TZ:-UTC})"
    agendadas=$((agendadas + 1))
  done
else
  log "backup externo desativado: BACKUP_REPOSITORY vazio"
fi
if [ -n "${ESPELHO_R2_BUCKET:-}" ] && [ -n "${ESPELHO_CRON:-}" ]; then
  echo "$ESPELHO_CRON . /run/backup.env; /opt/backup/r2-espelhar.sh > /proc/1/fd/1 2>&1" >> /etc/crontabs/root
  log "agendado: r2-espelhar.sh em '$ESPELHO_CRON' (${TZ:-UTC}), bucket $ESPELHO_R2_BUCKET"
  agendadas=$((agendadas + 1))
fi

configurado=0
[ "$agendadas" -gt 0 ] && configurado=1
echo "brandplay_backup_configurado $configurado" > "$METRICAS_DIR/agenda.parte"
juntar_metricas

exec crond -f -l 8 -c /etc/crontabs
