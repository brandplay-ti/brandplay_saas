#!/bin/sh
# Funcoes comuns aos scripts de backup. Incluido com `. /opt/backup/comum.sh`
# depois de definir TAREFA.
#
# Variaveis lidas (o compose mapeia os nomes BACKUP_* para estes):
#   RESTIC_REPOSITORY, RESTIC_PASSWORD           repositorio e chave de cifra
#   RESTIC_REST_USERNAME, RESTIC_REST_PASSWORD   usuario do rest-server
#   POSTGRES_HOST, POSTGRES_PORT, POSTGRES_DB, POSTGRES_PASSWORD
#   BACKUP_ORIGEM                                identidade deste ambiente no
#                                                repositorio (host do restic)
#
# Segunda copia no Cloudflare R2 (ADR-0021), um repositorio restic a parte,
# com chave de cifra propria. Vazias, nada muda:
#   BACKUP_R2_REPOSITORY        s3:https://<conta>.r2.cloudflarestorage.com/<bucket>/<prefixo>
#   BACKUP_R2_ACCESS_KEY_ID     chave R2 so deste bucket (escrita na producao,
#   BACKUP_R2_SECRET_ACCESS_KEY  manutencao na VPS de backup)
#   BACKUP_R2_RESTIC_PASSWORD   senha de cifra do repositorio do R2
#   BACKUP_R2_REGIAO            regiao S3 (padrao `auto`, a do R2)

set -eu
# busybox ash suporta; sem isto um `pg_restore | psql` falharia calado.
set -o pipefail

ESTADO_DIR="${ESTADO_DIR:-/estado}"
METRICAS_DIR="$ESTADO_DIR/metricas"
export RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-$ESTADO_DIR/cache}"

# Caminhos DENTRO do snapshot. Fixos: a restauracao e a retencao dependem
# deles, e o restic so faz backup incremental quando host e caminhos se
# repetem.
BANCO_DIR=/backup/banco
STORAGE_DIR=/dados/storage
DB_CONFIG_DIR=/dados/db-config

export PGHOST="${POSTGRES_HOST:-db}"
export PGPORT="${POSTGRES_PORT:-5432}"
export PGDATABASE="${POSTGRES_DB:-postgres}"
export PGUSER="${PGUSER:-supabase_admin}"
[ -n "${POSTGRES_PASSWORD:-}" ] && export PGPASSWORD="$POSTGRES_PASSWORD"

# Schemas cujos DADOS a restauracao devolve. `auth` e `storage` tem a
# estrutura criada pelos proprios servicos (GoTrue, storage-api) e `public`
# pelas migrations; o que volta do backup e o conteudo. As tabelas de controle
# de versao daqueles servicos ficam de fora: elas descrevem o servico que esta
# rodando, nao o dado.
SCHEMAS_RESTAURADOS="public auth storage"
TABELAS_EXCLUIDAS="auth.schema_migrations storage.migrations"

log() {
  echo "$(date '+%Y-%m-%dT%H:%M:%S%z') [${TAREFA:-backup}] $*"
}

falhar() {
  log "erro: $*" >&2
  exit 1
}

exigir() {
  for variavel in "$@"; do
    eval "valor=\${$variavel:-}"
    [ -n "$valor" ] || falhar "defina $variavel"
  done
}

psql_valor() {
  psql -v ON_ERROR_STOP=1 -tAq -c "$1"
}

sql_lista() {
  separador=""
  for item in "$@"; do
    printf "%s'%s'" "$separador" "$item"
    separador=","
  done
}

# shellcheck disable=SC2086 # as listas sao separadas por espaco de proposito
FILTRO_TABELAS="schemaname in ($(sql_lista $SCHEMAS_RESTAURADOS))
  and schemaname || '.' || tablename not in ($(sql_lista $TABELAS_EXCLUIDAS))"

# Lista `schema.tabela` das tabelas restauradas, uma por linha.
SQL_TABELAS="
  select format('%I.%I', schemaname, tablename)
  from pg_tables where $FILTRO_TABELAS order by 1;"

# Contagem exata de cada tabela restaurada (`schema.tabela linhas`). Roda na
# transacao corrente, entao no backup enxerga o mesmo snapshot do pg_dump.
SQL_CONTAGENS="
  select format('%I.%I', schemaname, tablename) || ' ' ||
    (xpath('/row/n/text()', query_to_xml(
      format('select count(*) as n from %I.%I', schemaname, tablename),
      false, true, '')))[1]::text
  from pg_tables where $FILTRO_TABELAS order by 1;"

# ─── Status (formato texto do Prometheus) ─────────────────────────────
#
# Cada tarefa escreve o proprio arquivo; `$METRICAS_DIR/metricas.prom` e a
# juncao, ordenada para que as linhas de uma metrica fiquem contiguas como o
# formato exige. Hoje ele e lido a mao (`cat`), pelo healthcheck e pelo teste
# de ponta a ponta; nenhum Prometheus o coleta — o central so alcanca a API
# publica (docs/infrastructure/monitoring.md, secao Backup). O formato fica
# para que ligar uma coleta depois nao exija reescrever as tarefas.

