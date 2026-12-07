#!/usr/bin/env sh
# Teste de ponta a ponta do espelho do R2 e da restauracao (ADR-0019,
# docs/runbooks/backup-r2.md), contra um Garage DESCARTAVEL no papel do R2, em
# container, rede e volumes proprios. Nao toca no stack local nem no bucket de
# dev.
#
# Garage, e nao o MinIO do profile `midia`: as imagens do MinIO sairam dos
# registros publicos (Docker Hub e quay.io), e o Garage tem o que o teste
# precisa provar, permissao por chave e por bucket (leitura ou escrita).
#
#   1. cria os buckets, uma chave SO LEITURA de um deles (a do espelho) e uma
#      de escrita (a da restauracao), e prova que a de leitura nao escreve nem
#      le o outro bucket;
#   2. envia objetos com metadados, um deles em multipart;
#   3. espelha e confere o conteudo (md5) e o content-type no espelho;
#   4. apaga, substitui e cria objetos; confere que o apagado e a versao
#      substituida vao para antigos/ e que a rodada seguinte nao copia nada;
#   5. esvazia o bucket e prova que a trava de exclusao em massa recusa a
#      rodada sem mexer no espelho;
#   6. restaura: simulacao nao envia nada, a chave so leitura e recusada, o
#      prefixo restringe, a completa devolve tudo com o mesmo md5 e
#      content-type, `--apagados-desde` devolve o apagado sem sobrescrever a
#      versao nova, e outro bucket serve de destino;
#   7. a retencao remove rodadas antigas de antigos/;
#   8. o entrypoint agenda o espelho so com ESPELHO_R2_BUCKET.
#
#   npm run supabase:test:backup-r2

set -eu
# Git Bash no Windows reescreve /caminhos dos argumentos do docker.
export MSYS_NO_PATHCONV=1

RAIZ="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && { pwd -W 2>/dev/null || pwd; })"
P="brandplay-teste-r2-$$"
REDE="$P-rede"
S3="$P-garage"
S3_CONF_VOL="$P-garage-conf"
ESPELHO_VOL="$P-espelho"
ESTADO_VOL="$P-estado"
IMAGEM="brandplay-backup:teste-r2"
GARAGE_IMAGEM="dxflrs/garage:v2.1.0"
ENDPOINT="http://s3:3900"

BUCKET=brandplay-midia-teste
ENSAIO=brandplay-midia-ensaio
# Formato de chave do Garage: GK + 24 hex, segredo de 64 hex. Valores so deste
# teste.
LEITOR="GK$(printf '%024x' 1)"
LEITOR_SENHA="$(printf '%064x' 2)"
ESCRITOR="GK$(printf '%024x' 3)"
ESCRITOR_SENHA="$(printf '%064x' 4)"

passo() { echo; echo "==> $*"; }
falha() { echo "FALHA: $*" >&2; exit 1; }

limpar() {
  codigo=$?
  docker rm -f "$S3" >/dev/null 2>&1 || true
  docker volume rm "$ESPELHO_VOL" "$ESTADO_VOL" "$S3_CONF_VOL" >/dev/null 2>&1 || true
  docker network rm "$REDE" >/dev/null 2>&1 || true
  [ "$codigo" -eq 0 ] && echo && echo "OK: espelho do R2 e restauracao conferidos de ponta a ponta."
  exit "$codigo"
}
trap limpar EXIT

# Administracao do Garage (buckets, chaves, permissoes).
garage() { docker exec "$S3" /garage "$@" 2>/dev/null; }

