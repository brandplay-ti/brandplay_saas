import { useMemo, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Library, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CurrencyInput } from "@/components/CurrencyInput";
import { NumberInput } from "@/components/NumberInput";
import { useOrganization } from "@/hooks/useOrganization";
import { chaveDoCatalogoDeAtivos, useCadastroDeAtivo, useCatalogoDeAtivos } from "@/hooks/useCadastroDeAtivo";
import {
  ativosParaAlocar,
  categoriasDeAtivo,
  lerCategoriasPersonalizadas,
  problemaDoNovoAtivo,
  type DadosDoNovoAtivo,
} from "@/lib/ativos";
import { MODULOS_DA_OPERACAO, mensagemDeErroDeGravacao } from "@/lib/permissoes";

type Modo = "novo" | "catalogo" | null;

type Props = {
  propertyId: string;
  /** Ativos já alocados a este projeto. */
  alocados: { id: string; category: string }[];
  /** Ativo novo ou do catálogo que acabou de entrar no projeto. */
  onAdicionado: (assetId: string) => void | Promise<void>;
};

const FORM_VAZIO = (categoria: string): DadosDoNovoAtivo => ({
  nome: "",
  categoria,
  valorUnitario: "",
  quantidade: "1",
});

/**
 * Dentro do diálogo da cota (BP-50): cadastra um ativo novo ou traz um do
 * catálogo para o projeto sem perder a cota em preenchimento. Fotos,
 * exclusividade e importação ficam na tela Ativos ("Gerenciar ativos").
 *
 * Fica dentro do <form> da cota, então nada aqui é <form> nem submit.
 */
