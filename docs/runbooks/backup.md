# Runbook — Backup

Decisão e desenho: ADR-0009. Restauração: `docs/runbooks/restore.md`. VPS de
backup: `docs/runbooks/vps-de-backup.md`.

Os comandos abaixo rodam na VPS, por SSH, e usam o nome de container
`brandplay-producao-backup-1`. Se o Dockploy nomear diferente, ache o nome com
`docker ps --format '{{.Names}}' | grep backup`.

## Como funciona

O serviço `backup` do stack de produção roda todo dia à **01:00 de Brasília**
(`BACKUP_CRON`, `BACKUP_TZ`) e envia um snapshot restic, cifrado, ao
rest-server da VPS de backup. A VPS de backup só aceita escrita em modo
append-only.

O serviço fica atrás do profile `backup` do compose. Sem
`COMPOSE_PROFILES=backup` ele não existe: é o caso do ambiente local e do CI
(fora do teste de backup).

Cada snapshot leva:

| Caminho no snapshot            | Conteúdo                                                      |
| ------------------------------ | ------------------------------------------------------------- |
| `/backup/banco/postgres.dump`  | banco `postgres` inteiro (`pg_dump -Fc`)                       |
| `/backup/banco/papeis.sql`     | papéis do cluster, sem senha (registro, não é aplicado)        |
| `/backup/banco/contagens.txt`  | linhas por tabela de `public`/`auth`/`storage`, no instante do dump |
| `/backup/banco/migrations.txt` | migrations aplicadas                                           |
| `/backup/banco/versoes.txt`    | versão do auth, do storage e major do Postgres                 |
| `/dados/storage`               | arquivos do Storage                                            |
| `/dados/db-config`             | chave raiz do pgsodium (decifra o Vault)                       |

Ficam **fora**, de propósito:

- **Redis e `deno-cache`:** são caches.
- **Arquivos no Cloudflare R2** (ADR-0015, ADR-0017): o backup leva as
  linhas que apontam para os objetos, não os objetos. Os objetos têm backup
  próprio, um espelho na VPS de backup (ADR-0019,
  `docs/runbooks/backup-r2.md`).
- **Segredos do Dockploy:** guarde-os num cofre de senhas.
- **`BACKUP_RESTIC_PASSWORD`:** sem ela, nenhum backup pode ser lido. Guarde no
  cofre também.

Retenção, aplicada na VPS de backup às 05:00:

- 7 diários, 4 semanais e 6 mensais;
- os snapshots `pre-restauracao` saem só à mão.

## Ativar em produção

Pré-requisito: a VPS de backup provisionada (`docs/runbooks/vps-de-backup.md`),
com o usuário `brandplay` criado no rest-server.

1. Gere a chave de cifra e guarde-a **primeiro no cofre de senhas**:

   ```bash
   openssl rand -base64 48
   ```

2. No Dockploy da produção, aba de ambiente do serviço `supabase-producao`:

   ```
   COMPOSE_PROFILES=backup
   BACKUP_REPOSITORY=rest:https://<dominio-da-vps-de-backup>/brandplay/producao
   BACKUP_RESTIC_PASSWORD=<chave do passo 1>
   BACKUP_REST_USUARIO=brandplay
   BACKUP_REST_SENHA=<senha do create_user>
   ```

   Sem `COMPOSE_PROFILES=backup`, as outras variáveis não têm efeito: o
   serviço nem é criado. `BACKUP_CRON` e `BACKUP_TZ` têm padrão
   (`0 1 * * *`, `America/Sao_Paulo`). `BACKUP_PING_URL` é opcional, mas hoje
   é o único alerta do lado da produção
   (`docs/infrastructure/monitoring.md`, seção Backup). Configure-o.

3. Redeploy do serviço. O container `backup` deve aparecer na lista do
   Dockploy, saudável, e no log dele:

   ```
   agendado: backup.sh em '0 1 * * *' (America/Sao_Paulo)
   ```

