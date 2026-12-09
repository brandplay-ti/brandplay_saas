# Exposição de marca nos vídeos da edição (BP-7.15)

Na aba **Material** de uma edição, o cartão **Exposição de marca** mostra, por
marca, o tempo em tela, o % da tela e o BES somados nos vídeos da edição
(RF10). Quem mede é o BrandTrack de sempre: a mesma Edge Function
`brandtrack-detect-image`, as mesmas detecções (`brandtrack_detections`) e a
mesma revisão humana em **BrandTrack → Evidências**.

## Como funciona

1. A pessoa clica em **Analisar marcas** num vídeo da edição com status
   **Pronto**, ou seja, com a versão de análise e os sinais já enviados
   (BP-7.08).
2. O navegador monta o plano de quadros e pede a estimativa. Nada é gasto
   ainda.
3. A tela mostra quantos quadros serão lidos, qual chave de IA será usada (a
   da organização ou a da plataforma BrandPlay) e o consumo estimado (RF14).
4. Quando a pessoa confirma, o navegador baixa a versão de análise (480p),
   tira cada quadro do plano e manda um por vez para a função.
5. As detecções entram como `pendente` e vão para a revisão. As rejeitadas
   saem da conta, e as corrigidas contam com o nome corrigido.

A aba precisa ficar aberta durante a análise. Se a página recarregar, a análise
parar ou der erro, **Continuar análise** retoma do primeiro quadro que faltou,
lido de `brandtrack_media.analyzed_until_seconds`. O que já foi analisado não é
lido nem pago de novo. **Analisar de novo**, ou **Recomeçar do zero**, apaga as
detecções daquele vídeo e refaz tudo.

## Suposições adotadas

São regras de negócio que não estavam escritas. Mudar qualquer uma delas é
decisão de produto.

- **Amostragem.** A análise lê um quadro a cada 10 s, o mesmo ritmo do
  BrandTrack de vídeo antigo, mais um quadro 0,5 s depois de cada troca de cena
  dos sinais. Dois quadros a menos de 2 s um do outro contam como o mesmo
  plano, e fica só o primeiro.
- **Tempo em tela.** Cada quadro vale o tempo até o próximo quadro do plano. O
  tempo em tela de uma marca é a soma dessas durações nos quadros em que ela
  aparece. É uma estimativa: entre dois quadros, supomos que nada muda. A
  função limita a duração de um quadro a 0,5–30 s.
- **% da tela.** É a média do % da tela ponderada pela duração dos quadros em
  que a marca aparece, e não a média simples das aparições.
- **BES.** É a soma do BES das aparições, com a mesma regra do painel do
  BrandTrack.
- **Patrocinador.** A marca aparece como patrocinador quando é uma marca
  esperada do BrandTrack da edição ligada a um patrocinador (**Importar
  patrocinadores** em Marcas esperadas). Na lista, os patrocinadores vêm
  primeiro.
- **Consumo estimado.** O consumo estimado é a média de custo das últimas 50
  chamadas bem-sucedidas da `brandtrack-detect-image` na organização,
  multiplicada pelos quadros. O custo é de owner e admin (`ai_usage_events`,
  0031). Para os demais papéis, e enquanto não houver histórico, a tela mostra
  só os quadros e a chave.
- **Onde fica.** O cartão aparece na edição, e no projeto sem edições, onde o
  material é o próprio jogo. No projeto raiz com edições, o material é acervo
  (BP-7.21) e o cartão não aparece.

## Limites conhecidos

- A versão de análise é 480p. Logo pequeno ou distante é mais difícil de ler
  do que no original. Se a revisão mostrar perda relevante, a saída é tirar os
  quadros de uma versão maior, com outro custo de download.
- A análise roda no navegador, um quadro por vez. Um jogo de 90 minutos tem
  cerca de 550 quadros mais as trocas de cena. A duração depende da IA, não do
  computador.
- Nenhum quadro anima enquanto a análise roda. É a lição da BP-7.06: animação
  disputa a GPU com a decodificação do vídeo.

## Onde está no código

- Banco: `0068_brandtrack_na_midia_da_edicao.sql` (`edition_media_id` e
  `analyzed_until_seconds` em `brandtrack_media`, com o gatilho de vínculo).
- Função: `supabase/functions/brandtrack-detect-image/` (ação `estimar`,
  parâmetro `duracao`) e `_shared/brandtrack_video.ts`.
- Escolha da chave sem decifrar: `chaveQueSeraUsada` em `_shared/ai/credencial.ts`.
- Tela: `portal/src/components/property/ExposicaoDeMarcaDaEdicao.tsx`,
  `portal/src/hooks/useExposicaoDeMarca.ts` e `portal/src/lib/brandtrackDoVideo.ts`.
