import { useState } from "react";
import { AlertTriangle, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PasswordInput } from "@/components/PasswordInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useConfirm } from "@/hooks/useConfirm";
import { useOrganization } from "@/hooks/useOrganization";
import { useChavePropriaIa, useEventosDaChavePropria, useGestaoDaChavePropria } from "@/hooks/useChavePropriaIa";
import { IA_FORNECEDOR_LABEL, type IaFornecedor } from "@/lib/adminAi";
import { ACAO_DO_EVENTO, chaveEmUso, chaveParece, ESTADO_DA_CHAVE } from "@/lib/chavePropriaIa";

const FORNECEDORES: IaFornecedor[] = ["gemini", "openai", "anthropic"];

const dataHora = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";

/**
 * "Usar a minha chave" em Configurações → IA (BP-7.19, D9a, RF15). Owner/admin
 * cadastram, testam, trocam e removem a chave própria; os demais membros só
 * veem se a organização usa chave própria e de qual fornecedor. A chave
 * digitada vai só para a Edge Function e nunca volta: a tela mostra o final.
 */
export const ChavePropriaIaCard = () => {
  const { isAdmin } = useOrganization();
  const chave = useChavePropriaIa();

  if (chave.isLoading) {
    return (
      <Card>
        <CardContent className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Carregando chave de IA" />
        </CardContent>
      </Card>
    );
  }

  if (chave.isError || !chave.data) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Não foi possível carregar a chave de IA</AlertTitle>
        <AlertDescription>Tente recarregar a página.</AlertDescription>
      </Alert>
    );
  }

  const dados = chave.data;

  if (!isAdmin) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <KeyRound className="h-5 w-5" /> Chave de IA
          </CardTitle>
          <CardDescription>
            {dados.existe && dados.fornecedor
              ? `A organização usa a própria chave de IA (${IA_FORNECEDOR_LABEL[dados.fornecedor]}).`
              : "A organização usa a chave de IA da plataforma."}{" "}
            Quem gerencia é o owner ou admin.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return <GestaoDaChave />;
};

