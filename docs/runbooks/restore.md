# Runbook — Restore

Restauração a partir do backup externo (ADR-0009, `docs/runbooks/backup.md`)
ou da segunda cópia no R2 (ADR-0021, `--repositorio r2`).
O script é `restaurar.sh`, na mesma imagem do serviço `backup`. O serviço só
existe com `COMPOSE_PROFILES=backup` no ambiente; os nomes de container
seguem `docs/runbooks/backup.md`.

## O que o `restaurar.sh` faz e o que exige

- **Devolve o dado** de `public`, `auth` e `storage` e os arquivos do Storage.
  A estrutura vem das migrations e dos próprios serviços.
- **Exige o destino na mesma versão do backup:**
  - mesmas migrations aplicadas;
  - mesma versão do auth e do storage;
  - mesmo major do Postgres.

  Se algo divergir, ele lista a diferença e **recusa sem tocar em nada**.
- **Sem `--confirmo`, só simula.** Baixa o snapshot, confere a
  compatibilidade e mostra o plano.
- **Com `--confirmo`:**
  1. salva o estado atual (snapshot `pre-restauracao`), só no repositório de
     onde está restaurando;
  2. troca os dados numa **transação única** (se falhar, nada muda);
  3. restaura os arquivos do Storage, removendo os que não existiam no backup;
  4. confere as contagens tabela por tabela contra o backup.
- Sessões e tokens voltam ao estado do backup. Quem entrou depois precisa
  entrar de novo.
- As chaves de IA (`ai_credentials`) voltam cifradas com a
  `AI_KEYS_MASTER_KEY` da origem. No mesmo ambiente, nada muda. Num destino
  com outra mestra, elas não decifram: cadastre de novo em `/admin/ia`
  (`docs/runbooks/ia.md`).

Opções:

| Opção                 | Uso                                                                          |
| --------------------- | ---------------------------------------------------------------------------- |
| `--snapshot ID`       | ponto de recuperação; padrão: último `diario`                                |
| `--origem NOME`       | ambiente que gerou o backup; padrão: o próprio (`BACKUP_ORIGEM`)             |
| `--repositorio r2`    | lê da segunda cópia no R2 (exige as `BACKUP_R2_*`); padrão: `principal`       |
| `--sem-storage`       | só o banco                                                                   |
| `--sem-backup-previo` | não salva o estado atual (stack recém-criado ou ensaio)                      |
| `--confirmo`          | executa de verdade                                                           |

## Cenário 1 — Erro de dado no próprio ambiente

Exemplos: um `DELETE` errado, um bug que corrompeu registros.

1. Identifique o incidente e o ponto de recuperação:

   ```bash
   docker exec brandplay-producao-backup-1 restic snapshots --host brandplay-producao
   ```

2. **Suspenda o acesso ao portal** (página de manutenção ou portal parado
   no Dockploy). Escrita durante a restauração faz as contagens divergirem.
3. Simule e leia o plano:

   ```bash
   docker exec brandplay-producao-backup-1 restaurar.sh --snapshot <ID>
   ```

4. Restaure:

   ```bash
   docker exec brandplay-producao-backup-1 restaurar.sh --snapshot <ID> --confirmo
   ```

5. Faça a verificação final (abaixo) e libere o acesso.

Para desfazer uma restauração, restaure o snapshot `pre-restauracao` que ela
criou:

```bash
restic snapshots --tag pre-restauracao
```

## Cenário 2 — Perda da VPS de produção

1. Provisione a VPS nova com Dockploy (`docs/runbooks/provisionar-ambiente.md`).
   Use os **mesmos segredos** do cofre: `POSTGRES_PASSWORD`, `JWT_SECRET`,
   `ANON_KEY`, `SERVICE_ROLE_KEY`, `AI_KEYS_MASTER_KEY` etc. Com segredos
   novos a restauração funciona, mas todas as sessões caem, o portal precisa
   de rebuild e as chaves de IA precisam ser cadastradas de novo.
2. Suba o stack `supabase-producao` **no mesmo commit** que produção rodava,
   com as mesmas imagens, `COMPOSE_PROFILES=backup` e `BACKUP_REPOSITORY`,
   `BACKUP_RESTIC_PASSWORD`, `BACKUP_REST_USUARIO` e `BACKUP_REST_SENHA`
   preenchidos.
