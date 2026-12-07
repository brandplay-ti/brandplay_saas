#!/bin/sh
# Agenda as tarefas configuradas por variavel.
#
#   BACKUP_CRON       backup.sh    (stack do ambiente)
#   RETENCAO_CRON     retencao.sh  (VPS de backup)
#   VERIFICACAO_CRON  verificar.sh (VPS de backup)
#   ESPELHO_CRON      r2-espelhar.sh (VPS de backup, ADR-0019)
#   RETENCAO_R2_CRON     retencao.sh r2  (VPS de backup, ADR-0021)
#   VERIFICACAO_R2_CRON  verificar.sh r2 (VPS de backup, ADR-0021)
#
# O backup depende de RESTIC_REPOSITORY ou de BACKUP_R2_REPOSITORY (ele envia
# para os que existirem); retencao e verificacao, do repositorio delas; o
# espelho do R2, de ESPELHO_R2_BUCKET. Sem nenhum nada e agendado e o
# container so fica de pe — e o caso de homologacao, onde o servico existe so
# para o ensaio de restauracao.
# `brandplay_backup_configurado 0` no arquivo de status deixa isso visivel.

TAREFA=agenda
. /opt/backup/comum.sh

mkdir -p "$METRICAS_DIR" "$RESTIC_CACHE_DIR" /etc/crontabs

# O crond nao repassa o ambiente do container as tarefas. O arquivo fica fora
# do volume de estado, so neste container, legivel so pelo root.
( umask 077; export -p > /run/backup.env )

: > /etc/crontabs/root
agendadas=0
# agendar <variavel do horario> <comando em /opt/backup>
agendar() {
  eval "quando=\${$1:-}"
  [ -n "$quando" ] || return 0
  echo "$quando . /run/backup.env; /opt/backup/$2 > /proc/1/fd/1 2>&1" >> /etc/crontabs/root
  log "agendado: $2 em '$quando' (${TZ:-UTC})"
  agendadas=$((agendadas + 1))
}
if [ -n "$(destinos_configurados)" ]; then
  agendar BACKUP_CRON backup.sh
else
  log "backup externo desativado: BACKUP_REPOSITORY e BACKUP_R2_REPOSITORY vazios"
fi
if [ -n "${RESTIC_REPOSITORY:-}" ]; then
  agendar RETENCAO_CRON retencao.sh
  agendar VERIFICACAO_CRON verificar.sh
fi
if [ -n "${BACKUP_R2_REPOSITORY:-}" ]; then
  agendar RETENCAO_R2_CRON "retencao.sh r2"
  agendar VERIFICACAO_R2_CRON "verificar.sh r2"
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