const GestaoDaChave = () => {
  const confirm = useConfirm();
  const { data: dados } = useChavePropriaIa();
  const eventos = useEventosDaChavePropria(true);
  const { testar, salvar, remover } = useGestaoDaChavePropria();
  const [fornecedor, setFornecedor] = useState<IaFornecedor>("gemini");
  const [valor, setValor] = useState("");
  const [testada, setTestada] = useState<string | null>(null);

  const emUso = chaveEmUso(dados);
  const estado = dados?.estado ? ESTADO_DA_CHAVE[dados.estado] : null;
  const ocupado = testar.isPending || salvar.isPending || remover.isPending;
  const podeEnviar = chaveParece(valor) && !ocupado;

  const limparFormulario = () => {
    setValor("");
    setTestada(null);
  };

  const aoTestar = async () => {
    try {
      const r = await testar.mutateAsync({ fornecedor, chave: valor });
      setTestada(r.final_da_chave);
      toast.success("Conexão funcionando", { description: `A chave ••••${r.final_da_chave} respondeu.` });
    } catch (e) {
      setTestada(null);
      toast.error("Teste falhou", { description: e instanceof Error ? e.message : undefined });
    }
  };

  const aoSalvar = async () => {
    if (emUso) {
      const ok = await confirm({
        title: "Trocar a chave de IA?",
        description: `A chave ••••${dados?.final_da_chave ?? ""} sai de uso e a nova passa a valer para toda a organização.`,
        confirmLabel: "Trocar chave",
      });
      if (!ok) return;
    }
    try {
      const r = await salvar.mutateAsync({ fornecedor, chave: valor });
      limparFormulario();
      toast.success(emUso ? "Chave trocada" : "Chave cadastrada", {
        description: `A organização passa a usar a chave ••••${r.final_da_chave ?? ""}.`,
      });
    } catch (e) {
      toast.error("A chave não foi salva", { description: e instanceof Error ? e.message : undefined });
    }
  };

  const aoRemover = async () => {
    const ok = await confirm({
      title: "Remover a chave de IA?",
      description: "A organização volta a usar a chave da plataforma, dentro do orçamento do plano.",
      confirmLabel: "Remover chave",
      destructive: true,
    });
    if (!ok) return;
    try {
      await remover.mutateAsync();
      toast.success("Chave removida", { description: "A organização voltou a usar a chave da plataforma." });
    } catch (e) {
      toast.error("A chave não foi removida", { description: e instanceof Error ? e.message : undefined });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <KeyRound className="h-5 w-5" /> Usar a minha chave
        </CardTitle>
        <CardDescription>
          Sem chave própria, a IA usa a chave da plataforma, dentro do orçamento do plano. Com a sua chave, o custo vai
          direto para a sua conta no fornecedor e o orçamento só gera alerta. Se a sua chave falhar, a IA para até você
          corrigi-la: ela não volta sozinha para a chave da plataforma.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {dados?.fornecedor && estado && (
          <section aria-label="Chave atual" className="space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">
                <span className="font-medium">{IA_FORNECEDOR_LABEL[dados.fornecedor]}</span>{" "}
                <span className="font-mono text-muted-foreground">••••{dados.final_da_chave}</span>
              </p>
              <StatusBadge tone={estado.tom}>{estado.rotulo}</StatusBadge>
            </div>
            <p className="text-xs text-muted-foreground">{estado.explicacao}</p>
            {emUso && dados.cadastrada_em && (
              <p className="text-xs text-muted-foreground">Cadastrada em {dataHora(dados.cadastrada_em)}.</p>
            )}
            {emUso && (
              <Button type="button" variant="outline" size="sm" onClick={() => void aoRemover()} disabled={ocupado}>
                {remover.isPending && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                Remover chave
              </Button>
            )}
          </section>
        )}

        <section aria-label={emUso ? "Trocar a chave" : "Cadastrar chave"} className="space-y-3">
          <p className="text-sm font-medium">{emUso ? "Trocar a chave" : "Cadastrar chave"}</p>
          <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="chave-ia-fornecedor">Fornecedor</Label>
              <Select
                value={fornecedor}
                onValueChange={(v) => {
                  setFornecedor(v as IaFornecedor);
                  setTestada(null);
                }}
              >
                <SelectTrigger id="chave-ia-fornecedor">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FORNECEDORES.map((f) => (
                    <SelectItem key={f} value={f}>
                      {IA_FORNECEDOR_LABEL[f]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="chave-ia-valor">Chave de API</Label>
              <PasswordInput
                id="chave-ia-valor"
                value={valor}
                onChange={(e) => {
                  setValor(e.target.value);
                  setTestada(null);
                }}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="Cole a chave do fornecedor"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            A chave é testada no fornecedor antes de ser salva e fica guardada cifrada. Depois disso, só o final dela
            aparece aqui. Os modelos são os padrão do fornecedor.
          </p>
          {testada && (
            <p className="flex items-center gap-1.5 text-xs text-success-strong">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> A chave ••••{testada} respondeu ao teste.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void aoTestar()} disabled={!podeEnviar}>
              {testar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Testar conexão
            </Button>
            <Button type="button" onClick={() => void aoSalvar()} disabled={!podeEnviar}>
              {salvar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {emUso ? "Trocar chave" : "Salvar chave"}
            </Button>
          </div>
        </section>

        {eventos.data && eventos.data.length > 0 && (
          <section aria-label="Histórico da chave" className="space-y-2">
            <p className="text-sm font-medium">Histórico</p>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {eventos.data.map((ev) => (
                <li key={ev.id}>
                  {dataHora(ev.created_at)} · {ACAO_DO_EVENTO[ev.action]} · {IA_FORNECEDOR_LABEL[ev.provider]} ••••
                  {ev.key_hint}
                  {ev.previous_key_hint ? ` (no lugar de ••••${ev.previous_key_hint})` : ""}
                </li>
              ))}
            </ul>
          </section>
        )}
      </CardContent>
    </Card>
  );
};
