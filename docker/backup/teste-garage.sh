#!/usr/bin/env sh
# Garage descartavel no papel do Cloudflare R2, para os testes de ponta a ponta
# do backup (testar.sh, ADR-0021) e do espelho (testar-r2.sh, ADR-0019).
# Incluido com `. teste-garage.sh`; nao roda sozinho.
#
# Garage, e nao o MinIO: as imagens do MinIO sairam dos registros publicos
# (Docker Hub e quay.io), e o Garage tem o que os testes precisam provar,
# permissao por chave e por bucket (leitura ou escrita). Ele nao tem a trava
# por prefixo do R2 (bucket lock): o testar.sh prova a trava pelo outro lado,
# conferindo que o restic nao apaga nada nos prefixos travados.

GARAGE_IMAGEM="dxflrs/garage:v2.1.0"

# garage_subir <container> <rede> <volume da config> <imagem de backup> <regiao> [alias]
# Sobe um no unico, com layout aplicado, ouvindo S3 em <container ou alias>:3900.
garage_subir() {
  GARAGE_CONTAINER="$1"
  docker volume create "$3" >/dev/null
  # A imagem do Garage nao tem shell: a configuracao e escrita pela de backup.
  docker run --rm -v "$3:/c" -e REGIAO="$5" --entrypoint sh "$4" -c 'cat > /c/garage.toml <<TOML
metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "sqlite"
replication_factor = 1
rpc_bind_addr = "[::]:3901"
rpc_public_addr = "127.0.0.1:3901"
rpc_secret = "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d " \n")"
[s3_api]
s3_region = "$REGIAO"
api_bind_addr = "[::]:3900"
TOML'
  docker run -d --name "$1" --network "$2" ${6:+--network-alias "$6"} \
    -v "$3:/etc/garage" -e GARAGE_CONFIG_FILE=/etc/garage/garage.toml \
    "$GARAGE_IMAGEM" /garage server >/dev/null
  no=""
  for _ in $(seq 1 30); do
    no="$(garage status | awk '/^[0-9a-f]{16}/ { print $1; exit }')" || true
    [ -n "$no" ] && break
    sleep 1
  done
  [ -n "$no" ] || { echo "FALHA: o Garage nao subiu" >&2; return 1; }
  garage layout assign -z teste -c 1G "$no" >/dev/null
  garage layout apply --version 1 >/dev/null || { echo "FALHA: o Garage nao aceitou o layout" >&2; return 1; }
}

# Administracao do Garage (buckets, chaves, permissoes).
garage() { docker exec "$GARAGE_CONTAINER" /garage "$@" 2>/dev/null; }

# Chaves no formato do Garage: GK + 24 hex, segredo de 64 hex. Valores so de
# teste, derivados de um numero.
garage_chave() { printf 'GK%024x' "$1"; }
garage_segredo() { printf '%064x' "$1"; }
