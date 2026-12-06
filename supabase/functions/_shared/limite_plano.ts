// Erro dos gatilhos de limite do plano (0024, 0065): `hint = limite_plano:<recurso>`
// e o plano sugerido em `details`. As Edge Functions devolvem esses campos no
// corpo (status 409), e a tela os lê com `parsePlanLimitError`
// (`portal/src/lib/billing.ts`), em vez de um 500 genérico.

export type ErroDeLimite = { error: string; hint: string; details: string | null };

/** Erro do PostgREST (ou do Postgres) que veio de um gatilho de limite; senão null. */
export function erroDeLimite(erro: unknown): ErroDeLimite | null {
  if (!erro || typeof erro !== "object") return null;
  const { hint, message, details } = erro as { hint?: unknown; message?: unknown; details?: unknown };
  if (typeof hint !== "string" || !hint.startsWith("limite_plano:")) return null;
  return {
    error: typeof message === "string" && message.trim() ? message.trim() : "Limite do plano atingido.",
    hint,
    details: typeof details === "string" && details.trim() ? details.trim() : null,
  };
}
