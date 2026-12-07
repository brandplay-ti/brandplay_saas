# ADR-0021: Segunda cópia do backup do banco no Cloudflare R2

Status: Accepted

Complementa a [ADR-0009](0009-backup-externo-com-restic.md): a VPS de backup
continua sendo o destino principal. Decisão de 2026-12-06 (BP-54.21).

## Contexto

O backup diário da produção (ADR-0009) tem um destino só: o rest-server da
VPS de backup, em append-only. A runbook da VPS já apontava o risco: se ela
se perder, todo o histórico vai junto, e o próximo backup recomeça do zero
(`docs/runbooks/vps-de-backup.md`, "Se a VPS de backup for perdida").

O que faltava cobrir:

- perder a VPS de backup (provedor, disco, conta) ao mesmo tempo em que se
  precisa de um backup antigo;
- um erro na própria VPS de backup (a retenção é a única coisa que apaga, e
  roda lá, com a senha de cifra);
- um único provedor guardando a única cópia fora da produção.

Os arquivos dos clientes já estão no R2 (ADR-0017) e têm o espelho da
ADR-0019. O que vai para o R2 agora é o **backup do banco** (dump, Storage
restante e a chave do Vault), num bucket próprio.

## Decisão

1. **O mesmo snapshot, dois repositórios.** O `backup.sh` tira o dump uma vez
   e envia o mesmo conteúdo ao rest-server (`principal`) e a um repositório
   restic num bucket do R2 (`r2`). A falha num destino não impede o outro.
   Cada um tem tarefa própria no status (`backup`, `backup-r2`) e ping
   próprio (`BACKUP_PING_URL`, `BACKUP_R2_PING_URL`). O script sai com erro
   se algum falhar.
2. **Repositório independente, não `restic copy`.** Copiar do principal para o
   R2 faria a segunda cópia depender da VPS de backup, que é justamente o que
   ela protege. Com dois envios, o R2 continua recebendo backup com a VPS de
   backup fora do ar. O repositório do R2 tem **senha de cifra própria**
   (`BACKUP_R2_RESTIC_PASSWORD`): vazada a do principal, o R2 continua
   ilegível.
3. **Bucket e chaves só para isso.** Bucket `brandplay-backup-prd`, só
   produção, privado, sem CORS, com lifecycle só para abortar multipart
   incompleto em 7 dias (sem expiração por idade: a retenção é do restic).
   Duas chaves Object Read & Write restritas a ele:
   - `brandplay-backup-prd-escrita`, no Dockploy da produção (serviço
     `backup`);
   - `brandplay-backup-prd-manutencao`, no Dockploy da VPS de backup
     (retenção e verificação).

   Nenhuma das duas é a da mídia (`R2_*`) nem a do espelho (`ESPELHO_R2_*`,
   só leitura).
4. **Trava do bucket no lugar do append-only.** O R2 não tem o modo
   append-only do rest-server; a proteção contra uma produção invadida é o
   *bucket lock* da Cloudflare: 30 dias, recusando apagar ou sobrescrever
   objeto mais novo que isso, nos prefixos
   - `producao/data/` (os dados),
   - `producao/snapshots/` (os snapshots),
   - `producao/keys/` (as chaves de cifra do repositório),
   - `producao/config` (identidade do repositório).

   **`producao/index/` e `producao/locks/` ficam fora.** O `locks/` é
   apagado pelo próprio restic ao fim de cada operação. O `index/` é
   reescrito inteiro pelo `prune` sempre que ele remove algo: testado com o
   restic 0.18.1, esquecer um snapshot e rodar o `prune` apagou todos os
   arquivos de `index/`, inclusive o gravado minutos antes. Com a trava ali,
   a retenção falharia todo dia. O índice é derivado de `data/` e se refaz
   com `restic repair index`; apagá-lo não destrói o backup.
