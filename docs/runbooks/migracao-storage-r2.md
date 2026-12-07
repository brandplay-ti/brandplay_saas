# Migração dos arquivos do Supabase Storage para o R2

BP-54.15, migration `0064`, ADR-0017. Desde as 0059–0062 todo arquivo novo vai
para o R2, e a coluna de caminho guarda `r2:<id>`. Os arquivos enviados antes
continuam nos 11 buckets do Storage, com o caminho antigo na mesma coluna. Este
runbook copia esses arquivos para o R2, confere cada um e troca a coluna.

O que **não** faz:

- Não apaga nada do Storage. Os buckets ficam como cópia até a BP-54.18.
- Não copia o bucket `billing-receipts` (comprovantes da cobrança, 0025). Ele
  não está entre os 11.

Faça em homologação primeiro, depois em produção, sempre com backup antes.

## Como funciona

1. **Inventário** (`storage_r2_migracao_inventariar`, no banco). Cada linha
   cuja coluna aponta para um bucket antigo vira um item. A lista de colunas é
   a de `storage_r2_migracao_colunas()`. A área e o dono no R2 vêm dessa
   linha, nunca do caminho. Ficam listados, sem cópia:
   - `sem_objeto`: o objeto não está mais no bucket;
   - `sem_dono`: mídia do BrandTrack sem projeto;
   - `sem_referencia`: objeto que nenhuma linha usa.

   O PDF de contrato gerado antes da 0060 não tinha coluna. O mais recente de
   cada contrato com `pdf_path` vazio vira `contracts.pdf_path`; os anteriores
   ficam `sem_referencia`.
2. **Cópia** (Edge Function `migrar-storage-r2`):
   - lê do Storage com a service role e grava no R2;
   - o MD5 de cada pedaço tem de bater com o ETag que o R2 devolve;
   - o tamanho final no R2 (HEAD) tem de ser o do Storage;
   - arquivo acima de 8 MiB vai em multipart, e as partes ficam gravadas no
     item: se a chamada cair, a próxima continua de onde parou;
   - foto de projeto e de ativo ganha as versões `miniatura` e `exibicao`,
     geradas pelo imgproxy do Storage. Sem elas, a página pública não mostra
     a foto (ADR-0018).
3. **Troca** (`storage_r2_migracao_concluir`). A coluna passa a `r2:<id>` só
   se ainda tem o valor do inventário. Se a tela trocou o arquivo durante a
   cópia, a cópia é descartada e vai para a fila de órfãos da 0053.

Cada item tenta até 5 vezes. Depois fica `erro`, com a última mensagem, e a
cópia incompleta sai do R2.

## Antes de começar

1. **Migration 0064 aplicada** no ambiente (`docs/runbooks/primeira-carga.md`).
   Use `migrate.sh` ou o bundle `--desde 0064`, nunca o arquivo cru.
2. **Portal e Edge Functions publicados** a partir de uma branch que tenha a
   `migrar-storage-r2`. Confira com:

   ```powershell
   curl.exe -s -X POST https://<api>/functions/v1/migrar-storage-r2 -d "{}"
   ```

   A resposta esperada é `{"error":"Não autenticado."}`.
3. **R2 configurado no serviço `functions`** (`R2_*`,
   `docs/runbooks/armazenamento-r2.md`).
4. **Backup do banco** feito agora (`docs/runbooks/backup.md`). O espelho do
   R2 (ADR-0019) não precisa estar pronto: o Storage continua com tudo.
5. **Token da chamada.** Quem opera o banco lê no SQL Editor do Studio:

   ```sql
   select token from public.storage_r2_migracao_config;
   ```

   Ele vai numa variável de ambiente da máquina de quem opera, nunca na linha
   de comando nem em arquivo do repositório.

## Passo a passo

Da raiz do repositório, com o endereço das funções do ambiente:

```powershell
$env:MIGRACAO_R2_TOKEN = "<token>"
```

```powershell
node supabase/tools/migrar-storage-r2.mjs inventariar --url https://<api>/functions/v1
```

```powershell
node supabase/tools/migrar-storage-r2.mjs relatorio --url https://<api>/functions/v1 --saida relatorio-antes.json
```

Leia o relatório antes de copiar:

- **`sem_objeto`**: a tela mostra arquivo quebrado hoje. A migração não muda
  isso. Decida com o cliente se a referência sai.
- **`sem_dono`** e **`sem_referencia`**: não são copiados. Ficam para a
  decisão da BP-54.18, que apaga os buckets. Nunca atribua dono por palpite.

Copie:

```powershell
node supabase/tools/migrar-storage-r2.mjs copiar --url https://<api>/functions/v1
```

O script chama a função até a fila acabar. Cada chamada trabalha até ~100 s,
porque o Kong corta a resposta em 150 s. Uma resposta 502/504 ocasional é
tentada de novo e a cópia continua. **Rode uma execução por vez.**

Depois, o relatório final:

```powershell
node supabase/tools/migrar-storage-r2.mjs relatorio --url https://<api>/functions/v1 --saida relatorio-depois.json
```

Item `erro`: leia o `ultimo_erro`, corrija a causa e devolva à fila:

- `O Storage não entregou o arquivo (4xx)`: o objeto sumiu depois do
  inventário. Rode `inventariar` de novo, e ele vira `sem_objeto`.
- `O MD5 ... não confere` ou `O R2 tem X bytes`: falha na transferência.
- `O Storage não gerou a versão`: a foto está corrompida, ou o formato não é
  aceito pelo imgproxy.

```powershell
node supabase/tools/migrar-storage-r2.mjs reabrir --url https://<api>/functions/v1
```

```powershell
node supabase/tools/migrar-storage-r2.mjs copiar --url https://<api>/functions/v1
```

O inventário é reexecutável. Rodar de novo depois da cópia pega referência
nova ao caminho antigo, por exemplo de um backup restaurado.

## Conferir

No SQL Editor (só leitura):

```sql
-- Situação: itens e bytes.
select situacao, count(*), pg_size_pretty(sum(tamanho_bytes)) from public.storage_r2_migracao group by 1 order by 1;

-- O que ficou no Storage, por bucket: só sem_objeto, sem_dono e sem_referencia.
select bucket, situacao, count(*) from public.storage_r2_migracao
 where situacao not in ('migrado', 'descartado') group by 1, 2 order by 1, 2;
```

No portal:

- abra um contrato com anexo, um documento de patrocinador, a galeria de um
  projeto e o logo da organização: os arquivos têm de abrir;
- confira o media kit público (`/p/:slug`) de um projeto publicado;
- em `/admin/armazenamento`, os totais do cliente passam a incluir os arquivos
  migrados (área `documento` no histórico, 0057).

## Desfazer

Sem restaurar backup: quem opera o banco roda

```sql
select public.storage_r2_migracao_desfazer();
```

As colunas migradas voltam ao caminho antigo, que o Storage ainda tem, e as
cópias vão para a fila de órfãos da 0053 (saem do R2 em 30 dias). Coluna que a
tela trocou depois da migração fica como está. Os itens voltam a `pendente`.
Depois da BP-54.18 (buckets apagados) isso deixa de ser possível.

## Local

Com o MinIO no lugar do R2 (`npm run supabase:midia`, depois recriar o
`functions`):

```powershell
node supabase/tools/migrar-storage-r2.mjs inventariar --url http://localhost:8010/functions/v1
```

O token local sai do mesmo `select` acima, pelo Studio local (porta 54325).
