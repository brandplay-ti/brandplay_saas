#!/usr/bin/env sh
# Teste de ponta a ponta do espelho do R2 e da restauracao (ADR-0019,
# docs/runbooks/backup-r2.md), contra um MinIO DESCARTAVEL no papel do R2 — a
# mesma imagem do profile `midia` (`npm run supabase:midia`), mas em container,
# rede e volumes proprios. Nao toca no stack local nem no bucket de dev.
#
#   1. cria o bucket, uma chave SO LEITURA (a do espelho) e uma de escrita (a
#      da restauracao), e prova que a de leitura nao escreve;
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
MINIO="$P-minio"
ESPELHO_VOL="$P-espelho"
ESTADO_VOL="$P-estado"
IMAGEM="brandplay-backup:teste-r2"
MINIO_IMAGEM="minio/minio:RELEASE.2025-09-07T16-13-09Z"
MC_IMAGEM="minio/mc:RELEASE.2025-08-13T08-35-41Z"

BUCKET=brandplay-midia-teste
ENSAIO=brandplay-midia-ensaio
ROOT_USER=raiz-teste
ROOT_SENHA=senha-raiz-de-teste
LEITOR=espelho-leitor
LEITOR_SENHA=senha-do-leitor-de-teste
ESCRITOR=restauracao-escritor
ESCRITOR_SENHA=senha-do-escritor-de-teste

passo() { echo; echo "==> $*"; }
falha() { echo "FALHA: $*" >&2; exit 1; }

limpar() {
  codigo=$?
  docker rm -f "$MINIO" >/dev/null 2>&1 || true
  docker volume rm "$ESPELHO_VOL" "$ESTADO_VOL" >/dev/null 2>&1 || true
  docker network rm "$REDE" >/dev/null 2>&1 || true
  [ "$codigo" -eq 0 ] && echo && echo "OK: espelho do R2 e restauracao conferidos de ponta a ponta."
  exit "$codigo"
}
trap limpar EXIT

# mc com o alias `local` (usuario raiz do MinIO).
mc() {
  docker run --rm --network "$REDE" -e MC_HOST_local="http://$ROOT_USER:$ROOT_SENHA@minio:9000" \
    "$MC_IMAGEM" "$@"
}

# Um container da imagem de backup com o espelho montado e o MinIO no papel
# do R2. O comando vai como script de sh; variaveis extras com -e antes.
#   na_imagem [-e VAR=valor ...] -- '<script>'
na_imagem() {
  extras=""
  while [ "$1" != "--" ]; do extras="$extras $1"; shift; done
  shift
  # shellcheck disable=SC2086 # extras sao pares `-e VAR=valor` sem espaco
  docker run --rm --network "$REDE" \
    -v "$ESPELHO_VOL:/espelho" -v "$ESTADO_VOL:/estado" \
    -e ESPELHO_R2_ENDPOINT=http://minio:9000 \
    -e ESPELHO_R2_BUCKET="$BUCKET" \
    -e ESPELHO_R2_ACCESS_KEY_ID="$LEITOR" \
    -e ESPELHO_R2_SECRET_ACCESS_KEY="$LEITOR_SENHA" \
    -e RCLONE_CONFIG_T_TYPE=s3 -e RCLONE_CONFIG_T_PROVIDER=Minio \
    -e RCLONE_CONFIG_T_ENDPOINT=http://minio:9000 \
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

passo "imagem de backup e MinIO descartavel"
docker build -q -t "$IMAGEM" "$RAIZ/docker/backup" >/dev/null
docker network create "$REDE" >/dev/null
docker volume create "$ESPELHO_VOL" >/dev/null
docker volume create "$ESTADO_VOL" >/dev/null
docker run -d --name "$MINIO" --network "$REDE" --network-alias minio \
  -e MINIO_ROOT_USER="$ROOT_USER" -e MINIO_ROOT_PASSWORD="$ROOT_SENHA" \
  "$MINIO_IMAGEM" server /data >/dev/null
for _ in $(seq 1 30); do
  mc ready local >/dev/null 2>&1 && break
  sleep 1
done
mc ready local >/dev/null || falha "o MinIO nao subiu"

passo "buckets e chaves: leitura so no bucket (espelho), escrita nos dois (restauracao)"
mc mb -q "local/$BUCKET" "local/$ENSAIO" >/dev/null
docker run --rm --network "$REDE" -e MC_HOST_local="http://$ROOT_USER:$ROOT_SENHA@minio:9000" \
  --entrypoint sh "$MC_IMAGEM" -c "
    cat > /tmp/leitura.json <<JSON
{\"Version\":\"2012-10-17\",\"Statement\":[
 {\"Effect\":\"Allow\",\"Action\":[\"s3:ListBucket\",\"s3:GetBucketLocation\"],\"Resource\":[\"arn:aws:s3:::$BUCKET\"]},
 {\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\"],\"Resource\":[\"arn:aws:s3:::$BUCKET/*\"]}]}
JSON
    mc admin user add local $LEITOR $LEITOR_SENHA >/dev/null &&
    mc admin user add local $ESCRITOR $ESCRITOR_SENHA >/dev/null &&
    mc admin policy create local espelho-leitura /tmp/leitura.json >/dev/null &&
    mc admin policy attach local espelho-leitura --user $LEITOR >/dev/null &&
    mc admin policy attach local readwrite --user $ESCRITOR >/dev/null"
if na_imagem -- "echo x > /tmp/x && RCLONE_CONFIG_T_ACCESS_KEY_ID=$LEITOR RCLONE_CONFIG_T_SECRET_ACCESS_KEY=$LEITOR_SENHA \
  rclone copyto /tmp/x t:$BUCKET/intruso" 2>/dev/null; then
  falha "a chave do espelho conseguiu escrever no bucket"
fi
echo "a chave do espelho e so leitura, como esperado"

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
mc rm -q "local/$BUCKET/org-a/proj-1/ed-1/midia-2/relatorio" >/dev/null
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
mc rm -q --recursive --force "local/$BUCKET" >/dev/null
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
