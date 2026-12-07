# Runbook — Backup do Cloudflare R2

Espelho diário do bucket de produção na VPS de backup (ADR-0019). Complementa
o backup do banco (`docs/runbooks/backup.md`, ADR-0009), que leva as linhas e
não os arquivos.

## Como funciona

O serviço `manutencao` da VPS de backup (`docker/backup-servidor/`) roda
`r2-espelhar.sh` às 03:00 de Brasília, com uma chave **só leitura** do bucket
`brandplay-midia-prd`:

| Pasta no volume `espelho-r2` | O que tem                                                         |
| ---------------------------- | ----------------------------------------------------------------- |
| `/espelho/atual/`            | cópia do bucket, objeto por objeto, no mesmo caminho do R2        |
| `/espelho/antigos/<rodada>/` | o que a rodada tirou de `atual/` (apagado ou substituído no R2)   |

`<rodada>` é a data da rodada em UTC (`2026-12-02T060000Z`). Rodadas com mais
de 90 dias (`ESPELHO_RETENCAO_DIAS`) saem no fim de cada rodada.

Cada rodada, nesta ordem:

1. **Trava:** conta quantos objetos sairiam de `atual/`. Acima de
   `ESPELHO_MAX_APAGAR` (1.000), falha sem mexer em nada.
2. **Sync:** baixa o que é novo ou mudou e move para `antigos/` o que sumiu
   ou mudou. Leva os metadados (`content-type` etc.) em atributos estendidos
   do arquivo.
3. **Conferência:** todo objeto que existia no R2 no início da rodada tem de
   estar em `atual/` com o mesmo tamanho (e o mesmo md5, quando o R2 informa).
4. **Retenção** de `antigos/`.
5. Status em `/estado/metricas/metricas.prom` e ping em `ESPELHO_PING_URL`.

## Ativar

Feito uma vez, por quem administra a conta da Cloudflare e o Dockploy da VPS
de backup. A VPS de backup já precisa estar provisionada
(`docs/runbooks/vps-de-backup.md`).

1. **Disco.** Some ao que a VPS de backup já usa o tamanho atual do bucket de
   produção (R2 → bucket → Metrics) mais ~30% para os 90 dias de `antigos/`.
   Amplie antes de ligar.
2. **Chave só leitura.** No R2 → **API Tokens: Manage** → **Create Account
   API token** (os mesmos cuidados do passo 4 de
   `docs/runbooks/armazenamento-r2.md`):
   - Token name: `brandplay-backup-leitura`;
   - Permissions: **Object Read only**;
   - Specify bucket(s): **Apply to specific buckets only** →
     `brandplay-midia-prd`;
   - Client IP Address Filtering: o IP da VPS de backup, se for fixo.

   Copie o _Access Key ID_ e o _Secret Access Key_ (não o _Token value_)
   direto para o passo seguinte.
3. **Variáveis**, no serviço Compose da VPS de backup no Dockploy (modelo em
   `docker/backup-servidor/.env.example`):

   | Variável                       | Valor                               |
   | ------------------------------ | ----------------------------------- |
   | `ESPELHO_R2_BUCKET`            | `brandplay-midia-prd`               |
   | `ESPELHO_R2_ACCOUNT_ID`        | Account ID da conta                 |
   | `ESPELHO_R2_ACCESS_KEY_ID`     | Access Key ID da chave só leitura   |
   | `ESPELHO_R2_SECRET_ACCESS_KEY` | Secret Access Key da chave só leitura |
   | `ESPELHO_PING_URL`             | URL de push (Healthchecks.io, Uptime Kuma), esperando 1 ping a cada 24 h com 2 h de tolerância |

   `ESPELHO_CRON`, `ESPELHO_RETENCAO_DIAS` e `ESPELHO_MAX_APAGAR` têm padrão
   (03:00, 90 dias, 1.000). Guarde a chave também no cofre de senhas.
4. **Publique** o Compose. O log do `manutencao` mostra
   `agendado: r2-espelhar.sh em '0 3 * * *' (...)`.
