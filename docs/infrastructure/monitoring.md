# Monitoramento

Monitore: saúde dos containers (todos os serviços do compose têm
healthcheck), CPU, RAM e disco da VPS, saúde do banco, execução dos backups,
taxa de erro do portal e das Edge Functions, falhas de autenticação relevantes
e os logs de erro da aplicação (`backend_error_logs` e `error_reports`, funções
`log-db-error` e `report-error`). No portal, só o superadmin os vê, em
`/admin/logs-falhas`, com filtro por cliente. Esses logs ficam 3 meses: o
job `limpar-logs-de-falha` do `pg_cron` apaga o que passou do prazo todo dia
às 03:00 UTC (0047, ADR-0014).

Para conferir a limpeza num ambiente (SQL Editor do Studio, só leitura):

```sql
select d.start_time, d.status, d.return_message
  from cron.job_run_details d
  join cron.job j using (jobid)
 where j.jobname = 'limpar-logs-de-falha'
 order by d.start_time desc
 limit 10;
```

O job `limpar-r2-orfaos` (0053, BP-7.20) roda às 04:30 UTC e apaga do R2 os
objetos de mídia excluída há mais de 30 dias. Ele chama uma Edge Function pelo
`pg_net`, então a resposta fica em `net._http_response`, não em
`cron.job_run_details`. Consultas e como reprocessar um item com erro:
`docs/runbooks/armazenamento-r2.md`, seção "Limpeza de objetos órfãos".

Checagem rápida de um ambiente, só leitura (produção; em homologação,
`teste.db.brandplay.com.br` e `teste.brandplay.com.br`):

```bash
npm run supabase:checar -- https://db.brandplay.com.br <ANON_KEY> --portal https://brandplay.com.br
curl -fsS https://db.brandplay.com.br/functions/v1/saude
```

Homologação a partir da máquina local — migrations pendentes, erros recentes
do banco e logs do Dockploy, sem aplicar nada:

```bash
npm run supabase:diagnosticar
```

Credenciais e limites: `docs/runbooks/diagnostico-homologacao.md`.

## Log transacional das Edge Functions

Toda rota que passa pelo despachante (`supabase/functions/main`) emite duas
linhas JSON no stdout, com o mesmo `request_id`:

| Evento | Quando | Campos |
| --- | --- | --- |
| `request.inicio` | antes de chamar a função | `request_id`, `funcao`, `metodo`, `campos` (nomes), `consulta` (nomes) |
| `request.fim` | depois da resposta | os mesmos, mais `status`, `duracao_ms`, `campos_saida` |
| `request.contexto` | a função chama `logContexto` depois de validar o JWT | `request_id`, `user_id`, `organization_id`, `code` |

O corpo, a query e os headers sensíveis não entram. `password`, `token`,
`authorization`, documento e o valor de qualquer campo ficam de fora: o log
mostra que a request trouxe `password`, nunca o segredo. PDF e outro binário
não são lidos; só JSON pequeno (até 64 KB) contribui com nomes de campo.

A resposta leva o header `x-request-id`. A função recebe o mesmo header e deve
repassá-lo em `logContexto`.

### Rotas novas

Rota nova segue este padrão. O ciclo `inicio`/`fim` já é automático: não
escreva outro logger de request, e não use `console.log` com corpo, JWT ou
chave. Quando a função autenticar, chame `logContexto` de
`supabase/functions/_shared/observabilidade.ts` uma vez, com o `user.id` saído
do JWT e a organização que a própria função resolveu. `code` é um identificador
curto de negócio (`plano_criado`, `acesso_negado`), sem frase e sem dado de
cliente.

Auditoria de negócio (quem alterou um contrato, quem concedeu um papel)
continua nas tabelas `*_audit_log`. O log transacional não as substitui.

## Prometheus e Grafana

Os contadores vivem no processo do despachante. `GET /functions/v1/metricas`
devolve texto Prometheus. Sem `EDGE_METRICS_TOKEN` no serviço `functions` a
rota responde 404. Com o token, o scrape envia `Authorization: Bearer <token>`.
O valor fica só no Dockploy (e no `.env` local); não entra no repositório.

Métricas:

- `brandplay_edge_requests_total{funcao,status}`
- `brandplay_edge_request_duration_ms_bucket{funcao,le}` (e `_sum` / `_count`)

O Prometheus e o Grafana já rodam em outra VPS. Este repositório não sobe os
dois. Exemplo de scrape, contra a API pública (o Kong não exige `apikey` nesta
rota; o token acima é a trava):

