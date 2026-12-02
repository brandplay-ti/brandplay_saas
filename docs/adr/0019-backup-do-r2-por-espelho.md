# ADR-0019: Backup do Cloudflare R2 por espelho na VPS de backup

Status: Accepted

Complementa a [ADR-0009](0009-backup-externo-com-restic.md), que cobre a VPS
e não o R2. Pedida pela [ADR-0017](0017-r2-como-armazenamento-unico.md)
(BP-54.16).

## Contexto

Com a ADR-0017, todo arquivo de cliente vai para o Cloudflare R2: a mídia da
edição (ADR-0015) e, depois da fase 3 da BP-54, contratos, propostas,
documentos, logos e evidências. O backup restic da ADR-0009 leva as linhas que
apontam para os objetos (`edition_media_objects` e as tabelas que vierem), não
os objetos.

Hoje nada protege contra:

- apagar um objeto ou o bucket direto no painel da Cloudflare, por engano ou
  com uma conta comprometida;
- a chave da aplicação (Object Read & Write no bucket) vazar e alguém apagar
  ou sobrescrever o material;
- um bug que apague objeto vivo (a limpeza de órfãos da 0053 apaga de
  verdade depois de 30 dias);
- perder a conta da Cloudflare (cobrança, bloqueio).

A durabilidade do R2 (11 noves) cobre perda de disco do lado deles, nenhum
desses casos.

O que pesa na escolha:

- **Volume.** Cerca de 60 GB por edição, só crescendo (D3: sem política de
  limpeza de material).
- **Custo do R2** (`docs/runbooks/armazenamento-r2.md`, "Limites e custos"):
  download sem custo (sem egress); cada `GetObject` é classe B
  (US$ 0,36/milhão) e cada listagem de até 1.000 objetos é classe A
  (US$ 4,50/milhão).
- **Objeto imutável.** A chave é montada pelo banco só com ids
  (`<organização>/<projeto>/<edição>/<mídia>/<variante>`); um conteúdo novo
  ganha chave nova. Um objeto que mudou de conteúdo com a mesma chave é sinal
  de problema, não de uso normal.
- **Requisitos da ADR-0009**: cópia fora da produção, que a produção invadida
  não consiga apagar, verificação diária e alerta por ping.

## Decisão

1. **Espelho com `rclone sync`, puxado pela VPS de backup.** O serviço
   `manutencao` de `docker/backup-servidor/` (a mesma imagem de
   `docker/backup/`, agora com o rclone) roda `r2-espelhar.sh` todo dia às
   03:00 de Brasília e copia o bucket de produção para o volume
   `espelho-r2`, objeto por objeto, no mesmo caminho do R2. Só baixa o que
   mudou (tamanho e data).
2. **Chave só leitura.** A VPS de backup recebe uma chave R2 **Object Read
   only**, restrita ao bucket de produção. A produção não tem acesso nenhum à
   VPS de backup por este caminho, e a VPS de backup não consegue escrever no
   R2. Quem invadir qualquer uma das duas não apaga o material e a cópia
   juntos.
3. **Versões antigas por 90 dias.** O que some ou muda no R2 não é apagado no
   espelho: o `--backup-dir` move a versão anterior para
   `antigos/<rodada em UTC>/`, no mesmo caminho. Rodadas com mais de
   `ESPELHO_RETENCAO_DIAS` (90) saem no fim da rodada. Um objeto apagado no
   R2 pode ser devolvido por 90 dias.
4. **Trava de exclusão em massa.** Antes de mexer em qualquer coisa, a rodada
   conta quantos objetos sairiam do espelho. Acima de `ESPELHO_MAX_APAGAR`
   (1.000) ela falha sem alterar nada, e o ping não sai. Bucket esvaziado,
   chave apontando para o bucket errado ou listagem vazia viram alerta, não
   um espelho vazio. Uma exclusão grande e legítima (um cliente saindo) é
   liberada rodando uma vez com `ESPELHO_MAX_APAGAR=-1`.
5. **Metadados junto.** O rclone grava `content-type`, `content-disposition` e
   `x-amz-meta-*` em atributos estendidos do arquivo (`-M`) e os devolve na
   restauração. A chave não tem extensão; sem isso o arquivo voltaria como
   `application/octet-stream`.
6. **Conferência a cada rodada.** Depois do sync, `rclone check --one-way`
   confere que todo objeto que já existia no R2 no início da rodada está no
   espelho com o mesmo tamanho e o mesmo md5 quando o R2 informa (objeto
   multipart não tem md5 no ETag; nele vale o tamanho). O que chegou durante
   a rodada fica para a seguinte.
7. **Restauração só acrescenta.** `r2-restaurar.sh` usa `rclone copy
   --ignore-existing`: envia o objeto cuja chave falta no destino e **nunca**
   sobrescreve nem apaga nada no R2. Sem `--confirmo`, só simula. Aceita
   `--prefixo` (uma organização, um projeto), `--apagados-desde AAAA-MM-DD`
   (também os objetos tirados do R2 desde essa data, na versão mais recente)
   e `--bucket` (outro destino, para ensaio ou bucket recriado). A chave de
   escrita entra só na hora, pela linha de comando, e não fica no Dockploy.
