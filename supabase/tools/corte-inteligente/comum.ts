// Apoio das ferramentas do spike de corte inteligente (BP-7.11): pastas de
// saída, leitura do `.env` local e chamadas ao ffmpeg. Nada aqui roda em
// homologação nem produção.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PASTA = path.dirname(fileURLToPath(import.meta.url));
export const RAIZ = path.resolve(PASTA, "../../..");
export const SAIDA = path.join(PASTA, "saida");

/** Pasta de trabalho de um vídeo: `saida/<nome do arquivo sem extensão>`. */
export function pastaDoVideo(nomeOuCaminho: string): string {
  const base = path.basename(nomeOuCaminho).replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_") || "video";
  const pasta = path.join(SAIDA, base);
  mkdirSync(pasta, { recursive: true });
  return pasta;
}

/** Variáveis do ambiente, completadas pelo `docker/supabase/.env` (como o `avaliar-ia`). */
export function lerAmbiente(): Record<string, string> {
  const mapa: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  const arquivo = path.join(RAIZ, "docker/supabase/.env");
  if (!existsSync(arquivo)) return mapa;
  for (const linha of readFileSync(arquivo, "utf8").split(/\r?\n/)) {
    const t = linha.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 1) continue;
    const k = t.slice(0, i).trim();
    if (!mapa[k]) mapa[k] = t.slice(i + 1).trim();
  }
  return mapa;
}

export function lerJson<T>(arquivo: string): T {
  return JSON.parse(readFileSync(arquivo, "utf8")) as T;
}

export function gravarJson(arquivo: string, dados: unknown) {
  writeFileSync(arquivo, JSON.stringify(dados, null, 2) + "\n");
}

/** Roda um programa e devolve a saída padrão inteira. */
export function rodar(programa: string, args: string[]): Promise<Buffer> {
  return new Promise((ok, falha) => {
    const p = spawn(programa, args, { stdio: ["ignore", "pipe", "pipe"] });
    const partes: Buffer[] = [];
    let erro = "";
    p.stdout.on("data", (b: Buffer) => partes.push(b));
    p.stderr.on("data", (b: Buffer) => (erro = (erro + b.toString()).slice(-4000)));
    p.on("error", falha);
    p.on("close", (codigo) => (codigo === 0 ? ok(Buffer.concat(partes)) : falha(new Error(`${programa} saiu com ${codigo}: ${erro}`))));
  });
}

/** Roda um programa entregando a saída em blocos de tamanho fixo (quadros crus). */
export function emBlocos(programa: string, args: string[], tamanho: number, aoBloco: (b: Buffer) => void): Promise<void> {
  return new Promise((ok, falha) => {
    const p = spawn(programa, args, { stdio: ["ignore", "pipe", "pipe"] });
    let resto = Buffer.alloc(0);
    let erro = "";
    p.stdout.on("data", (b: Buffer) => {
      resto = resto.length ? Buffer.concat([resto, b]) : b;
      while (resto.length >= tamanho) {
        aoBloco(resto.subarray(0, tamanho));
        resto = resto.subarray(tamanho);
      }
    });
    p.stderr.on("data", (b: Buffer) => (erro = (erro + b.toString()).slice(-4000)));
    p.on("error", falha);
    p.on("close", (codigo) => {
      if (codigo !== 0) return falha(new Error(`${programa} saiu com ${codigo}: ${erro}`));
      if (resto.length > 0) aoBloco(resto);
      ok();
    });
  });
}

export interface Sonda {
  duracao: number;
  largura: number;
  altura: number;
  temAudio: boolean;
}

/** Duração e tamanho de exibição (com a rotação do arquivo) pelo ffprobe. */
export async function sondar(arquivo: string): Promise<Sonda> {
  const saida = await rodar("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", arquivo]);
  const dados = JSON.parse(saida.toString()) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      side_data_list?: Array<{ rotation?: number }>;
      tags?: { rotate?: string };
    }>;
  };
  const video = dados.streams?.find((s) => s.codec_type === "video");
  if (!video?.width || !video.height) throw new Error("O arquivo não tem vídeo.");
  const rotacao = Math.abs(Number(video.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0));
  const deitado = rotacao % 180 === 90;
  return {
    duracao: Number(dados.format?.duration ?? 0),
    largura: deitado ? video.height : video.width,
    altura: deitado ? video.width : video.height,
    temAudio: !!dados.streams?.some((s) => s.codec_type === "audio"),
  };
}

export function segundosParaTexto(s: number): string {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const r = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
