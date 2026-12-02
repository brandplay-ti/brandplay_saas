import { Link } from "react-router-dom";
import { AlertTriangle, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useArmazenamentoCliente, useArmazenamentoEvolucao } from "@/hooks/useArmazenamentoAdmin";
import { formatarTamanho } from "@/lib/armazenamento";
import { formatarCrescimento, ROTULO_DO_TIPO } from "@/lib/armazenamentoAdmin";
import { formatCents } from "@/lib/billing";
import { formatarNumero } from "@/lib/mascaras";

/**
 * Seção "Armazenamento" do detalhe do cliente no /admin (BP-54.03): total no
 * R2, arquivos, divisão por tipo e pendências. Só métricas (D7). Com o
 * histórico (BP-54.08), crescimento no mês e, para o superadmin, custo estimado.
 */
export function ArmazenamentoClienteCard({ orgId }: { orgId: string }) {
  const resumo = useArmazenamentoCliente(orgId);
  const evolucao = useArmazenamentoEvolucao(orgId);
  const ev = evolucao.data;
  const r = resumo.data;
  const pendencias = r ? r.pendencias.arquivos_com_erro + r.pendencias.envios_parados : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Armazenamento</CardTitle>
        <CardDescription>Arquivos no R2. Só tamanhos e contagens.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {resumo.isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Carregando armazenamento" />
        ) : resumo.isError || !r ? (
          <p className="text-sm text-muted-foreground">Não foi possível carregar o armazenamento.</p>
        ) : (
          <>
            <dl className="grid gap-3">
              <div>
                <dt className="text-xs text-muted-foreground">Total armazenado</dt>
                <dd className="text-2xl font-semibold tabular-nums">{formatarTamanho(r.total_bytes)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Arquivos</dt>
                <dd className="text-sm tabular-nums">{formatarNumero(r.arquivos)}</dd>
              </div>
              {r.por_tipo.map((t) => (
                <div key={t.tipo}>
                  <dt className="text-xs text-muted-foreground">{ROTULO_DO_TIPO[t.tipo] ?? t.tipo}</dt>
                  <dd className="text-sm tabular-nums">
                    {formatarTamanho(t.bytes)} · {formatarNumero(t.arquivos)} {t.arquivos === 1 ? "arquivo" : "arquivos"}
                  </dd>
                </div>
              ))}
              {ev?.atual && (
                <div>
                  <dt className="text-xs text-muted-foreground">Crescimento no mês</dt>
                  <dd className="text-sm tabular-nums">{formatarCrescimento(ev.crescimento_mes_bytes)}</dd>
                </div>
              )}
              {ev?.custo_visivel && ev.custo_centavos !== null && (
                <div>
                  <dt className="text-xs text-muted-foreground">Custo estimado do mês</dt>
                  <dd className="text-sm tabular-nums">{formatCents(ev.custo_centavos)}</dd>
                </div>
              )}
            </dl>
            {pendencias > 0 && (
              <p className="flex items-start gap-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {r.pendencias.arquivos_com_erro > 0 && `${formatarNumero(r.pendencias.arquivos_com_erro)} com erro`}
                  {r.pendencias.arquivos_com_erro > 0 && r.pendencias.envios_parados > 0 && " · "}
                  {r.pendencias.envios_parados > 0 &&
                    `${formatarNumero(r.pendencias.envios_parados)} ${r.pendencias.envios_parados === 1 ? "envio parado" : "envios parados"} há mais de 24 h`}
                </span>
              </p>
            )}
            <Button variant="outline" size="sm" asChild>
              <Link to={`/admin/armazenamento/${orgId}`}>
                Ver detalhes <ChevronRight className="h-4 w-4" />
              </Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
