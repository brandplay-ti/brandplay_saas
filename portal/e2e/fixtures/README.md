# Arquivos de teste dos E2E

## `jogo-curto.mp4`

Vídeo do E2E `envio-de-midia.spec.ts` (BP-7.06, BP-7.08), processado no
navegador. É sintético, não é material de cliente: H.264 640x360 a 30 fps,
6 s, azul liso até 3 s e o padrão de teste do ffmpeg depois (uma troca de
cena), com um tom de 440 Hz mono em AAC. Tem cerca de 100 KB.

Para gerar de novo:

```bash
ffmpeg -y -f lavfi -i "color=c=0x1d4ed8:s=640x360:r=30:d=3" \
  -f lavfi -i "testsrc2=s=640x360:r=30:d=3" \
  -f lavfi -i "sine=f=440:d=6:sample_rate=48000" \
  -filter_complex "[0:v][1:v]concat=n=2:v=1[v]" -map "[v]" -map 2:a \
  -c:v libx264 -preset veryslow -crf 34 -pix_fmt yuv420p -profile:v main \
  -c:a aac -b:a 32k -ac 1 -movflags +faststart -metadata title= \
  e2e/fixtures/jogo-curto.mp4
```
