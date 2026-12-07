# ADR Index

- 0001 Sair do Lovable Cloud
- 0002 Modelo de tenant (organização + RLS, multi-org por usuário)
- 0003 IA via Anthropic API
- 0004 Schema reconstruído por inferência de types.ts
- 0005 Reconciliar o schema reconstruído com o schema real do Lovable
- 0006 Padrão de infraestrutura da VPS (Dockploy + monorepo do central-check)
- 0007 Cobrança por organização com Stripe (teste grátis, limites no banco)
- 0008 Superadmin da plataforma (papel em tabela própria, leitura mínima, auditoria)
- 0009 Backup externo diário com restic em VPS separada (append-only, restauração conferida no CI)
- 0010 IA multi-fornecedor com chave por organização (substitui 0003)
- 0011 Relatório de resultados em landing page (blocos, dados vivos, `report-view`)
- 0012 Equipes de trabalho e escopo por projeto (sub-escopo dentro da organização)
- 0013 Tipo de cliente: agência e marca (módulo `vendas`, teto por tipo no banco)
- 0014 Rotinas agendadas no banco com `pg_cron` (retenção dos logs de falha)
- 0015 Mídia da edição no Cloudflare R2, por URL pré-assinada (`midia-r2`)
- 0016 Chave de IA própria cadastrada pelo cliente (`ia-chave-propria`; revisa a 0010)
- 0017 Cloudflare R2 como armazenamento único de arquivos (revisa a 0015; Supabase Storage descontinuado)
- 0018 Arquivos públicos servidos do R2 por URL pré-assinada (media kit e relatório; bucket sempre privado)
- 0019 Backup do Cloudflare R2 por espelho na VPS de backup (chave só leitura, versões por 90 dias; complementa a 0009)
- 0020 Nomes do armazenamento no /admin só com sessão de suporte, cada leitura auditada (revisa o escopo da 0008)
- 0021 Segunda cópia do backup do banco no Cloudflare R2 (repositório restic próprio, trava de 30 dias sem o índice; complementa a 0009)
- 0022 Números das redes sociais no cadastro (YouTube pela API oficial, Instagram e Facebook por app da Meta, TikTok manual)

Use `NNNN-titulo-curto.md`. Status possíveis: Proposed, Accepted, Superseded,
Deprecated. Não apague decisões históricas; supersede-as com uma ADR nova que
referencia a anterior.