```yaml
scrape_configs:
  - job_name: brandplay-edge
    scheme: https
    metrics_path: /functions/v1/metricas
    authorization:
      credentials: <EDGE_METRICS_TOKEN>
    static_configs:
      - targets: ["db.brandplay.com.br"] # homologação: teste.db.brandplay.com.br
```

Taxa de erro no Grafana, janela de 5 minutos:

```promql
sum by (funcao) (rate(brandplay_edge_requests_total{status=~"5.."}[5m]))
/
sum by (funcao) (rate(brandplay_edge_requests_total[5m]))
```

Os logs JSON saem no stdout do container `functions`. O coletor da outra VPS
(Promtail ou equivalente) lê esse stdout; um painel no Grafana filtra
`evento="request.fim"` e `status >= 500`. Reiniciar o container zera os
contadores em memória. O histórico fica no Prometheus.

## Backup

O backup externo (ADR-0009) **não** entra no Prometheus. O central coleta só
pela API pública de cada ambiente. Os containers de backup não têm porta
publicada nem rota no Kong:

- **produção:** serviço `backup` do stack do Supabase (profile `backup`);
- **VPS de backup:** serviço `manutencao`.

O alerta, por enquanto, é o ping de "estou vivo" de cada lado:

- produção: `BACKUP_PING_URL`, chamado a cada backup bem-sucedido, e
  `BACKUP_R2_PING_URL`, a cada envio bem-sucedido da segunda cópia no R2
  (ADR-0021);
- VPS de backup, espelho do R2: `ESPELHO_PING_URL`, chamado a cada espelho
  bem-sucedido (ADR-0019);
- VPS de backup: `VERIFICACAO_PING_URL`, chamado a cada verificação
  bem-sucedida. A verificação falha quando o último backup tem mais de 26 h.
  Por isso este ping também cobre a produção fora do ar e o profile `backup`
  esquecido;
- VPS de backup: `VERIFICACAO_R2_PING_URL`, o mesmo para o repositório do R2.

Funciona com Healthchecks.io ou com o push do Uptime Kuma, configurado para
esperar um ping a cada 24 h com tolerância de 2 h. O ping só sai no sucesso:
container parado, VPS fora do ar e falha geram o mesmo alerta. **Sem essas
URLs configuradas, uma falha de backup passa em silêncio.**

Cada container grava um arquivo de status no formato texto do Prometheus, em
`/estado/metricas/metricas.prom`. Ele serve ao healthcheck, ao teste de ponta
a ponta e a quem opera
(`docker exec <container> cat /estado/metricas/metricas.prom`):

| Métrica                                                     | Onde          | Significado                                             |
| ----------------------------------------------------------- | ------------- | ------------------------------------------------------- |
| `brandplay_backup_configurado`                              | ambos         | 1 se alguma tarefa está agendada                        |
| `brandplay_backup_ultimo_sucesso_timestamp_seconds{tarefa}` | ambos         | epoch do último sucesso (sobrevive a falhas e restarts) |
| `brandplay_backup_ultimo_status{tarefa}`                    | ambos         | 1 sucesso, 0 falha na última execução                   |
| `brandplay_backup_duracao_seconds{tarefa}`                  | ambos         | duração da última execução                              |
| `brandplay_backup_banco_bytes` / `_storage_bytes`           | produção      | tamanho do dump e do Storage                            |
| `brandplay_backup_enviado_bytes{tarefa}`                    | produção      | bytes novos enviados no último backup, por destino      |
| `brandplay_backup_idade_ultimo_snapshot_seconds{origem,tarefa}` | VPS de backup | idade do último backup recebido                      |
| `brandplay_backup_linhas_ultimo_snapshot{origem,tarefa}`    | VPS de backup | total de linhas do último dump                          |

O rótulo `tarefa` vale `backup`, `retencao`, `verificacao` ou `espelho-r2`, e
`backup-r2`, `retencao-r2` e `verificacao-r2` para a segunda cópia no R2
(ADR-0021).

**Lacuna:** para levar essas séries ao Grafana, o central teria de alcançá-las.
Há dois caminhos, e nenhum foi adotado:

- publicar o status do `backup` pela rota `metricas` das Edge Functions, que
  já tem token;
- ou um exportador na VPS de backup, aberto só para o IP do monitoramento.

Com a coleta, os alertas sugeridos seriam:

```promql
# backup de produção não terminou nas últimas 26 h
time() - brandplay_backup_ultimo_sucesso_timestamp_seconds{tarefa="backup"} > 26 * 3600

# a última execução falhou
brandplay_backup_ultimo_status == 0
```
