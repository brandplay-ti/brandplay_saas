#!/bin/sh
# Funcoes comuns ao espelho do Cloudflare R2 (ADR-0019). Incluido depois de
# comum.sh, por r2-espelhar.sh e r2-restaurar.sh.
#
# Variaveis lidas:
#   ESPELHO_R2_BUCKET              bucket de origem (ex.: brandplay-midia-prd)
#   ESPELHO_R2_ACCOUNT_ID          conta da Cloudflare; monta o endpoint
#   ESPELHO_R2_ENDPOINT            endpoint S3 explicito (so o MinIO local e o
#                                  teste usam; vazio nos ambientes hospedados)
#   ESPELHO_R2_ACCESS_KEY_ID       chave SO LEITURA do bucket
#   ESPELHO_R2_SECRET_ACCESS_KEY
#   ESPELHO_DIR                    raiz do espelho (padrao /espelho)
#
# As chaves viram variaveis RCLONE_CONFIG_* do processo: nada vai para
# arquivo de configuracao nem para a linha de comando (que o `ps` mostra).

ESPELHO_DIR="${ESPELHO_DIR:-/espelho}"
# Copia atual do bucket, objeto por objeto, no mesmo caminho do R2.
ESPELHO_ATUAL="$ESPELHO_DIR/atual"
# Versoes que o espelho substituiu ou apagou, uma pasta por rodada
# (`AAAA-MM-DDTHHMMSSZ`, UTC). E daqui que sai o objeto apagado no R2.
ESPELHO_ANTIGOS="$ESPELHO_DIR/antigos"

# configurar_remoto <NOME> <access key> <secret>
# Define o remoto `<nome em minusculas>:` do rclone para o R2 (ou o MinIO).
configurar_remoto() {
  nome="$1"
  if [ -n "${ESPELHO_R2_ENDPOINT:-}" ]; then
    endpoint="$ESPELHO_R2_ENDPOINT"
    provedor=Other
    regiao=us-east-1
  else
    exigir ESPELHO_R2_ACCOUNT_ID
    endpoint="https://$ESPELHO_R2_ACCOUNT_ID.r2.cloudflarestorage.com"
    provedor=Cloudflare
    regiao=auto
  fi
  eval "export RCLONE_CONFIG_${nome}_TYPE=s3"
  eval "export RCLONE_CONFIG_${nome}_PROVIDER=$provedor"
  eval "export RCLONE_CONFIG_${nome}_ENDPOINT=\"\$endpoint\""
  eval "export RCLONE_CONFIG_${nome}_REGION=$regiao"
  eval "export RCLONE_CONFIG_${nome}_ACCESS_KEY_ID=\"\$2\""
  eval "export RCLONE_CONFIG_${nome}_SECRET_ACCESS_KEY=\"\$3\""
  # A chave do espelho e restrita ao bucket e nao lista nem cria buckets.
  eval "export RCLONE_CONFIG_${nome}_NO_CHECK_BUCKET=true"
  eval "export RCLONE_CONFIG_${nome}_FORCE_PATH_STYLE=true"
}

# Bytes e objetos de um diretorio local, como "objetos bytes".
tamanho_local() {
  if [ -d "$1" ]; then
    rclone size --json "$1" | jq -r '"\(.count) \(.bytes)"'
  else
    echo "0 0"
  fi
}
