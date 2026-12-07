# Backup

Produção tem backup externo diário (ADR-0009):

- o serviço `backup` do stack do Supabase envia, à 01:00 de Brasília, um
  snapshot restic cifrado para uma **segunda VPS**;
- o snapshot leva o banco inteiro, os arquivos do Storage e a chave do Vault;
- a segunda VPS aceita só escrita append-only, aplica a retenção (7 diários,
  4 semanais, 6 mensais) e confere os backups todo dia;
- a restauração é testada de ponta a ponta no CI a cada PR;
- o serviço só existe com `COMPOSE_PROFILES=backup`; local e CI não o sobem;
- o alerta é um ping de "estou vivo" de cada lado. Nenhum Prometheus coleta o
  backup (`docs/infrastructure/monitoring.md`, seção Backup).

Com as `BACKUP_R2_*`, o mesmo snapshot vai também para um repositório restic
no bucket `brandplay-backup-prd` do Cloudflare R2, com senha de cifra própria
e trava de 30 dias nos dados (ADR-0021). É a cópia que sobra se a segunda VPS
se perder.

Os arquivos no Cloudflare R2 (ADR-0017) têm backup próprio (ADR-0019): às
03:00, a segunda VPS espelha o bucket de produção com uma chave só leitura e
guarda por 90 dias o que foi apagado ou substituído no R2.

| Documento                          | Para                                              |
| ---------------------------------- | ------------------------------------------------- |
| `docs/runbooks/backup.md`          | ativar, rotina, falhas                            |
| `docs/runbooks/restore.md`         | restaurar (erro de dado, perda da VPS, ensaio)    |
| `docs/runbooks/vps-de-backup.md`   | provisionar e operar a VPS de backup              |
| `docs/runbooks/backup-r2.md`       | espelho do R2: ativar, rotina, restaurar          |
| `docker/backup/`                   | imagem e scripts                                  |
| `docker/backup-servidor/`          | compose da VPS de backup                          |

Metas:

- **RPO:** 24 h. Quem precisar de menos, ver a evolução para WAL-G na ADR-0009.
- **RTO:** cerca de 2 h para perda total da VPS.

Um backup só é confiável depois de restaurado. Faça o ensaio em homologação
ao ativar, depois de toda atualização de imagem do Supabase e a cada
trimestre.

Exportações do Lovable (`.migracao-lovable/`) contêm dados pessoais reais.
Ficam fora do repositório, criptografadas, e são apagadas depois do corte
(LGPD).