# Um container da imagem de backup com o espelho montado e o Garage no papel
# do R2. O remoto `t:` usa a chave de escrita, para o teste preparar e
# conferir os buckets. O comando vai como script de sh; variaveis extras com
# -e antes.
#   na_imagem [-e VAR=valor ...] -- '<script>'
na_imagem() {
  extras=""
  while [ "$1" != "--" ]; do extras="$extras $1"; shift; done
  shift
  # shellcheck disable=SC2086 # extras sao pares `-e VAR=valor` sem espaco
  docker run --rm --network "$REDE" \
    -v "$ESPELHO_VOL:/espelho" -v "$ESTADO_VOL:/estado" \
    -e ESPELHO_R2_ENDPOINT="$ENDPOINT" \
    -e ESPELHO_R2_BUCKET="$BUCKET" \
    -e ESPELHO_R2_ACCESS_KEY_ID="$LEITOR" \
    -e ESPELHO_R2_SECRET_ACCESS_KEY="$LEITOR_SENHA" \
    -e RCLONE_CONFIG_T_TYPE=s3 -e RCLONE_CONFIG_T_PROVIDER=Other \
    -e RCLONE_CONFIG_T_ENDPOINT="$ENDPOINT" -e RCLONE_CONFIG_T_REGION=us-east-1 \
    -e RCLONE_CONFIG_T_FORCE_PATH_STYLE=true \
    -e RCLONE_CONFIG_T_ACCESS_KEY_ID="$ESCRITOR" \
    -e RCLONE_CONFIG_T_SECRET_ACCESS_KEY="$ESCRITOR_SENHA" \
    $extras --entrypoint sh "$IMAGEM" -c "$1"
}
espelhar() { na_imagem "$@" -- 'r2-espelhar.sh'; }
restaurar() {
  na_imagem -e RESTAURAR_R2_ACCESS_KEY_ID="$ESCRITOR" -e RESTAURAR_R2_SECRET_ACCESS_KEY="$ESCRITOR_SENHA" \
    -- "r2-restaurar.sh $*"
}
# "chave md5" de cada objeto do bucket, ordenado (o md5 e do conteudo baixado:
# objeto multipart nao tem md5 no ETag).
impressao() {
  na_imagem -- "rclone lsf -R --files-only t:$1 | sort | while read -r k; do
    printf '%s %s\n' \"\$k\" \"\$(rclone cat \"t:$1/\$k\" | md5sum | cut -c1-32)\"; done"
}
tipo() { na_imagem -- "rclone lsjson -M --stat 't:$1' | jq -r .MimeType"; }
metrica() {
  na_imagem -- "sed -n 's/^$1 //p' /estado/metricas/metricas.prom"
}
envia() { # envia <chave> <MiB> <content-type> [semente]
  na_imagem -- "head -c $(($2 * 1048576)) /dev/urandom > /tmp/o && echo '${4:-}' >> /tmp/o &&
    rclone copyto /tmp/o 't:$BUCKET/$1' --header-upload 'Content-Type: $3' \
      --s3-upload-cutoff 5M --s3-chunk-size 5M"
}
# apaga <caminho>   objeto, ou tudo sob o prefixo ("" = o bucket inteiro)
apaga() { na_imagem -- "rclone delete 't:$BUCKET/$1'"; }

passo "imagem de backup e Garage descartavel"
docker build -q -t "$IMAGEM" "$RAIZ/docker/backup" >/dev/null
docker network create "$REDE" >/dev/null
docker volume create "$ESPELHO_VOL" >/dev/null
docker volume create "$ESTADO_VOL" >/dev/null
docker volume create "$S3_CONF_VOL" >/dev/null
# A imagem do Garage nao tem shell: a configuracao e escrita pela de backup.
docker run --rm -v "$S3_CONF_VOL:/c" --entrypoint sh "$IMAGEM" -c 'cat > /c/garage.toml <<TOML
metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "sqlite"
replication_factor = 1
rpc_bind_addr = "[::]:3901"
rpc_public_addr = "127.0.0.1:3901"
rpc_secret = "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d " \n")"
[s3_api]
s3_region = "us-east-1"
api_bind_addr = "[::]:3900"
TOML'
docker run -d --name "$S3" --network "$REDE" --network-alias s3 \
  -v "$S3_CONF_VOL:/etc/garage" -e GARAGE_CONFIG_FILE=/etc/garage/garage.toml \
  "$GARAGE_IMAGEM" /garage server >/dev/null
NO=""
for _ in $(seq 1 30); do
  NO="$(garage status | awk '/^[0-9a-f]{16}/ { print $1; exit }')" || true
  [ -n "$NO" ] && break
  sleep 1
done
[ -n "$NO" ] || falha "o Garage nao subiu"
garage layout assign -z teste -c 1G "$NO" >/dev/null
garage layout apply --version 1 >/dev/null || falha "o Garage nao aceitou o layout"

