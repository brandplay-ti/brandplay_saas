import { ExternalLink, FileDown, Loader2, QrCode, Receipt } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ListaResponsiva } from "@/components/common/ListaResponsiva";
import type { BillingInvoice } from "@/hooks/useBilling";
import {
  formatCents,
  formatDate,
  INVOICE_STATUS_LABEL,
  PAYMENT_METHOD_LABEL,
  STATUS_TONE_CLASS,
  type InvoiceStatus,
  type PaymentMethod,
  type StatusTone,
} from "@/lib/billing";

const TOM_DA_FATURA: Record<InvoiceStatus, StatusTone | null> = {
  rascunho: null,
  aberta: "warn",
  paga: "ok",
  nao_paga: "danger",
  cancelada: null,
};

interface Props {
  invoices: BillingInvoice[];
  loading: boolean;
  /** Fatura cujo pagamento por Pix está sendo preparado. */
  pendingPixInvoiceId: string | null;
  onPayPix: (invoiceId: string) => void;
}

export const InvoicesTable = ({ invoices, loading, pendingPixInvoiceId, onPayPix }: Props) => (
  <Card>
    <CardHeader>
      <CardTitle>Faturas</CardTitle>
      <CardDescription>
        Emitidas pelo Stripe a cada ciclo. Fatura em aberto pode ser paga pelo link (cartão ou boleto) ou por Pix,
        num pagamento avulso — o Pix não é recorrente.
      </CardDescription>
    </CardHeader>
    <CardContent>
      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando faturas" />
        </div>
      ) : invoices.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
          <Receipt className="h-8 w-8" />
          Nenhuma fatura ainda. Elas aparecem aqui depois da primeira contratação.
        </div>
      ) : (
        // Tabela no desktop, cartões no celular (MOB-18).
        <ListaResponsiva
          moldura={false}
          nomeDoItem="fatura"
          itens={invoices}
          chave={(fatura) => fatura.id}
          colunas={[
            { id: "numero", cabecalho: "Fatura", papel: "titulo", className: "font-medium", celula: (fatura) => fatura.number ?? "—" },
            { id: "emissao", cabecalho: "Emissão", papel: "oculta", celula: (fatura) => formatDate(fatura.created_at) },
            { id: "vencimento", cabecalho: "Vencimento", rotulo: "Vence", celula: (fatura) => formatDate(fatura.due_at) },
            { id: "valor", cabecalho: "Valor", rotulo: "Valor", celula: (fatura) => formatCents(fatura.amount_cents) },
            {
              id: "forma",
              cabecalho: "Forma",
              rotulo: "Forma",
              celula: (fatura) => (fatura.payment_method ? PAYMENT_METHOD_LABEL[fatura.payment_method as PaymentMethod] : "—"),
            },
            {
              id: "status",
              cabecalho: "Status",
              papel: "status",
              celula: (fatura) => {
                const status = fatura.status as InvoiceStatus;
                const tom = TOM_DA_FATURA[status];
                return (
                  <Badge variant="outline" className={tom ? STATUS_TONE_CLASS[tom] : undefined}>
                    {INVOICE_STATUS_LABEL[status] ?? fatura.status}
                  </Badge>
                );
              },
            },
            {
              id: "documentos",
              cabecalho: "Documentos",
              cabecalhoClassName: "text-right",
              className: "text-right",
              papel: "rodape",
              celula: (fatura) => {
                const status = fatura.status as InvoiceStatus;
                return (
                  <div className="flex justify-end gap-1">
                    {status === "aberta" && (
                      <Button variant="ghost" size="sm" disabled={pendingPixInvoiceId !== null} onClick={() => onPayPix(fatura.id)}>
                        {pendingPixInvoiceId === fatura.id ? <Loader2 className="animate-spin" /> : <QrCode />} Pix
                      </Button>
                    )}
                    {fatura.hosted_invoice_url && (
                      <Button asChild variant="ghost" size="sm">
                        <a href={fatura.hosted_invoice_url} target="_blank" rel="noopener noreferrer">
                          <ExternalLink /> {status === "aberta" ? "Pagar" : "Ver"}
                        </a>
                      </Button>
                    )}
                    {fatura.invoice_pdf_url && (
                      <Button asChild variant="ghost" size="sm">
                        <a href={fatura.invoice_pdf_url} target="_blank" rel="noopener noreferrer" aria-label="Baixar PDF da fatura">
                          <FileDown /> PDF
                        </a>
                      </Button>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
      )}
    </CardContent>
  </Card>
);
