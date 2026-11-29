import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { MoreVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { clicavel, FOCO_CLICAVEL } from "@/lib/clicavel";
import { cn } from "@/lib/utils";

/**
 * Papel da coluna no cartão do celular:
 * - `titulo`: a linha principal do cartão (uma coluna só);
 * - `status`: no canto do cartão, ao lado do título;
 * - `meta`: linhas de metadado embaixo do título (até `maxMetas`);
 * - `rodape`: controles da linha (select, botões, links) embaixo do cartão,
 *   em largura total, fora da área que abre o item;
 * - `oculta`: só aparece na tabela do desktop.
 */
export type PapelDaColuna = "titulo" | "status" | "meta" | "rodape" | "oculta";

export interface ColunaDaLista<T> {
  id: string;
  cabecalho: ReactNode;
  celula: (item: T) => ReactNode;
  /**
   * Conteúdo no cartão do celular, quando difere da célula (ex.: juntar duas
   * colunas). `null` ou `""` esconde o metadado naquele cartão.
   */
  celulaNoCartao?: (item: T) => ReactNode;
  /** Sem papel, a coluna vira metadado no cartão. */
  papel?: PapelDaColuna;
  /** Rótulo do metadado no cartão (ex.: "Prevista"). Sem ele, só o valor. */
  rotulo?: string;
  className?: string;
  cabecalhoClassName?: string;
}

export interface AcaoDaLista<T> {
  rotulo: string;
  icone: LucideIcon;
  onSelect: (item: T) => void;
  destrutiva?: boolean;
  /** Esconde a ação para uma linha (ex.: sem permissão para aquele item). */
  visivel?: (item: T) => boolean;
}

interface ListaResponsivaProps<T> {
  itens: T[];
  colunas: ColunaDaLista<T>[];
  chave: (item: T) => string;
  /** Clique na linha (desktop) ou no cartão (celular). */
  onAbrir?: (item: T) => void;
  acoes?: AcaoDaLista<T>[];
  /** Nome do item para os rótulos acessíveis (ex.: "entrega"). */
  nomeDoItem?: string;
  /** Quantos metadados o cartão mostra. */
  maxMetas?: number;
  /** No desktop, a tabela vem num Card. Sem moldura, para quem já está dentro de um. */
  moldura?: boolean;
  className?: string;
}

/**
 * Tabela no desktop, um cartão por linha no celular (MOB-04,
 * plano-versao-mobile.md). A mesma descrição de colunas e ações alimenta os
 * dois modos, então o cartão tem as mesmas ações da tabela. Decide por
 * `useIsMobile`, para montar uma árvore só.
 */
export function ListaResponsiva<T>({
  itens,
  colunas,
  chave,
  onAbrir,
  acoes = [],
  nomeDoItem = "item",
  maxMetas = 3,
  moldura = true,
  className,
}: ListaResponsivaProps<T>) {
  const isMobile = useIsMobile();
  const noCartao = (c: ColunaDaLista<T>, item: T) => (c.celulaNoCartao ?? c.celula)(item);
  const acoesDe = (item: T) => acoes.filter((a) => !a.visivel || a.visivel(item));

  if (isMobile) {
    const titulo = colunas.find((c) => c.papel === "titulo") ?? colunas[0];
    const status = colunas.find((c) => c.papel === "status");
    const metas = colunas.filter((c) => (c.papel ?? "meta") === "meta" && c !== titulo).slice(0, maxMetas);
    const rodapes = colunas.filter((c) => c.papel === "rodape");

    return (
      <ul className={cn("space-y-2", className)}>
        {itens.map((item) => {
          const disponiveis = acoesDe(item);
          // Metadado vazio (null, "" ou false) não ocupa linha no cartão.
          const preenchidas = metas
            .map((m) => ({ coluna: m, valor: noCartao(m, item) }))
            .filter(({ valor }) => valor !== null && valor !== undefined && valor !== false && valor !== "");
          const conteudo = (
            <>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 text-sm font-medium leading-snug">{noCartao(titulo, item)}</div>
                {status && <div className="shrink-0">{noCartao(status, item)}</div>}
              </div>
              {preenchidas.length > 0 && (
                <dl className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                  {preenchidas.map(({ coluna: m, valor }) => (
                    <div key={m.id} className="flex min-w-0 gap-1">
                      {m.rotulo && <dt className="shrink-0">{m.rotulo}:</dt>}
                      <dd className="min-w-0 truncate">{valor}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          );
          return (
            <li key={chave(item)}>
              <Card className="relative">
                {onAbrir ? (
                  <div
                    className={cn("rounded-lg p-3", disponiveis.length > 0 && "pr-12", FOCO_CLICAVEL)}
                    {...clicavel(() => onAbrir(item))}
                  >
                    {conteudo}
                  </div>
                ) : (
                  <div className={cn("p-3", disponiveis.length > 0 && "pr-12")}>{conteudo}</div>
                )}
                {rodapes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
                    {rodapes.map((c) => (
                      <div key={c.id} className="min-w-0">
                        {noCartao(c, item)}
                      </div>
                    ))}
                  </div>
                )}
                {disponiveis.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="absolute right-0.5 top-0.5"
                        aria-label={`Ações de ${nomeDoItem}`}
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {disponiveis.map((a) => (
                        <DropdownMenuItem
                          key={a.rotulo}
                          onSelect={() => a.onSelect(item)}
                          className={cn(a.destrutiva && "text-destructive focus:text-destructive")}
                        >
                          <a.icone className="mr-2 h-4 w-4" aria-hidden /> {a.rotulo}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <Moldura className={className} ativa={moldura}>
      <Table>
        <TableHeader>
          <TableRow>
            {colunas.map((c) => (
              <TableHead key={c.id} className={c.cabecalhoClassName}>
                {c.cabecalho}
              </TableHead>
            ))}
            {acoes.length > 0 && <TableHead className="text-right">Ações</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {itens.map((item) => (
            <TableRow
              key={chave(item)}
              className={cn(onAbrir && "cursor-pointer", onAbrir && FOCO_CLICAVEL)}
              {...(onAbrir ? clicavel(() => onAbrir(item), { linha: true }) : {})}
            >
              {colunas.map((c) => (
                <TableCell key={c.id} className={c.className}>
                  {c.celula(item)}
                </TableCell>
              ))}
              {acoes.length > 0 && (
                <TableCell className="whitespace-nowrap text-right">
                  {acoesDe(item).map((a) => (
                    <Button
                      key={a.rotulo}
                      variant="ghost"
                      size="sm"
                      className={cn(a.destrutiva && "text-destructive hover:text-destructive")}
                      onClick={(e) => {
                        e.stopPropagation();
                        a.onSelect(item);
                      }}
                      aria-label={`${a.rotulo} ${nomeDoItem}`}
                    >
                      <a.icone className="h-4 w-4" />
                    </Button>
                  ))}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Moldura>
  );
}

function Moldura({ ativa, className, children }: { ativa: boolean; className?: string; children: ReactNode }) {
  return ativa ? (
    <Card className={cn("overflow-x-auto", className)}>{children}</Card>
  ) : (
    <div className={cn("overflow-x-auto", className)}>{children}</div>
  );
}