5. **Retenção com `--keep-within`.** A VPS de backup aplica ao repositório do
   R2 a mesma política (7 diários, 4 semanais, 6 mensais) **mais**
   `--keep-within 31d` (`RETENCAO_R2_DENTRO`), um dia a mais que a trava.
   Assim o `forget` só esquece snapshot mais velho que a trava, e o `prune`
   só solta pacote que nenhum snapshot recente usa. O repositório do R2 guarda
   todos os diários do último mês, não só os 7 últimos; com a deduplicação do
   restic, a diferença é pequena.
6. **Verificação diária dos dois lados.** A VPS de backup roda
   `verificar.sh r2` (idade do último snapshot, amostra dos dados, leitura
   completa do dump), com ping próprio (`VERIFICACAO_R2_PING_URL`). É o
   alerta de que a segunda cópia parou de chegar mesmo com a produção fora
   do ar.
7. **Restauração por opção.** `restaurar.sh --repositorio r2` lê do R2. O
   snapshot `pre-restauracao` vai só para o repositório de onde se está
   restaurando: restaurar do R2 porque a VPS de backup se perdeu não pode
   depender dela.
8. **Teste de ponta a ponta no CI** (`docker/backup/testar.sh`), com um
   Garage descartável no papel do R2: backup nos dois destinos, falha do
   principal sem afetar o R2, retenção do R2 sem apagar nada recente nos
   prefixos travados, verificação e restauração a partir do R2 com o
   conteúdo de cada tabela comparado.
9. **Vazias, nada muda.** Sem `BACKUP_R2_REPOSITORY`, o backup segue só para o
   rest-server, como antes. Ligar em produção é manual, depois do merge
   (`docs/runbooks/backup.md`, "Ativar a segunda cópia no R2").

## Alternativas descartadas

- **`restic copy` da VPS de backup para o R2.** Depende da VPS de backup
  estar inteira; um repositório corrompido lá seria copiado. Daria um único
  ponto de falha para as duas cópias.
- **Trocar o rest-server pelo R2.** Perderia o append-only do rest-server, que
  protege por construção (sem depender de configuração do provedor), e
  concentraria tudo num provedor que já guarda os arquivos dos clientes.
- **Trava também em `index/`, sem `prune` no R2.** O bucket cresceria para
  sempre, e o `forget` sem `prune` ainda tentaria apagar os snapshots fora
  da política.
- **Sincronizar o diretório do repositório com o `rclone`.** Copiaria os
  arquivos do restic sem que o restic garantisse a consistência entre
  `index/`, `snapshots/` e `data/` no destino.

## Consequências

- **Mais um segredo para o cofre:** `BACKUP_R2_RESTIC_PASSWORD`. Perdida,
  nenhum snapshot do R2 pode ser lido.
- **Duas chaves de escrita no bucket.** Vazada a da produção, quem a tiver
  consegue gravar no bucket e apagar o índice, mas não apaga dado nem
  snapshot com menos de 30 dias. O índice se refaz com `restic repair index`
  a partir da VPS de backup.
- **Pacote solto de backup interrompido.** Um envio que cai no meio deixa
  pacotes em `data/` que nenhum snapshot usa. O `prune` tenta apagá-los, a
  trava recusa, e a retenção do R2 falha até eles passarem de 30 dias. O
  alerta da retenção dispara nesse período; o runbook diz como reconhecer.
- **Proteção de 30 dias, não para sempre.** Quem tiver a chave de escrita e
  esperar 30 dias pode apagar o que for mais antigo que isso. A cópia do
  rest-server, em outra VPS e outro provedor, continua.
- **Custo:** armazenamento do R2 (US$ 0,015/GB-mês) para o banco e o Storage
  restante, deduplicados; operações de classe A no envio e na retenção, de
  classe B na verificação. Sem egress.
- **Duração do backup:** o envio ao R2 vem depois do principal, então o
  backup diário passa a levar o tempo dos dois envios.
