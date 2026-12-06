// Arquivo pequeno gerado no servidor gravado no R2: PDF de contrato e de
// proposta (BP-54.12, 0060) e quadro de vídeo do BrandTrack (BP-54.14, 0061).
// Vai num PUT só (sem multipart), e o tamanho gravado é o do HEAD no R2, como
// na `arquivos-r2`. O registro em `stored_files` é injetado, para o teste rodar
// sem banco nem rede.

import { urlAssinada, type ConfigS3 } from "./s3.ts";
import { erroDeLimite, type ErroDeLimite } from "./limite_plano.ts";

/** Validade das URLs que o próprio servidor usa (PUT e HEAD). */
const VALIDADE_SERVIDOR = 5 * 60;

export type RegistroDoPdf = {
  /** Cria a linha `enviando` em `stored_files` e devolve id e chave (do gatilho). */
  criar: () => Promise<{ id: string; object_key: string }>;
  /** Marca `enviado` com o tamanho lido no R2. */
  concluir: (id: string, tamanhoBytes: number) => Promise<void>;
  /** Apaga a linha (a chave vai para a fila de órfãos da 0053). */
  descartar: (id: string) => Promise<void>;
};

/** O `fetch` que a gravação usa (injetável nos testes). */
export type Buscar = (
  url: string,
  init: { method: "PUT" | "HEAD"; body?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<Response>;

export type GravacaoDoPdf = {
  cfg: ConfigS3;
  bytes: Uint8Array;
  registro: RegistroDoPdf;
  /** Tipo do arquivo. Padrão: PDF. */
  mime?: string;
  fetch?: Buscar;
};

export class FalhaNoArmazenamento extends Error {
  /** Preenchido quando o limite de armazenamento do plano recusou o arquivo (0065). */
  constructor(mensagem: string, readonly limite: ErroDeLimite | null = null) {
    super(mensagem);
  }
}

/** Grava o PDF e devolve o id do arquivo em `stored_files`. */
export async function gravarPdfNoR2(g: GravacaoDoPdf): Promise<string> {
  const buscar: Buscar = g.fetch ?? ((url, init) => fetch(url, init));
  const arquivo = await g.registro.criar();
  try {
    const put = await urlAssinada(g.cfg, {
      metodo: "PUT",
      chave: arquivo.object_key,
      expiraEmSegundos: VALIDADE_SERVIDOR,
      publica: false,
    });
    const enviado = await buscar(put, {
      method: "PUT",
      body: g.bytes,
      headers: { "Content-Type": g.mime ?? "application/pdf" },
      signal: AbortSignal.timeout(30_000),
    });
    await enviado.body?.cancel();
    if (!enviado.ok) throw new FalhaNoArmazenamento(`O armazenamento recusou o PDF (${enviado.status}).`);

    const head = await urlAssinada(g.cfg, {
      metodo: "HEAD",
      chave: arquivo.object_key,
      expiraEmSegundos: VALIDADE_SERVIDOR,
      publica: false,
    });
    const cabeca = await buscar(head, { method: "HEAD", signal: AbortSignal.timeout(30_000) });
    await cabeca.body?.cancel();
    const tamanho = Number(cabeca.headers.get("content-length"));
    if (!cabeca.ok || !Number.isSafeInteger(tamanho) || tamanho < 0) {
      throw new FalhaNoArmazenamento("O armazenamento não informou o tamanho do PDF.");
    }

    await g.registro.concluir(arquivo.id, tamanho);
    return arquivo.id;
  } catch (e) {
    await g.registro.descartar(arquivo.id).catch(() => undefined);
    throw e;
  }
}

/** O pedaço do client da service role que o registro usa. */
type Gravador = {
  from(tabela: string): {
    insert(valores: Record<string, unknown>): {
      select(colunas: string): {
        single(): PromiseLike<{ data: { id: string; object_key: string } | null; error: unknown }>;
      };
    };
    update(valores: Record<string, unknown>): {
      eq(coluna: string, valor: string): PromiseLike<{ error: unknown }>;
    };
    delete(): {
      eq(coluna: string, valor: string): PromiseLike<{ error: unknown }>;
    };
  };
};

/**
 * Registro em `stored_files` com o client da service role. Organização e
 * chave vêm do gatilho da 0056, a partir do dono.
 */
export function registroEmStoredFiles(
  servidor: Gravador,
  a: {
    area: "contratos" | "propostas" | "brandtrack";
    donoId: string;
    nome: string;
    tamanho: number;
    userId: string;
    /** Padrão: PDF. */
    mime?: string;
  },
): RegistroDoPdf {
  return {
    criar: async () => {
      const { data, error } = await servidor
        .from("stored_files")
        .insert({
          area: a.area,
          resource_id: a.donoId,
          file_name: a.nome,
          mime_type: a.mime ?? "application/pdf",
          declared_size_bytes: a.tamanho,
          status: "enviando",
          created_by: a.userId,
          object_key: "",
        })
        .select("id, object_key")
        .single();
      const limite = erroDeLimite(error);
      if (limite) throw new FalhaNoArmazenamento(limite.error, limite);
      if (error || !data) throw new FalhaNoArmazenamento("Não foi possível registrar o PDF.");
      return data;
    },
    concluir: async (id, tamanhoBytes) => {
      const { error } = await servidor
        .from("stored_files")
        .update({ status: "enviado", size_bytes: tamanhoBytes, completed_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw new FalhaNoArmazenamento("PDF gravado, mas não foi possível registrá-lo.");
    },
    descartar: async (id) => {
      await servidor.from("stored_files").delete().eq("id", id);
    },
  };
}

/** Nome do PDF para download: `<prefixo>-aaaa-mm-dd.pdf`. */
export function nomeDoPdf(prefixo: "contrato" | "proposta", agora = new Date()): string {
  return `${prefixo}-${agora.toISOString().slice(0, 10)}.pdf`;
}