8. **Status e alerta como o resto do backup**: a tarefa `espelho-r2` grava
   no mesmo `/estado/metricas/metricas.prom` (último sucesso, objetos, bytes,
   bytes em `antigos/`, bytes copiados) e chama `ESPELHO_PING_URL` a cada
   sucesso.
9. **Horário depois do backup do banco** (01:00). O espelho de um dia contém
   todo objeto que o dump daquele dia referencia, e os apagados entre um e
   outro estão em `antigos/`. Restaurar o banco de um dia acha os objetos
   dele.
10. **Teste de ponta a ponta no CI** (`docker/backup/testar-r2.sh`), contra
    um Garage descartável no papel do R2 (as imagens do MinIO do profile
    `midia` saíram dos registros públicos): chave do espelho só leitura, objeto
    multipart, versões em `antigos/`, trava de exclusão em massa, simulação,
    recusa da chave só leitura na restauração, prefixo, restauração completa
    com md5 e `content-type` conferidos, `--apagados-desde` sem sobrescrever
    a versão nova, outro bucket como destino, retenção e agenda.

Só produção, como na ADR-0009. Homologação tem material de teste.

## Alternativas consideradas

- **restic sobre o espelho** (ou o espelho como etapa antes de um `restic
  backup`). Daria snapshots, deduplicação e cifra no mesmo repositório da
  ADR-0009. Custa o dobro do disco (espelho + repositório), num volume que
  cresce ~60 GB por edição. A cifra não protegeria contra quem invade a VPS
  de backup, que guarda a senha (ADR-0009, Consequências), e o objeto não
  muda com a mesma chave, então o snapshot quase não ganha do `--backup-dir`.
  Fica como evolução se o espelho for para fora da VPS de backup (ver abaixo).
- **restic direto do R2** (`rclone mount` como fonte). Exige FUSE e container
  privilegiado, e o restic leria cada arquivo inteiro do mount para calcular
  os blocos, a cada rodada, porque não confia em data de arquivo de mount
  remoto: GET de todo o bucket todo dia.
- **Empurrar da produção** (serviço `backup` do stack copiando do R2 para o
  rest-server). A produção já tem a chave de escrita do R2. Uma produção
  invadida teria as duas pontas. Puxar da VPS de backup, com chave só
  leitura, mantém a separação da ADR-0009 sem acesso de shell a ninguém.
- **Outro bucket de objetos** (segundo bucket R2 em outra conta, Backblaze
  B2) com `rclone sync` agendado. Sem disco na VPS de backup e mais barato
  por GB que disco de VPS em escala. Mas precisa de uma terceira credencial
  com escrita num fornecedor novo, e o versionamento do destino viraria a
  proteção contra apagar. O espelho na VPS reaproveita a máquina, o
  agendador, o status e o alerta que já existem. Se o disco da VPS de backup
  ficar caro, este é o próximo passo, com o mesmo `r2-espelhar.sh` trocando
  o destino.
- **Bucket Lock do R2** (retenção de objeto no próprio bucket). Protegeria
  contra apagar com a chave da aplicação, mas não contra perder a conta e
  conflita com a limpeza de órfãos (0053) e com cliente que apaga o próprio
  material. Pode complementar, não substituir uma cópia fora da Cloudflare.
- **Sem backup, confiando na durabilidade do R2.** Não cobre nenhum dos casos
  do Contexto.

## Consequências

- **O disco da VPS de backup passa a crescer com o R2.** Precisa de
  `tamanho do bucket + o que muda em 90 dias` além do que a ADR-0009 já pede.
  Acompanhe `brandplay_espelho_r2_bytes` e `brandplay_espelho_r2_antigos_bytes`
  e amplie o disco antes de lotar: um espelho sem espaço falha e o ping para.
- **Custo no R2 por rodada**: duas listagens do bucket (a trava e o sync) e
  uma na conferência, ~3 operações classe A por 1.000 objetos, e um GET por
  objeto novo. Com 100 mil objetos são ~300 operações classe A por dia,
  dentro da faixa grátis. O download é sem custo.
- **RPO de 24 h para arquivo**, como para o banco. O que chegou ao R2 depois
  das 03:00 e se perdeu antes da rodada seguinte não volta.
- **Objetos sem cifra na VPS de backup.** É a mesma exposição dos snapshots
  da ADR-0009, cuja senha fica na mesma máquina: a VPS de backup continua tão
  sensível quanto a produção.
- **Restaurar não remove nada.** Depois de uma restauração do banco para um
  ponto antigo, objetos enviados depois desse ponto continuam no bucket sem
  linha que os aponte, como já dizia a ADR-0009. A limpeza de órfãos não os
  vê (não varre o bucket).
- **`--apagados-desde` devolve também o que foi apagado de propósito** no
  período (limpeza de órfãos, cliente que apagou). Use com `--prefixo` e com
  a data do incidente.
- **Mais um segredo na VPS de backup**: a chave só leitura do R2. Vazada, ela
  lê o material de todos os clientes. Fica só no Dockploy da VPS de backup e
  no cofre, e é trocada como as chaves da aplicação
  (`docs/runbooks/armazenamento-r2.md`, "Trocar uma chave").
- **A chave de escrita para restaurar** é criada na hora do incidente (ou
  tirada do cofre) e apagada depois. Restaurar não depende do Dockploy da
  produção estar de pé.
