// Testes da conferência de acesso da ia-chave-propria (BP-7.19), com um
// cliente Supabase simulado: nada de rede nem banco.

import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { ErroDeNegocio } from "../_shared/ai/gestao_de_chave.ts";
import { conferirAcesso } from "./index.ts";

const ORG = "a7000000-0000-4000-8000-000000000001";
const USUARIO = "7a000000-0000-4000-8000-00000000000a";

/** Cliente com o token do usuário: devolve o vínculo e as organizações bloqueadas. */
function clienteFalso(vinculo: { role: string } | null, bloqueadas: string[] = []) {
  const filtros: [string, unknown][] = [];
  const consulta = {
    select: () => consulta,
    eq: (coluna: string, valor: unknown) => {
      filtros.push([coluna, valor]);
      return consulta;
    },
    maybeSingle: () => Promise.resolve({ data: vinculo, error: null }),
  };
  const cliente = {
    from: () => consulta,
    rpc: () => Promise.resolve({ data: bloqueadas, error: null }),
  } as unknown as SupabaseClient;
  return { cliente, filtros };
}

Deno.test("conferirAcesso — owner e admin ativos da organização passam", async () => {
  for (const role of ["owner", "admin"]) {
    const { cliente, filtros } = clienteFalso({ role });
    await conferirAcesso(cliente, USUARIO, ORG);
    // O vínculo é procurado pelo usuário do token e pela organização pedida, só ativo.
    assertEquals(filtros, [
      ["organization_id", ORG],
      ["user_id", USUARIO],
      ["status", "ativo"],
    ]);
  }
});

Deno.test("conferirAcesso — outros papéis e quem não é membro recebem 403", async () => {
  for (const vinculo of [{ role: "comercial" }, { role: "financeiro" }, { role: "operacional" }, null]) {
    const { cliente } = clienteFalso(vinculo);
    const erro = await assertRejects(() => conferirAcesso(cliente, USUARIO, ORG), ErroDeNegocio);
    assertEquals(erro.status, 403);
    assertEquals(erro.code, "sem_permissao");
  }
});

Deno.test("conferirAcesso — organização bloqueada pela cobrança recebe 403", async () => {
  const { cliente } = clienteFalso({ role: "owner" }, [ORG]);
  const erro = await assertRejects(() => conferirAcesso(cliente, USUARIO, ORG), ErroDeNegocio);
  assertEquals(erro.status, 403);
  assertEquals(erro.code, "cobranca_bloqueada");
});