4. Rode o primeiro backup à mão. Ele cria o repositório e deve terminar em
   `ok: snapshot ...`:

   ```bash
   docker exec brandplay-producao-backup-1 backup.sh
   docker exec brandplay-producao-backup-1 restic snapshots
   ```

5. Faça um ensaio de restauração em homologação
   (`docs/runbooks/restore.md`, cenário 3). Backup que nunca foi restaurado
   não é backup.

## Rotina

- **Antes de qualquer migration em produção**, tire um backup na hora, além
  do diário:

  ```bash
  docker exec brandplay-producao-backup-1 backup.sh
  ```

- **Conferir o último backup:**

  ```bash
  docker exec brandplay-producao-backup-1 restic snapshots --latest 3
  docker exec brandplay-producao-backup-1 cat /estado/metricas/metricas.prom
  ```

  No arquivo de status, `brandplay_backup_ultimo_status{tarefa="backup"} 1`
  é sucesso. `..._ultimo_sucesso_timestamp_seconds` é o epoch do último
  sucesso e sobrevive a falhas e restarts.

- **Alerta:** ver `docs/infrastructure/monitoring.md`, seção Backup.

## Quando o backup falha

O log do container mostra `FALHOU` e a causa. Causas mais comuns:

- **`repositorio inacessivel (restic saiu com N)`:** a URL, o usuário/senha do
  rest-server ou a chave de cifra estão errados, ou a VPS de backup está fora
  do ar. O script nunca cria um repositório novo por cima de um erro desses.
- **`outro backup em andamento`:** um backup manual coincidiu com o agendado.
  Espere terminar.
- **`unable to create lock` / `repository is already locked`:** a retenção da
  VPS de backup está rodando, ou um processo morreu segurando o lock. Se nada
  estiver rodando, libere o lock na VPS de backup:

  ```bash
  docker exec brandplay-backup-manutencao-1 restic unlock
  ```

## Dump avulso na própria VPS (homologação, ou sem VPS de backup)

Homologação não tem backup externo. Antes de migrar lá, ou se a VPS de backup
estiver fora do ar na hora de migrar produção, tire um dump local. Ele não
substitui o backup externo, porque fica na mesma VPS.

```bash
AMBIENTE=homologacao   # ou: producao
set -a; . "/etc/brandplay/$AMBIENTE.env"; set +a
sudo install -d -m 700 /var/backups/brandplay
arquivo="$AMBIENTE-$(date +%Y%m%d-%H%M%S).dump"
docker run --rm --network "$SUPABASE_NETWORK" -v /var/backups/brandplay:/backup postgres:17-alpine \
  pg_dump "$DATABASE_URL" -Fc -f "/backup/$arquivo"
ls -lh "/var/backups/brandplay/$arquivo"
```

Um arquivo de poucos KB num banco com dados é sinal de falha. Para restaurar
um dump desses, use `pg_restore --data-only` no mesmo esquema do
`restaurar.sh`. O caminho normal é o `restaurar.sh`.

## Homologação e local

- **Homologação:** `COMPOSE_PROFILES=backup` e `BACKUP_REPOSITORY` vazio. O
  serviço sobe e não agenda nada (`brandplay_backup_configurado 0` no
  arquivo de status); ele existe para o ensaio de restauração
  (`docs/runbooks/restore.md`, cenário 3).
- **Local:** sem profile, o serviço não sobe. O teste de ponta a ponta liga o
  profile sozinho, sobe o serviço, faz backup, estraga, restaura e confere.
  Ele é **destrutivo** para o stack: rode num stack de validação, não no banco
  em que você trabalha. O stack precisa estar migrado e com seed.

  ```bash
  BACKUP_TESTE_DESTRUTIVO=sim npm run supabase:test:backup
  ```

  `BACKUP_TESTE_ENV_FILE=<caminho do .env>` aponta para outro stack. O CI
  roda o mesmo teste no fim do job `migrations`.
