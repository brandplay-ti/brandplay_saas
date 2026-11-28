import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sparkles } from "lucide-react";
import { AIAssistantDrawer } from "./AIAssistantDrawer";

export function AIAssistantTrigger() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        size="lg"
        // No celular (MOB-06) fica com 48px, 16px acima da BottomNav (64px + área
        // segura), e o painel reserva espaço embaixo para ele não cobrir o último
        // cartão. Com uma barra de ações fixa na página, sobe mais (index.css,
        // data-assistente-ia). Gavetas e diálogos ficam por cima (z-50).
        data-assistente-ia=""
        className="fixed bottom-6 right-6 z-40 rounded-full shadow-lg h-14 w-14 p-0 bg-gradient-to-br from-primary to-primary/80 hover:scale-105 transition max-md:h-12 max-md:w-12 max-md:bottom-[calc(5rem+env(safe-area-inset-bottom))] max-md:right-4"
        aria-label="Abrir BrandAI"
      >
        <Sparkles className="h-6 w-6" />
      </Button>
      <AIAssistantDrawer open={open} onOpenChange={setOpen} />
    </>
  );
}
