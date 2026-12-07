# Runbook — VPS de backup

Segunda VPS, só para guardar backups (ADR-0009). Ela roda
`docker/backup-servidor/docker-compose.yml`:

- **`rest-server`:** recebe os snapshots em modo append-only;
- **`manutencao`:** aplica a retenção e confere os backups todo dia, e
  espelha o bucket do R2 de produção (ADR-0019, `docs/runbooks/backup-r2.md`).
  Também cuida da segunda cópia do backup no R2 (ADR-0021): retenção e
  verificação do repositório `brandplay-backup-prd`.

## Requisitos

- Provedor ou região **diferente** da VPS de produção. Um incidente no
  datacenter não pode levar as duas.
- Disco: tamanho do banco + Storage de produção, vezes ~2 para a retenção,
  **mais** o tamanho do bucket do R2 de produção e ~30% para os 90 dias de
  versões do espelho (`docs/runbooks/backup-r2.md`). É o espelho que mais
  cresce. Acompanhe o crescimento nas primeiras semanas.
- Só acesso por chave SSH, sem senha. Nenhum outro serviço exposto.

A VPS de backup guarda a chave de cifra, porque a retenção e a verificação
precisam ler os snapshots. Trate-a com o mesmo cuidado da produção.

## Provisionar

1. **Instale o Dockploy**, no mesmo padrão da produção (ADR-0006).
2. **Crie um serviço Compose** apontando para este repositório:
   - branch `main`;
   - arquivo `docker/backup-servidor/docker-compose.yml`;
   - watch path `docker/backup/**`, `docker/backup-servidor/**`.
3. **Variáveis:** cole o conteúdo de `docker/backup-servidor/.env.example`
   com os valores reais. `BACKUP_RESTIC_PASSWORD` é a **mesma** chave de
   cifra da produção. Se o repositório ainda não existe, gere a chave agora
   (`docs/runbooks/backup.md`, passo 1) e use-a nos dois lados.
   Preencha também `VERIFICACAO_PING_URL`: é o alerta de que o backup da
   produção parou de chegar.
4. **Domínio** (ex.: `backup.brandplay.com.br`) → serviço `rest-server`,
   porta `8000`, com HTTPS do Traefik.
   - **Nunca** exponha o `manutencao`.
   - Se a VPS for dedicada, restrinja a porta 443 no firewall ao IP da VPS de
     produção.
5. **Crie o usuário do rest-server.** Com `--private-repos`, o usuário
   `brandplay` só enxerga `/brandplay/...`. A senha que você digitar é a
   `BACKUP_REST_SENHA` da produção:

   ```bash
   docker exec -it brandplay-backup-rest-server-1 create_user brandplay
   ```

6. **Confira o rest-server.** Sem credencial ele responde 401; com
   credencial, responde normalmente:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://backup.brandplay.com.br/
   ```

7. **Ative o lado da produção** (`docs/runbooks/backup.md`, "Ativar em
   produção") e rode o primeiro backup.
8. **Confira a manutenção** depois que existir o primeiro snapshot:

   ```bash
   docker exec brandplay-backup-manutencao-1 verificar.sh
   ```

9. **Ligue o espelho do R2** (`docs/runbooks/backup-r2.md`, "Ativar").
10. **Ligue a segunda cópia no R2** (`docs/runbooks/backup.md`, "Ativar a
    segunda cópia no R2"): `BACKUP_R2_*` com a chave de manutenção e
    `VERIFICACAO_R2_PING_URL`.

## Rotina e diagnóstico

| Tarefa      | Quando        | O que faz                                                                 |
| ----------- | ------------- | ------------------------------------------------------------------------- |
| retenção    | 05:00         | `restic forget --prune` dos `diario`: 7 diários, 4 semanais, 6 mensais     |
| verificação | 06:00, diária | `restic check` com amostra de 5%, idade do último backup ≤ 26 h, leitura completa do dump |
| espelho R2  | 03:00, diário | `rclone sync` do bucket de produção com trava de exclusão em massa, conferência e 90 dias de versões (`docs/runbooks/backup-r2.md`) |
| retenção R2 | 05:30         | a mesma política no repositório do R2, mais tudo dos últimos 31 dias (trava de 30 dias do bucket, ADR-0021) |
| verificação R2 | 06:30, diária | o mesmo da verificação, no repositório do R2 (`verificar.sh r2`) |

A verificação falha quando o backup da produção deixa de chegar. É o alerta
que funciona mesmo com a VPS de produção fora do ar, **desde que**
`VERIFICACAO_PING_URL` esteja configurado: nada coleta o status desta VPS
(`docs/infrastructure/monitoring.md`, seção Backup). Para ler o status à mão:

```bash
docker exec brandplay-backup-manutencao-1 cat /estado/metricas/metricas.prom
```

Para conferir a integridade de todos os dados (lento, lê o repositório
inteiro):

```bash
docker exec brandplay-backup-manutencao-1 restic check --read-data
```

Para apagar snapshots `pre-restauracao` antigos, depois que o incidente
estiver encerrado:

```bash
docker exec brandplay-backup-manutencao-1 restic forget --tag pre-restauracao --prune <ID>
```

## Se a VPS de backup for perdida

A produção continua intacta e, com a segunda cópia ligada, o histórico está
no R2 (ADR-0021; restaurar de lá: `docs/runbooks/restore.md`, cenário 2b):

1. provisione outra VPS de backup;
2. aponte `BACKUP_REPOSITORY` para ela;
3. o próximo backup cria o repositório principal do zero; o do R2 segue como
   estava.

Sem a segunda cópia ligada, os backups antigos se perdem.
