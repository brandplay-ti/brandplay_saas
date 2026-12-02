import { useState, type FormEvent } from "react";
import { AlertTriangle, CircleDollarSign, Loader2, TrendingUp } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { CurrencyInput } from "@/components/CurrencyInput";
import { StatTile } from "@/components/admin/StatTile";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/common/ResponsiveDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useArmazenamentoEvolucao, useDefinirPrecoArmazenamento } from "@/hooks/useArmazenamentoAdmin";
import { formatarTamanho } from "@/lib/armazenamento";
import { centavosDoPreco, formatarCrescimento, pontosDaEvolucao, temHistorico } from "@/lib/armazenamentoAdmin";
import { formatCents } from "@/lib/billing";
import { isoParaData } from "@/lib/mascaras";

interface Props {
  /** Nulo = a plataforma inteira. */
  orgId: string | null;
  /** Mostra o botão de definir o preço (só na tela da plataforma, e só ao superadmin). */
  editarPreco?: boolean;
}

/**
 * Crescimento no mês, custo estimado e evolução em 12 meses do armazenamento
 * (BP-54.08), a partir do histórico diário da 0057. Custo e preço só aparecem
 * ao superadmin: o banco os devolve nulos para o suporte.
 */
export function EvolucaoDoArmazenamento({ orgId, editarPreco = false }: Props) {
  const evolucao = useArmazenamentoEvolucao(orgId);
  const [precoAberto, setPrecoAberto] = useState(false);
  const e = evolucao.data;

  if (evolucao.isLoading) {
    return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Carregando evolução" />;
  }
  if (evolucao.isError || !e) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription>Não foi possível carregar a evolução do armazenamento.</AlertDescription>
      </Alert>
    );
  }

  const historico = temHistorico(e);
  const precoDefinido = e.preco_gb_mes_centavos !== null;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <StatTile
          label="Crescimento no mês"
          value={formatarCrescimento(e.crescimento_mes_bytes)}
          hint={
            e.base_do_mes && e.atual
              ? `De ${isoParaData(e.base_do_mes.dia)} a ${isoParaData(e.atual.dia)}`
              : "O histórico é gravado todo dia às 23:55"
          }
          icon={TrendingUp}
        />
        {e.custo_visivel && (
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">Custo estimado do mês</p>
                <CircleDollarSign className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums">
                {precoDefinido ? formatCents(e.custo_centavos ?? 0) : "Preço não definido"}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {precoDefinido
                    ? `${formatCents(e.preco_gb_mes_centavos)} por GB-mês × ${formatarTamanho(e.atual?.bytes ?? 0)}`
                    : "Defina o preço do GB-mês do R2 para estimar."}
                </span>
                {editarPreco && (
                  <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setPrecoAberto(true)}>
                    {precoDefinido ? "Alterar preço" : "Definir preço"}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Evolução em 12 meses</CardTitle>
          <CardDescription>Total no R2 no último dia registrado de cada mês.</CardDescription>
        </CardHeader>
        <CardContent>
          {historico ? (
            <div className="h-64" role="img" aria-label="Gráfico da evolução do armazenamento em 12 meses">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={pontosDaEvolucao(e)} margin={{ left: 8, right: 16, top: 8 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="mes"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <YAxis
                    width={72}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v: number) => formatarTamanho(v)}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--popover))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(v: number) => [formatarTamanho(v), "Total"]}
                  />
                  <Line
                    type="monotone"
                    dataKey="bytes"
                    name="Total"
                    stroke="hsl(var(--primary))"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Ainda não há histórico. O uso é gravado todo dia às 23:55 (Brasília).
            </p>
          )}
        </CardContent>
      </Card>

      {/* Montado só aberto, para o campo partir sempre do preço salvo. */}
      {editarPreco && e.custo_visivel && precoAberto && (
        <PrecoDoArmazenamentoDialog
          aberto={precoAberto}
          onAbertoChange={setPrecoAberto}
          centavosAtuais={e.preco_gb_mes_centavos}
        />
      )}
    </div>
  );
}

function PrecoDoArmazenamentoDialog({
  aberto,
  onAbertoChange,
  centavosAtuais,
}: {
  aberto: boolean;
  onAbertoChange: (v: boolean) => void;
  centavosAtuais: number | null;
}) {
  const definir = useDefinirPrecoArmazenamento();
  const [valor, setValor] = useState(centavosAtuais === null ? "" : (centavosAtuais / 100).toFixed(2));
  const [comentario, setComentario] = useState("");

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    try {
      await definir.mutateAsync({ centavos: centavosDoPreco(valor), comentario });
      toast.success("Preço do armazenamento salvo");
      onAbertoChange(false);
    } catch (err) {
      toast.error("Não foi possível salvar o preço", { description: err instanceof Error ? err.message : undefined });
    }
  }

  return (
    <ResponsiveDialog open={aberto} onOpenChange={onAbertoChange}>
      <ResponsiveDialogContent className="max-w-md">
        <form onSubmit={salvar} className="flex min-h-0 flex-1 flex-col">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Preço do armazenamento</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              Quanto a plataforma paga por GB-mês no R2. Usado só para estimar o custo; a troca fica na auditoria.
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <ResponsiveDialogBody className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="preco-gb-mes">Preço por GB-mês</Label>
              <CurrencyInput id="preco-gb-mes" value={valor} onValueChange={setValor} />
              <p className="text-xs text-muted-foreground">Deixe vazio para não estimar o custo.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="preco-comentario">Motivo (opcional)</Label>
              <Input id="preco-comentario" value={comentario} onChange={(ev) => setComentario(ev.target.value)} maxLength={500} />
            </div>
          </ResponsiveDialogBody>
          <ResponsiveDialogFooter>
            <Button type="button" variant="outline" onClick={() => onAbertoChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={definir.isPending}>
              {definir.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Salvar
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