juntar_metricas() {
  mkdir -p "$METRICAS_DIR"
  cat "$METRICAS_DIR"/*.parte 2>/dev/null | sort > "$METRICAS_DIR/.metricas.tmp" || true
  mv "$METRICAS_DIR/.metricas.tmp" "$METRICAS_DIR/metricas.prom"
}

# registrar_resultado <1|0> <inicio-epoch> [arquivo com linhas extras]
registrar_resultado() {
  status="$1"
  inicio="$2"
  extras="${3:-}"
  agora="$(date +%s)"
  parte="$METRICAS_DIR/$TAREFA.parte"
  rotulo="{tarefa=\"$TAREFA\"}"
  mkdir -p "$METRICAS_DIR"

  # O ultimo sucesso sobrevive a uma falha: e dele que o alerta depende.
  ultimo_sucesso="$(sed -n "s/^brandplay_backup_ultimo_sucesso_timestamp_seconds$rotulo //p" "$parte" 2>/dev/null || true)"
  [ "$status" = 1 ] && ultimo_sucesso="$agora"

  {
    echo "brandplay_backup_ultima_execucao_timestamp_seconds$rotulo $agora"
    echo "brandplay_backup_ultimo_sucesso_timestamp_seconds$rotulo ${ultimo_sucesso:-0}"
    echo "brandplay_backup_ultimo_status$rotulo $status"
    echo "brandplay_backup_duracao_seconds$rotulo $((agora - inicio))"
    if [ -n "$extras" ] && [ -s "$extras" ]; then cat "$extras"; fi
  } > "$parte.tmp"
  mv "$parte.tmp" "$parte"
  juntar_metricas
}

# Ping de "estou vivo" (Healthchecks.io, Uptime Kuma push etc.). So no
# sucesso: quem monitora alerta pela AUSENCIA do ping, o que cobre tambem o
# container parado e a VPS fora do ar.
pingar() {
  url="${1:-}"
  [ -n "$url" ] || return 0
  wget -q -T 15 -O /dev/null "$url" || log "aviso: ping falhou ($url)"
}

# ─── Destinos ─────────────────────────────────────────────────────────
#
# `principal` e o rest-server da VPS de backup (ADR-0009); `r2` e a segunda
# copia (ADR-0021). Cada destino tem a propria tarefa no status, para que a
# falha de um apareca sem esconder o outro.

# Destinos configurados neste container, separados por espaco.
destinos_configurados() {
  lista=""
  [ -n "${RESTIC_REPOSITORY:-}" ] && lista="principal"
  [ -n "${BACKUP_R2_REPOSITORY:-}" ] && lista="${lista:+$lista }r2"
  echo "$lista"
}

# Sufixo da tarefa no status: `backup` e `backup-r2`, `retencao` e
# `retencao-r2`. O principal fica sem sufixo, como antes da segunda copia.
sufixo_destino() {
  [ "$1" = r2 ] && echo "-r2" || true
}

# usar_destino <principal|r2>
# Aponta o restic para o destino. Chamar dentro de um subshell: as variaveis
# do restic sao trocadas no processo.
usar_destino() {
  case "$1" in
    principal)
      exigir RESTIC_REPOSITORY RESTIC_PASSWORD
      ;;
    r2)
      exigir BACKUP_R2_REPOSITORY BACKUP_R2_RESTIC_PASSWORD BACKUP_R2_ACCESS_KEY_ID BACKUP_R2_SECRET_ACCESS_KEY
      export RESTIC_REPOSITORY="$BACKUP_R2_REPOSITORY"
      export RESTIC_PASSWORD="$BACKUP_R2_RESTIC_PASSWORD"
      export AWS_ACCESS_KEY_ID="$BACKUP_R2_ACCESS_KEY_ID"
      export AWS_SECRET_ACCESS_KEY="$BACKUP_R2_SECRET_ACCESS_KEY"
      export AWS_DEFAULT_REGION="${BACKUP_R2_REGIAO:-auto}"
      # O usuario do rest-server nao vale no R2.
      unset RESTIC_REST_USERNAME RESTIC_REST_PASSWORD
      ;;
    *) falhar "destino desconhecido: $1 (use principal ou r2)" ;;
  esac
}

# Cria o repositorio na primeira execucao. Qualquer erro que nao seja
# "repositorio nao existe" (codigo 10 do restic) e falha de verdade — senha
# errada, rede, TLS — e nao pode virar um `init` por cima.
garantir_repositorio() {
  restic cat config >/dev/null 2>&1 && return 0
  codigo=$?
  [ "$codigo" -eq 10 ] || falhar "repositorio inacessivel (restic saiu com $codigo); confira URL, usuario e senha"
  log "repositorio nao existe; criando"
  restic init
}