export function AdicionarAtivoNaCota({ propertyId, alocados, onAdicionado }: Props) {
  const queryClient = useQueryClient();
  const { orgId } = useOrganization();
  const { criarAtivo, alocarAtivo } = useCadastroDeAtivo();
  const [modo, setModo] = useState<Modo>(null);
  const catalogo = useCatalogoDeAtivos(modo !== null);

  const categorias = useMemo(
    () =>
      categoriasDeAtivo(lerCategoriasPersonalizadas(), [
        ...alocados.map((a) => a.category),
        ...(catalogo.data ?? []).map((a) => a.category),
      ]),
    [alocados, catalogo.data],
  );
  const [form, setForm] = useState<DadosDoNovoAtivo>(() => FORM_VAZIO(categorias[0]));
  const [busca, setBusca] = useState("");
  const [gravando, setGravando] = useState<string | null>(null);

  const idsAlocados = useMemo(() => new Set(alocados.map((a) => a.id)), [alocados]);
  const disponiveis = useMemo(
    () => ativosParaAlocar(catalogo.data ?? [], idsAlocados, busca),
    [catalogo.data, idsAlocados, busca],
  );

  const alternar = (proximo: Exclude<Modo, null>) => {
    setModo((atual) => (atual === proximo ? null : proximo));
    setBusca("");
    setForm(FORM_VAZIO(categorias[0]));
  };

  const atualizarCatalogo = () => queryClient.invalidateQueries({ queryKey: chaveDoCatalogoDeAtivos(orgId) });

  const criar = async () => {
    const problema = problemaDoNovoAtivo(form);
    if (problema) return toast.error(problema);
    setGravando("novo");
    try {
      const { ativo, erroDeAlocacao } = await criarAtivo(
        {
          name: form.nome,
          category: form.categoria,
          unit_value: form.valorUnitario === "" ? 0 : Number(form.valorUnitario),
          quantity: Number(form.quantidade),
        },
        propertyId,
      );
      await atualizarCatalogo();
      if (erroDeAlocacao) {
        toast.error("Ativo criado, mas fora do projeto", {
          description: mensagemDeErroDeGravacao(
            erroDeAlocacao,
            MODULOS_DA_OPERACAO,
            "Não foi possível alocar o ativo. Tente trazê-lo pelo catálogo.",
          ),
        });
        return;
      }
      await onAdicionado(ativo.id);
      toast.success("Ativo criado e incluído na cota");
      setForm(FORM_VAZIO(form.categoria));
      setModo(null);
    } catch (e) {
      toast.error("Erro", { description: mensagemDeErroDeGravacao(e, MODULOS_DA_OPERACAO, "Falha ao criar ativo") });
    } finally {
      setGravando(null);
    }
  };

  const trazer = async (assetId: string) => {
    setGravando(assetId);
    try {
      await alocarAtivo(assetId, propertyId);
      await onAdicionado(assetId);
      toast.success("Ativo incluído no projeto e na cota");
    } catch (e) {
      toast.error("Erro", {
        description: mensagemDeErroDeGravacao(e, MODULOS_DA_OPERACAO, "Não foi possível alocar o ativo."),
      });
    } finally {
      setGravando(null);
    }
  };

  // Enter num campo daqui não pode enviar o formulário da cota.
  const segurarEnter = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    if (modo === "novo") void criar();
  };

  return (
    <div className="space-y-2" onKeyDown={segurarEnter}>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={modo === "novo" ? "secondary" : "outline"}
          className="h-8 gap-1.5"
          aria-expanded={modo === "novo"}
          onClick={() => alternar("novo")}
        >
          <Plus className="h-3.5 w-3.5" /> Novo ativo
        </Button>
        <Button
          type="button"
          size="sm"
          variant={modo === "catalogo" ? "secondary" : "outline"}
          className="h-8 gap-1.5"
          aria-expanded={modo === "catalogo"}
          onClick={() => alternar("catalogo")}
        >
          <Library className="h-3.5 w-3.5" /> Do catálogo
        </Button>
        <Button asChild type="button" size="sm" variant="link" className="h-8 gap-1 px-1">
          <Link to="/dashboard/ativos" target="_blank" rel="noopener noreferrer">
            Gerenciar ativos <ExternalLink className="h-3 w-3" aria-hidden />
            <span className="sr-only"> (abre em nova aba)</span>
          </Link>
        </Button>
      </div>

      {modo === "novo" && (
        <div className="space-y-3 rounded-md border bg-muted/30 p-3" role="group" aria-label="Novo ativo">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              O ativo entra no catálogo, é alocado a este projeto e já fica marcado na cota.
            </p>
            <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setModo(null)}>
              <X className="h-3.5 w-3.5" />
              <span className="sr-only">Fechar novo ativo</span>
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="novo-ativo-nome">Nome *</Label>
              <Input
                id="novo-ativo-nome"
                value={form.nome}
                onChange={(e) => setForm({ ...form, nome: e.target.value })}
                placeholder="Ex.: Placa de LED lateral"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="novo-ativo-categoria">Categoria *</Label>
              <Select value={form.categoria} onValueChange={(v) => setForm({ ...form, categoria: v })}>
                <SelectTrigger id="novo-ativo-categoria">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categorias.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="novo-ativo-valor">Valor unitário</Label>
              <CurrencyInput
                id="novo-ativo-valor"
                value={form.valorUnitario}
                onValueChange={(v) => setForm({ ...form, valorUnitario: v })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="novo-ativo-quantidade">Quantidade *</Label>
              <NumberInput
                id="novo-ativo-quantidade"
                min="1"
                value={form.quantidade}
                onValueChange={(v) => setForm({ ...form, quantidade: v })}
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="button" size="sm" onClick={() => void criar()} disabled={gravando !== null}>
              {gravando === "novo" && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              Criar e incluir
            </Button>
          </div>
        </div>
      )}

      {modo === "catalogo" && (
        <div className="space-y-2 rounded-md border bg-muted/30 p-3" role="group" aria-label="Ativos do catálogo">
          <div className="flex items-center gap-2">
            <Input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar no catálogo..."
              aria-label="Buscar no catálogo"
              className="h-8"
              autoFocus
            />
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => setModo(null)}>
              <X className="h-3.5 w-3.5" />
              <span className="sr-only">Fechar catálogo</span>
            </Button>
          </div>
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {catalogo.isLoading ? (
              <p className="py-3 text-center text-xs text-muted-foreground">Carregando catálogo...</p>
            ) : catalogo.isError ? (
              <p className="py-3 text-center text-xs text-destructive">Não foi possível carregar o catálogo.</p>
            ) : disponiveis.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted-foreground">
                {busca.trim()
                  ? "Nenhum ativo do catálogo para esta busca."
                  : "Todos os ativos do catálogo já estão neste projeto. Use Novo ativo."}
              </p>
            ) : (
              <ul className="space-y-1" aria-label="Ativos fora do projeto">
                {disponiveis.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 rounded p-1.5 hover:bg-muted/50">
                    <span className="min-w-0 flex-1 truncate text-sm">{a.name}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {a.category}
                    </Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7"
                      disabled={gravando !== null}
                      onClick={() => void trazer(a.id)}
                      aria-label={`Incluir ${a.name}`}
                    >
                      {gravando === a.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Incluir"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