3. Aplique as migrations até a mesma lista do backup
   (`docs/runbooks/primeira-carga.md`). A simulação mostra a lista que o
   backup tinha:

   ```bash
   docker exec brandplay-producao-backup-1 restaurar.sh
   ```

4. Restaure sem backup prévio, porque o banco novo está vazio:

   ```bash
   docker exec brandplay-producao-backup-1 restaurar.sh --sem-backup-previo --confirmo
   ```

5. **Só se o Vault estiver em uso:** restaure a chave do pgsodium e reinicie o
   `db`. Hoje nenhuma migration usa o Vault.

   ```bash
   docker run --rm -v brandplay-producao_db-config:/dados/db-config \
     -e RESTIC_REPOSITORY -e RESTIC_PASSWORD -e RESTIC_REST_USERNAME -e RESTIC_REST_PASSWORD \
     --entrypoint restic brandplay-producao-backup restore latest:/dados/db-config --target /dados/db-config
   ```

6. Aponte o DNS para a VPS nova, republique o portal e faça a verificação
   final.

## Cenário 2b — Perda da VPS de backup (ou do repositório dela)

Os snapshots da segunda cópia no R2 (ADR-0021) servem em qualquer cenário
acima: acrescente `--repositorio r2` aos comandos do `restaurar.sh`. O
container de produção já tem as `BACKUP_R2_*`.

```bash
docker exec brandplay-producao-backup-1 sh -c '. /opt/backup/comum.sh; usar_destino r2; restic snapshots --host brandplay-producao'
docker exec brandplay-producao-backup-1 restaurar.sh --repositorio r2 --snapshot <ID>
docker exec brandplay-producao-backup-1 restaurar.sh --repositorio r2 --snapshot <ID> --confirmo
```

Se o `restic` reclamar de índice ausente ou incompleto (o `index/` fica fora
da trava do bucket), refaça o índice antes, da VPS de backup ou do próprio
container (`docs/runbooks/backup.md`, "Índice do R2 apagado"). Depois,
provisione outra VPS de backup (`docs/runbooks/vps-de-backup.md`): o backup
principal recomeça do zero, e o histórico fica no R2.

Para a chave do Vault (cenário 2, passo 5) a partir do R2, troque as
variáveis do `docker run` por `RESTIC_REPOSITORY="$BACKUP_R2_REPOSITORY"`,
`RESTIC_PASSWORD="$BACKUP_R2_RESTIC_PASSWORD"`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY` e `AWS_DEFAULT_REGION=auto`.

## Cenário 3 — Ensaio em homologação

Faça ao ativar o backup, depois de toda atualização de imagem do Supabase e
pelo menos a cada trimestre. Homologação precisa de `COMPOSE_PROFILES=backup`
(sem `BACKUP_REPOSITORY`) para o container existir. Ele restaura **de
produção**, usando o repositório de produção só nesta sessão:

```bash
docker exec \
  -e RESTIC_REPOSITORY=rest:https://<dominio-da-vps-de-backup>/brandplay/producao \
  -e RESTIC_PASSWORD='<chave>' -e RESTIC_REST_USERNAME=brandplay -e RESTIC_REST_PASSWORD='<senha>' \
  brandplay-hml-backup-1 restaurar.sh --origem brandplay-producao --sem-backup-previo --confirmo
```

Homologação passa a ter **dados reais de clientes**:

- restrinja o acesso a ela enquanto durar o ensaio;
- as chaves de IA de produção não decifram com a mestra de homologação:
  não teste IA durante o ensaio;
- ao final, volte ao estado de teste
  (`supabase/tools/resetar-dados/` ou recriando os volumes).

Se a simulação recusar por migrations diferentes, alinhe homologação com
produção antes.

Para ensaiar a segunda cópia, passe as `BACKUP_R2_*` de produção da mesma
forma e acrescente `--repositorio r2`. Use a chave
`brandplay-backup-prd-manutencao`, nunca uma credencial nova de escrita só
para o ensaio.

## Verificação final

- integridade das migrations:
  `migrate.sh --status` (`docs/runbooks/primeira-carga.md`);
- isolamento entre organizações:

  ```bash
  npm run supabase:checar -- https://db.brandplay.com.br <ANON_KEY> --portal https://brandplay.com.br
  ```

- login de um usuário real e de um patrocinador no portal;
- um arquivo do Storage abrindo (logo, contrato);
- o arquivo de status do `backup` (`cat /estado/metricas/metricas.prom`) e o
  próximo backup das 01:00 terminando em `ok`.