5. **Primeira rodada à mão** (baixa o bucket inteiro; o download do R2 não
   tem custo, mas pode levar horas):

   ```bash
   docker exec brandplay-backup-manutencao-1 r2-espelhar.sh
   ```

6. **Confira a restrição da chave**: escrever com ela tem de dar erro.

   ```bash
   docker exec brandplay-backup-manutencao-1 sh -c '. /opt/backup/comum.sh; . /opt/backup/r2-comum.sh;
     configurar_remoto T "$ESPELHO_R2_ACCESS_KEY_ID" "$ESPELHO_R2_SECRET_ACCESS_KEY";
     echo x > /tmp/x; rclone copyto /tmp/x "t:$ESPELHO_R2_BUCKET/teste-escrita" --retries 1'
   ```

   Se o envio **passar**, a chave não é só leitura: apague o objeto
   `teste-escrita` e a chave pelo painel, e crie outra.

## Rotina e diagnóstico

Status à mão (as linhas `espelho-r2` e `brandplay_espelho_r2_*`):

```bash
docker exec brandplay-backup-manutencao-1 cat /estado/metricas/metricas.prom
```

| Métrica                                | O que olhar                                   |
| -------------------------------------- | --------------------------------------------- |
| `brandplay_backup_ultimo_status{tarefa="espelho-r2"}` | 1 = última rodada ok             |
| `brandplay_espelho_r2_objetos` / `_bytes` | tem de acompanhar o uso do bucket no painel |
| `brandplay_espelho_r2_antigos_bytes`   | o que os 90 dias de versões ocupam            |
| `brandplay_espelho_r2_copiados_bytes`  | o que a última rodada baixou                  |

Espaço em disco: `df -h` na VPS de backup. O espelho sem espaço falha no sync.

Rodada que falhou: o log do `manutencao` tem a linha `erro:` e as últimas
mensagens do rclone.

### "a rodada tiraria N objetos do espelho"

A trava disparou. **Não libere antes de entender o porquê.**

1. Confira no painel da Cloudflare se o bucket tem o tamanho esperado e se
   `ESPELHO_R2_BUCKET` é o de produção.
