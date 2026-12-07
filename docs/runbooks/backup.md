# Runbook — Backup

Decisão e desenho: ADR-0009 e, para a segunda cópia no R2, ADR-0021. Restauração: `docs/runbooks/restore.md`. VPS de
backup: `docs/runbooks/vps-de-backup.md`.

Os comandos abaixo rodam na VPS, por SSH, e usam o nome de container
`brandplay-producao-backup-1`. Se o Dockploy nomear diferente, ache o nome com
`docker ps --format '{{.Names}}' | grep backup`.

## Como funciona

O serviço `backup` do stack de produção roda todo dia à **01:00 de Brasília**
(`BACKUP_CRON`, `BACKUP_TZ`) e envia um snapshot restic, cifrado, ao
rest-server da VPS de backup. A VPS de backup só aceita escrita em modo
append-only.

Com as `BACKUP_R2_*` preenchidas, o mesmo snapshot vai **também** para um
repositório restic no bucket `brandplay-backup-prd` do Cloudflare R2
(ADR-0021). O dump é tirado uma vez; a falha de um destino não impede o
outro, e cada um tem tarefa (`backup`, `backup-r2`) e ping próprios. Ver
"Ativar a segunda cópia no R2".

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

Retenção, aplicada na VPS de backup às 05:00 (e às 05:30 no R2):

- 7 diários, 4 semanais e 6 mensais;
- no R2, também tudo dos últimos 31 dias (`RETENCAO_R2_DENTRO`), por causa
  da trava de 30 dias do bucket;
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

## Ativar a segunda cópia no R2

Pré-requisito: o backup principal ativo (acima). Ligar a segunda cópia é
manual e só em produção (ADR-0021).

1. **Na Cloudflare** (quem administra a conta):
   - crie o bucket `brandplay-backup-prd`, privado, sem CORS e sem domínio
     público;
   - lifecycle: só "abortar multipart incompleto" em 7 dias. **Nenhuma**
     regra de expiração por idade: a retenção é do restic;
   - *bucket lock* de 30 dias, uma regra por prefixo: `producao/data/`,
     `producao/snapshots/`, `producao/keys/` e `producao/config`. **Nunca**
     em `producao/index/` nem em `producao/locks/`: o restic apaga e
     reescreve esses arquivos em toda retenção e toda operação;
   - duas chaves R2 **Object Read & Write**, restritas a esse bucket:
     `brandplay-backup-prd-escrita` e `brandplay-backup-prd-manutencao`.
2. **Gere a senha de cifra do repositório do R2** e guarde-a **primeiro no
   cofre**. É outra, não a `BACKUP_RESTIC_PASSWORD`:

   ```bash
   openssl rand -base64 48
   ```

3. **No Dockploy da produção**, serviço `supabase-producao`:

   ```
   BACKUP_R2_REPOSITORY=s3:https://<account-id>.r2.cloudflarestorage.com/brandplay-backup-prd/producao
   BACKUP_R2_ACCESS_KEY_ID=<chave brandplay-backup-prd-escrita>
   BACKUP_R2_SECRET_ACCESS_KEY=<segredo dela>
   BACKUP_R2_RESTIC_PASSWORD=<senha do passo 2>
   BACKUP_R2_PING_URL=<URL do ping da segunda copia>
   ```

4. **No Dockploy da VPS de backup**, serviço da manutenção, o mesmo
   `BACKUP_R2_REPOSITORY` e a mesma `BACKUP_R2_RESTIC_PASSWORD`, com a chave
   `brandplay-backup-prd-manutencao` em `BACKUP_R2_ACCESS_KEY_ID` e
   `BACKUP_R2_SECRET_ACCESS_KEY`, e `VERIFICACAO_R2_PING_URL`
   (`docs/runbooks/vps-de-backup.md`).
5. **Redeploy dos dois.** No log da manutenção devem aparecer
   `agendado: retencao.sh r2` e `agendado: verificar.sh r2`.
6. **Primeiro envio à mão.** Ele cria o repositório no R2 e deve terminar com
   `[backup-r2] ok: snapshot ...`:

   ```bash
   docker exec brandplay-producao-backup-1 backup.sh
   docker exec brandplay-backup-manutencao-1 verificar.sh r2
   ```

7. **Confira a trava**: no painel da Cloudflare, tentar apagar um objeto de
   `producao/data/` deve ser recusado.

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
  é sucesso (`tarefa="backup-r2"` para a segunda cópia). `..._ultimo_sucesso_timestamp_seconds` é o epoch do último
  sucesso e sobrevive a falhas e restarts.

- **Alerta:** ver `docs/infrastructure/monitoring.md`, seção Backup.

## Quando o backup falha

O log do container mostra `FALHOU` e a causa. Causas mais comuns:

- **`repositorio inacessivel (restic saiu com N)`:** a URL, o usuário/senha do
  rest-server ou a chave de cifra estão errados, ou a VPS de backup está fora
  do ar. O script nunca cria um repositório novo por cima de um erro desses.
  A linha do log diz o destino: `[backup]` é o rest-server, `[backup-r2]` o
  R2 (confira as `BACKUP_R2_*` e a chave na Cloudflare).
- **`terminou com falha em: <destino>`:** um destino falhou e o outro foi
  gravado. O status mostra qual (`tarefa="backup"` ou `"backup-r2"`).
- **`outro backup em andamento`:** um backup manual coincidiu com o agendado.
  Espere terminar.
- **`unable to create lock` / `repository is already locked`:** a retenção da
  VPS de backup está rodando, ou um processo morreu segurando o lock. Se nada
  estiver rodando, libere o lock na VPS de backup:

  ```bash
  docker exec brandplay-backup-manutencao-1 restic unlock
  ```

  No R2, o mesmo vale para a retenção às 05:30. O lock do R2 se libera com
  `docker exec brandplay-backup-manutencao-1 sh -c '. /opt/backup/comum.sh;
  usar_destino r2; restic unlock'`.

### Retenção do R2 falhando com acesso negado

A trava do bucket recusa apagar objeto com menos de 30 dias. Dois casos:

- **Pacote solto de um envio interrompido** (produção reiniciada no meio do
  backup, rede caída). O `prune` tenta apagar pacotes de `data/` que nenhum
  snapshot usa, e a trava recusa. Não há nada a fazer: a retenção volta a
  passar quando eles fizerem 30 dias. Confirme que os snapshots continuam
  chegando (`verificar.sh r2` passando).
- **`RETENCAO_R2_DENTRO` menor que a trava**, ou trava aumentada na
  Cloudflare sem acompanhar a variável. O `forget` tenta apagar snapshot
  travado. Ajuste para um dia a mais que a trava.

### Índice do R2 apagado

O `index/` fica fora da trava (ADR-0021). Se ele sumir (chave vazada,
engano), o backup não se perde: refaça a partir de `data/` na VPS de backup.

```bash
docker exec brandplay-backup-manutencao-1 sh -c '. /opt/backup/comum.sh; usar_destino r2; restic repair index'
docker exec brandplay-backup-manutencao-1 verificar.sh r2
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

- **Homologação:** `COMPOSE_PROFILES=backup`, `BACKUP_REPOSITORY` e
  `BACKUP_R2_REPOSITORY` vazios. O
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
  roda o mesmo teste no fim do job `migrations`. Ele sobe também um Garage
  descartável no papel do R2 e confere a segunda cópia: os dois destinos, a
  falha de um sem afetar o outro, a retenção sem apagar nada recente nos
  prefixos travados e a restauração a partir do R2.