passo "buckets e chaves: leitura so no bucket (espelho), escrita nos dois (restauracao)"
for b in "$BUCKET" "$ENSAIO"; do garage bucket create "$b" >/dev/null; done
garage key import --yes -n espelho-leitor "$LEITOR" "$LEITOR_SENHA" >/dev/null
garage key import --yes -n restauracao-escritor "$ESCRITOR" "$ESCRITOR_SENHA" >/dev/null
garage bucket allow --read "$BUCKET" --key espelho-leitor >/dev/null
for b in "$BUCKET" "$ENSAIO"; do
  garage bucket allow --read --write "$b" --key restauracao-escritor >/dev/null
done
COMO_LEITOR="RCLONE_CONFIG_T_ACCESS_KEY_ID=$LEITOR RCLONE_CONFIG_T_SECRET_ACCESS_KEY=$LEITOR_SENHA"
if na_imagem -- "echo x > /tmp/x && $COMO_LEITOR rclone copyto /tmp/x t:$BUCKET/intruso --retries 1 --low-level-retries 1" 2>/dev/null; then
  falha "a chave do espelho conseguiu escrever no bucket"
fi
if na_imagem -- "$COMO_LEITOR rclone lsf t:$ENSAIO --retries 1 --low-level-retries 1" 2>/dev/null; then
  falha "a chave do espelho conseguiu ler outro bucket"
fi
echo "a chave do espelho e so leitura e so do bucket, como esperado"

passo "objetos de referencia (um multipart, com content-type)"
envia "org-a/proj-1/ed-1/midia-1/original" 12 video/mp4
envia "org-a/proj-1/ed-1/midia-2/relatorio" 1 image/jpeg
envia "org-b/proj-9/ed-3/midia-7/original" 1 application/pdf v1
ANTES="$(impressao "$BUCKET")"
echo "$ANTES"

passo "primeiro espelho"
espelhar
ESPELHO="$(na_imagem -- 'cd /espelho/atual && find . -type f | sed "s|^\./||" | sort | while read -r k; do
  printf "%s %s\n" "$k" "$(md5sum "$k" | cut -c1-32)"; done')"
[ "$ESPELHO" = "$ANTES" ] || falha "o espelho difere do bucket:
$ESPELHO"
[ "$(metrica brandplay_espelho_r2_objetos)" = 3 ] || falha "metrica de objetos errada"
[ "$(metrica 'brandplay_backup_ultimo_status{tarefa="espelho-r2"}')" = 1 ] || falha "status de sucesso ausente"
echo "espelho identico ao bucket"

passo "apaga, substitui e cria no bucket"
apaga org-a/proj-1/ed-1/midia-2/relatorio
envia "org-b/proj-9/ed-3/midia-7/original" 2 application/pdf v2
envia "org-c/proj-2/ed-1/midia-1/original" 1 video/mp4
REFERENCIA="$(impressao "$BUCKET")"
APAGADO_MD5="$(echo "$ANTES" | sed -n 's|^org-a/proj-1/ed-1/midia-2/relatorio ||p')"
espelhar
na_imagem -- 'test ! -e /espelho/atual/org-a/proj-1/ed-1/midia-2/relatorio' \
  || falha "o objeto apagado no bucket continuou em atual/"
[ "$(na_imagem -- 'ls /espelho/antigos/*/org-a/proj-1/ed-1/midia-2/relatorio | wc -l')" = 1 ] \
  || falha "o objeto apagado nao foi para antigos/"
[ "$(na_imagem -- 'ls /espelho/antigos/*/org-b/proj-9/ed-3/midia-7/original | wc -l')" = 1 ] \
  || falha "a versao substituida nao foi para antigos/"
espelhar
[ "$(metrica brandplay_espelho_r2_copiados_bytes)" = 0 ] || falha "a rodada sem mudanca copiou dados"
echo "apagado e versao antiga em antigos/; rodada sem mudanca nao copia nada"

passo "bucket esvaziado: a trava de exclusao em massa recusa a rodada"
apaga ""
if espelhar -e ESPELHO_MAX_APAGAR=2; then
  falha "o espelho aceitou apagar o bucket inteiro"
