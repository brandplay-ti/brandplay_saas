# ADR-0009: Backup externo diário com restic em VPS separada

Status: Accepted

Escrita em 2026-10-25 e levada para `dev` em 2026-11-07. Na primeira versão,
o alerta vinha de um Prometheus dentro do stack. Esse Prometheus não entrou
em `dev`; o item 6 diz como fica o alerta sem ele.

Complementada pela [ADR-0021](0021-segunda-copia-do-backup-no-r2.md): o mesmo
snapshot vai também para um bucket do Cloudflare R2, como segunda cópia fora
da VPS de backup.

## Contexto

Homologação e produção rodam numa VPS só (ADR-0006). O dado de produção vive
em volumes nomeados do stack do Supabase: `db-data` (Postgres),
`storage-data` (arquivos enviados) e `db-config` (chave raiz do pgsodium,
que decifra o Vault). A mídia da edição (vídeo e fotos, ADR-0015) fica fora
da VPS, num bucket do Cloudflare R2 por ambiente.

Até aqui o backup era um `pg_dump` manual (`docs/runbooks/backup.md`), gravado
na **mesma** VPS, cobrindo só quatro schemas, sem agenda, retenção, alerta nem
teste de restauração. Perder a VPS, ou ter alguém com acesso a ela, levaria o
banco e o backup juntos.

Requisitos combinados em 2026-10-20:

- só produção;
- todo dia à 01:00 de Brasília;
- RPO de 24 h aceito por enquanto;
- cópia numa **segunda VPS**;
- alerta via Prometheus/Grafana quando existirem; até lá, um ping opcional.

## Decisão

1. **restic + rest-server em `--append-only`** na VPS de backup. O cliente
   cifra antes de enviar, deduplica e manda só o que mudou. Em append-only, a
   produção cria snapshots mas não consegue apagar nem sobrescrever nenhum, o
   que protege os backups de uma produção invadida ou de ransomware.
   `--private-repos` isola um repositório por usuário, então outros projetos
   podem dividir a VPS.
2. **Um serviço `backup` no próprio compose do Supabase**
   (`docker/supabase/docker-compose.yml`, imagem `docker/backup/`), e não um
   cron no host:
   - fica versionado;
   - segue o padrão "um compose, mudam as variáveis";
   - recebe a senha do banco do ambiente que já existe;
   - monta os volumes direto.

   O serviço fica atrás do **profile `backup`** (`COMPOSE_PROFILES=backup`).
   Sem ele, nada é construído nem sobe: o `npm run supabase:up` local e o CI
   continuam como antes e não dependem da rede para baixar o restic. Com o
   profile e sem `BACKUP_REPOSITORY`, o serviço sobe e não agenda nada. É o
   caso de homologação, que só usa o container para o ensaio de restauração.
   O agendador é o `crond` do busybox, que já vem na imagem.
3. **O que vai em cada snapshot:**
   - os papéis do cluster, sem senha;
   - o banco `postgres` inteiro (`pg_dump -Fc -Z 0`; a compressão fica com o
     restic, para a deduplicação funcionar);
   - as contagens por tabela, as migrations aplicadas e as versões de
     auth/storage/Postgres. Tudo isso é tirado **no mesmo snapshot de
     transação do dump**;
   - os arquivos do Storage;
   - o `db-config`.
4. **A restauração devolve dado, não estrutura.** A estrutura de `public` vem
   das migrations, e a de `auth` e `storage` dos próprios serviços. Por isso:
   - o `restaurar.sh` exige que o destino tenha as mesmas migrations e versões
     de serviço registradas no backup, e recusa se não tiver;
   - troca os dados de **todas** as tabelas de `public`, `auth` e `storage`
     (a lista vem do catálogo, então tabela e bucket novos entram sem mexer no
     script) numa transação única, com `session_replication_role = replica`;
   - confere as contagens linha a linha;
   - sem `--confirmo`, só simula;
   - antes de sobrescrever, salva o estado atual (tag `pre-restauracao`).
5. **Retenção e verificação rodam na VPS de backup** (`docker/backup-servidor/`),
   lendo o repositório direto do disco:
   - retenção às 05:00: 7 diários, 4 semanais, 6 mensais. Só a tag `diario`
     entra; snapshots `pre-restauracao` saem à mão;
   - verificação diária às 06:00:
     - `restic check` com amostra dos dados;
     - idade do último backup (falha acima de 26 h);
     - leitura completa do dump.

   Por ser o lado de lá que confere, um backup que deixou de chegar é
   percebido mesmo com a produção fora do ar.
6. **Alerta:**
   - cada tarefa grava um arquivo de status no formato texto do Prometheus,
     em `/estado/metricas/metricas.prom` (último sucesso, status, duração,
     tamanhos, idade do último snapshot). O healthcheck, o teste de ponta a
     ponta e quem opera leem esse arquivo;
   - uma URL de ping opcional é chamada a cada sucesso (`BACKUP_PING_URL`,
     `VERIFICACAO_PING_URL`), para Healthchecks.io ou Uptime Kuma. **Hoje é o
     único alerta.**

   **Lacuna:** o Prometheus e o Grafana existem, mas numa VPS de
   monitoramento que só alcança a API pública de cada ambiente
   (`docs/infrastructure/monitoring.md`). Os containers de backup não têm
   porta publicada nem rota no Kong, então o central não coleta esse arquivo.
   O formato ficou o do Prometheus para que a coleta, quando vier, não exija
   reescrever as tarefas. Caminhos possíveis, nenhum adotado:
   - expor o status pela rota `metricas` das Edge Functions, que já tem token;
   - ou um exportador na VPS de backup, publicado só para o IP do monitoramento.
