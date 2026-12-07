# Backup externo do Supabase (ADR-0009, docs/runbooks/backup.md).
#
# Uma imagem para os dois lados:
#
#   * no stack do ambiente (servico `backup` de docker/supabase/docker-compose.yml,
#     profile `backup`) ela tira o dump, copia o Storage e envia tudo para o
#     repositorio restic da VPS de backup — `BACKUP_CRON`;
#   * na VPS de backup (docker/backup-servidor/) ela aplica a retencao e confere
#     os snapshots — `RETENCAO_CRON` e `VERIFICACAO_CRON` — e espelha o bucket
#     do Cloudflare R2 com o rclone — `ESPELHO_CRON` (ADR-0019).
#
# A base e o cliente do Postgres 17 porque `pg_dump` precisa ser do MESMO major
# do servidor (supabase/postgres 17.x): um cliente mais antigo recusa o dump, e
# um mais novo gera arquivo que o `pg_restore` do servidor nao le.
#
# O agendador e o `crond` do busybox, que ja vem na imagem.
FROM postgres:17.9-alpine3.23

RUN apk add --no-cache 'restic~0.18' 'rclone~1.72' jq

# Os remotos do rclone vem so de variaveis RCLONE_CONFIG_* (r2-comum.sh):
# nenhum arquivo de configuracao, e nenhuma chave gravada em disco.
ENV RCLONE_CONFIG=/dev/null

COPY scripts/ /opt/backup/
RUN chmod 755 /opt/backup/*.sh \
  && ln -s /opt/backup/backup.sh /usr/local/bin/backup.sh \
  && ln -s /opt/backup/restaurar.sh /usr/local/bin/restaurar.sh \
  && ln -s /opt/backup/verificar.sh /usr/local/bin/verificar.sh \
  && ln -s /opt/backup/retencao.sh /usr/local/bin/retencao.sh   && ln -s /opt/backup/r2-espelhar.sh /usr/local/bin/r2-espelhar.sh   && ln -s /opt/backup/r2-restaurar.sh /usr/local/bin/r2-restaurar.sh

# Estado que precisa sobreviver a restart: o arquivo de status (o "ultimo
# sucesso" nao pode zerar a cada deploy) e o cache do restic.
VOLUME /estado

# Saudavel = o entrypoint terminou (escreveu o status) e o agendador esta de
# pe. Falha de UM backup nao derruba o healthcheck: ela fica no status e no
# log (docs/runbooks/backup.md, "Quando o backup falha").
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD test -s /estado/metricas/metricas.prom && pgrep -x crond > /dev/null || exit 1

ENTRYPOINT ["/opt/backup/entrypoint.sh"]