fi
[ "$(na_imagem -- 'find /espelho/atual -type f | wc -l')" = 3 ] || falha "a rodada recusada mexeu no espelho"
[ "$(metrica 'brandplay_backup_ultimo_status{tarefa="espelho-r2"}')" = 0 ] || falha "a falha nao ficou no status"
echo "rodada recusada; espelho intacto com 3 objetos"

passo "restauracao: simulacao nao envia nada"
restaurar
[ -z "$(impressao "$BUCKET")" ] || falha "a simulacao enviou objetos"

passo "restauracao: a chave so leitura e recusada"
if na_imagem -e RESTAURAR_R2_ACCESS_KEY_ID="$LEITOR" -e RESTAURAR_R2_SECRET_ACCESS_KEY="$LEITOR_SENHA" \
  -- 'r2-restaurar.sh --confirmo' 2>/dev/null; then
  falha "restaurou com a chave so leitura"
fi
if restaurar --prefixo "'../x'" 2>/dev/null; then falha "aceitou prefixo com .."; fi

passo "restauracao por prefixo (uma organizacao)"
restaurar --prefixo org-a/ --confirmo
[ "$(impressao "$BUCKET")" = "$(echo "$REFERENCIA" | grep '^org-a/')" ] || falha "o prefixo nao restringiu a restauracao"

passo "restauracao completa"
restaurar --confirmo
[ "$(impressao "$BUCKET")" = "$REFERENCIA" ] || falha "o bucket restaurado difere do original"
[ "$(tipo "$BUCKET/org-a/proj-1/ed-1/midia-1/original")" = video/mp4 ] || falha "o content-type nao voltou"

passo "apagados desde hoje: devolve o objeto apagado sem sobrescrever a versao nova"
restaurar --apagados-desde "$(date -u +%Y-%m-%d)" --confirmo
DEPOIS="$(impressao "$BUCKET")"
[ "$(echo "$DEPOIS" | sed -n 's|^org-a/proj-1/ed-1/midia-2/relatorio ||p')" = "$APAGADO_MD5" ] \
  || falha "o objeto apagado nao voltou com o conteudo original"
[ "$(echo "$DEPOIS" | grep '^org-b/')" = "$(echo "$REFERENCIA" | grep '^org-b/')" ] \
  || falha "a versao antiga sobrescreveu a nova"
[ "$(tipo "$BUCKET/org-a/proj-1/ed-1/midia-2/relatorio")" = image/jpeg ] || falha "o content-type do apagado nao voltou"

passo "outro bucket como destino (ensaio)"
restaurar --bucket "$ENSAIO" --prefixo org-b/ --confirmo
[ "$(impressao "$ENSAIO")" = "$(echo "$REFERENCIA" | grep '^org-b/')" ] || falha "o ensaio difere do espelho"

passo "retencao de antigos/"
na_imagem -- 'mkdir -p /espelho/antigos/2000-01-01T000000Z/velho && echo x > /espelho/antigos/2000-01-01T000000Z/velho/o'
espelhar
na_imagem -- 'test ! -e /espelho/antigos/2000-01-01T000000Z' || falha "a retencao nao removeu a rodada antiga"
[ "$(na_imagem -- 'ls /espelho/antigos/*/org-a/proj-1/ed-1/midia-2/relatorio | wc -l')" = 1 ] \
  || falha "a retencao removeu rodada recente"

passo "agenda: o entrypoint agenda o espelho so com ESPELHO_R2_BUCKET"
AGENDA="$(docker run --rm -e ESPELHO_R2_BUCKET="$BUCKET" -e ESPELHO_CRON='0 3 * * *' \
  --entrypoint sh "$IMAGEM" -c '/opt/backup/entrypoint.sh & sleep 2; cat /etc/crontabs/root; cat /estado/metricas/metricas.prom')"
echo "$AGENDA" | grep -q 'r2-espelhar.sh' || falha "o espelho nao foi agendado"
echo "$AGENDA" | grep -qx 'brandplay_backup_configurado 1' || falha "status nao diz configurado"
AGENDA="$(docker run --rm -e ESPELHO_CRON='0 3 * * *' \
  --entrypoint sh "$IMAGEM" -c '/opt/backup/entrypoint.sh & sleep 2; cat /etc/crontabs/root')"
if echo "$AGENDA" | grep -q 'r2-espelhar.sh'; then falha "agendou sem bucket"; fi