7. **O teste de ponta a ponta roda no CI** (`docker/backup/testar.sh`):
   - backup para um rest-server descartável;
   - confere que o append-only recusa apagar;
   - estraga os dados (organizações, usuários, buckets e um objeto do
     Storage);
   - confere a recusa de destino incompatível;
   - restaura e compara o md5 do conteúdo de cada tabela, a lista de buckets
     e o objeto, lido de volta pela API do Storage.

   É o que impede o `restaurar.sh` de quebrar em silêncio quando o schema muda.

## Alternativas consideradas

- **Recurso de backup do Dockploy.** Cobre os bancos que o próprio Dockploy
  gerencia e envia para S3. O Supabase daqui é um serviço Compose, e o
  Storage é um volume: ficaria de fora.
- **Cron no host da VPS.** Funciona, mas a configuração fica fora do
  repositório e muda a cada VPS. O serviço no compose já tem rede, volumes e
  senha.
- **Backup puxado pela VPS de backup (pull via SSH).** Também protege contra
  a produção apagar backups, mas obriga a VPS de backup a ter acesso de shell
  à produção. Com append-only, a produção não ganha poder sobre os backups e
  ninguém ganha acesso à produção.
- **WAL-G/pgBackRest (backup contínuo, PITR).** Leva o RPO a minutos, mas
  exige arquivamento de WAL, um base backup e outra rotina de restauração. Fica
  como evolução, se 24 h deixar de ser aceitável.
- **Serviço sempre de pé, sem profile** (a primeira versão). Ocioso sem
  `BACKUP_REPOSITORY`, mas construído a cada `supabase:up` local e no CI, com
  a senha do banco e escrita no Storage, sem uso nenhum. O profile custa uma
  variável a mais em produção, e o esquecimento dela é pego pela verificação
  da VPS de backup (o backup para de chegar).

## Consequências

- A **VPS de backup guarda a senha de cifra**: retenção e verificação
  precisam ler os snapshots. A cifra protege o dado no trânsito e em cópias do
  disco, mas não contra quem invadir a VPS de backup. Ela é tão sensível
  quanto a produção:
  - só chave SSH;
  - firewall;
  - nenhum outro serviço exposto além do rest-server.
- **Perder `BACKUP_RESTIC_PASSWORD` é perder todos os backups.** Ela fica no
  Dockploy das duas VPS e num cofre de senhas fora da infraestrutura.
- **Os segredos do ambiente não estão no backup.** `JWT_SECRET`, chaves,
  Stripe, Resend e `AI_KEYS_MASTER_KEY` vivem no Dockploy e precisam de cópia
  própria no cofre:
  - restaurar com outro `JWT_SECRET` funciona, mas derruba as sessões e exige
    rebuild do portal (`docs/infrastructure/production.md`);
  - as chaves de IA (`ai_credentials`) voltam cifradas com a
    `AI_KEYS_MASTER_KEY` da origem. Num destino com outra mestra elas não
    decifram e precisam ser cadastradas de novo em `/admin/ia`.
- **Restaurar exige o destino na mesma versão.** Isso vale para migrations e
  para as imagens de auth/storage. Depois de atualizar uma imagem do Supabase,
  os backups anteriores só restauram num stack com a versão antiga.
- O Storage é copiado depois do dump. Pode ter algum arquivo a mais que o
  banco não referencia, nunca um a menos.
- **A mídia da edição no R2 (ADR-0015) não está no backup.** O snapshot leva
  as linhas que apontam para ela (`edition_media`, `edition_media_objects`),
  não os objetos. Isso tem três efeitos:
  - os objetos dependem da durabilidade do próprio R2;
  - nada protege contra apagar um objeto ou o bucket direto na Cloudflare;
  - uma restauração devolve as linhas, e o que foi enviado ao R2 depois do
    backup fica no bucket sem linha que o aponte.

  A `midia-r2` só descarta envio inacabado, nunca objeto concluído. Por isso
  as linhas restauradas encontram os objetos delas. Copiar o bucket (por exemplo, `rclone` para outro
  fornecedor) é uma decisão à parte, por causa do volume: cerca de 60 GB por
  edição. **Decidida na [ADR-0019](0019-backup-do-r2-por-espelho.md)**:
  espelho diário do bucket na VPS de backup, com chave só leitura.
- **Ligar o backup são duas coisas no Dockploy:** `COMPOSE_PROFILES=backup` e
  as `BACKUP_*`. Com só as variáveis, o serviço não existe. O backup deixa de
  chegar e a verificação da VPS de backup falha em até 26 h.