2. Se o bucket foi esvaziado ou perdeu material por engano ou ataque, **não
   rode o espelho**: o `atual/` é a cópia boa. Vá para
   [Restaurar](#restaurar).
3. Se a exclusão é legítima (organização excluída, limpeza de órfãos de uma
   edição grande), libere uma rodada:

   ```bash
   docker exec -e ESPELHO_MAX_APAGAR=-1 brandplay-backup-manutencao-1 r2-espelhar.sh
   ```

   O que sair vai para `antigos/` e fica 90 dias.

### "o espelho não confere com o bucket"

Algum objeto do R2 não está igual em `atual/`. Rode de novo: um envio
interrompido costuma se resolver. Se continuar, o log mostra a chave do
objeto; confira-o no painel.

## Restaurar

`r2-restaurar.sh` devolve ao R2 o que **falta**. Nunca sobrescreve nem apaga
objeto no destino. Sem `--confirmo` só simula e lista o que enviaria.

1. **Chave de escrita, só para a restauração.** Crie uma chave **Object Read
   & Write** restrita ao bucket de destino (passo 4 de
   `docs/runbooks/armazenamento-r2.md`), com TTL curto. Ela não vai para o
   Dockploy: entra só na linha de comando.
2. **Simule** e leia a lista:

   ```bash
   docker exec -e RESTAURAR_R2_ACCESS_KEY_ID=<id> -e RESTAURAR_R2_SECRET_ACCESS_KEY=<secret> \
     brandplay-backup-manutencao-1 r2-restaurar.sh [opções]
   ```

   Prefira digitar a chave num `read -s` ou exportá-la na sessão em vez de
   deixá-la no histórico do shell.

3. **Restaure** repetindo com `--confirmo`. No fim, o script confere que todo
   objeto do espelho (dentro do prefixo) está no destino com o mesmo tamanho.
4. **Apague a chave de escrita** no painel.

Opções:

| Opção                         | Quando usar                                                    |
| ----------------------------- | -------------------------------------------------------------- |
| (nenhuma)                     | bucket esvaziado ou perdido: devolve tudo o que está em `atual/` |
| `--prefixo <org>/`            | só uma organização (ou `<org>/<projeto>/`)                     |
| `--apagados-desde AAAA-MM-DD` | também o que foi **apagado** do R2 desde a data, na versão mais recente de `antigos/` |
| `--bucket <nome>`             | outro destino: ensaio em `brandplay-midia-hml` ou bucket recriado com outro nome |

Cuidados:

- `--apagados-desde` devolve também o que foi apagado **de propósito** no
  período (limpeza de órfãos, organização excluída). Restrinja com
  `--prefixo` e use a data do incidente, não uma data larga.
- Objeto substituído no R2 (mesma chave, outro conteúdo) não é desfeito: a
  restauração não sobrescreve. Se for o caso, apague o objeto errado pelo
  painel e restaure de novo; a versão anterior está em `antigos/`.
- Bucket recriado com o mesmo nome precisa de novo o CORS e o lifecycle
  (`docs/runbooks/armazenamento-r2.md`, passos 2 e 3) antes de liberar
  envio pelo portal. Bucket com outro nome também muda o `R2_BUCKET` do
  Compose do Supabase de produção.
- Durante a restauração completa, a rodada das 03:00 da VPS de backup veria
  um bucket pela metade: a trava a recusa (mais de 1.000 objetos a tirar).
  Em bucket pequeno, suspenda o espelho até terminar (`ESPELHO_CRON` vazio,
  ou pare o `manutencao`).

### Banco e arquivos juntos

Na perda da VPS de produção (`docs/runbooks/restore.md`, cenário 2), o R2 não
foi afetado: não há o que restaurar dele. Na restauração do banco para um ponto
anterior, os objetos referenciados por aquele dump estão no R2 (a `midia-r2`
não apaga objeto concluído) ou, se apagados desde então, em `antigos/`:
`--apagados-desde <data do dump>`.

## Teste local

O teste de ponta a ponta usa um [Garage](https://garagehq.deuxfleurs.fr/)
descartável no papel do R2, em container, rede e volumes próprios. Não precisa
do stack do Supabase de pé e não toca no bucket de dev:

```bash
npm run supabase:test:backup-r2
```

Garage, e não o MinIO do profile `midia`: as imagens do MinIO saíram do
Docker Hub e do quay.io (o `docker pull` falha numa máquina sem cache, como a
do CI), e o Garage dá permissão por chave e por bucket, que é o que prova a
chave só leitura.

Ele cria uma chave só leitura de um bucket e uma de escrita no Garage, prova
que a de leitura não escreve nem lê o outro bucket, envia objetos (um multipart, com `content-type`),
espelha, apaga e substitui objetos, esvazia o bucket para disparar a trava,
restaura por prefixo, completo, os apagados e em outro bucket, conferindo o
md5 de cada objeto e o `content-type`, e testa a retenção e a agenda. Roda no
CI depois do teste do backup do banco.

Para experimentar à mão contra o MinIO do `npm run supabase:midia` (bucket
`brandplay-midia-dev`), rode a imagem na rede do stack com a senha raiz do
MinIO do `.env` local. É só para desenvolvimento: a chave raiz escreve.

```bash
docker run --rm --network brandplay-supabase_default -v espelho-r2-dev:/espelho \
  -e ESPELHO_R2_ENDPOINT=http://minio:9000 -e ESPELHO_R2_BUCKET=brandplay-midia-dev \
  -e ESPELHO_R2_ACCESS_KEY_ID=<MINIO_ROOT_USER> -e ESPELHO_R2_SECRET_ACCESS_KEY=<MINIO_ROOT_PASSWORD> \
  --entrypoint r2-espelhar.sh brandplay-supabase-backup
```

A imagem `brandplay-supabase-backup` sai de
`docker compose ... --profile backup build backup`; o nome da rede e da imagem
segue o `COMPOSE_PROJECT_NAME` do seu `.env`.
