# Restaurante Mineirão — kit de marketing (L.F Consultoria e Sistemas)

Restaurante de comida mineira na Enseada, Guarujá/SP (Rua Bolívia, 833 · WhatsApp 13 98191-9888 · @restaurantemineirao833).
Deploy: Cloudflare Pages, projeto `restaurante-mineirao` → https://restaurante-mineirao.pages.dev

> A pasta `mateus-paes/` é outro cliente (Mateus Paes, consórcio Ademicon), hospedado aqui temporariamente, com CLAUDE.md e deploy próprios. Não mistura com o Mineirão.

## Páginas (`public/`)
| Rota | O que é |
|---|---|
| `/` | site institucional animado (GSAP + ScrollTrigger via cdnjs, CSS 3D; lógica em `public/assets/site.js`). No domínio restaurantemineirao.com.br só ele fica no ar (`functions/_middleware.js`) |
| `/cardapio/` | cardápio online → pedido no WhatsApp com etiqueta de origem (`?origem=ifood|ig|gmn|qr|site|tiktok`) |
| `/social-media/` | vitrine das peças em moldura de Instagram (lê `assets/social/manifest.json`) — noindex |
| `/apresentacao/` | proposta da agência (deck scroll-snap, modelo Dra. Ana) — noindex |
| `/design-system/` | design system "Trem Bão" vivo — noindex |
| `/contrato/` | contrato digital (preenche → PDF → gov.br), noindex. Valores: 1.259 + 29 + 50 = R$ 1.338/mês; IA R$ 387 bônus 3 meses; multa 20% antes de 3 meses |
| `/checklist/fotos/` | lista da sessão de fotos (gerada por `pecas/fotos_site.py`) — noindex |
| `/checklist/` | checklist de implantação (KV via `functions/api/tasks.js`; editar em `/checklist/#admin` com a chave de `.admin-key`, fora do git) — noindex |

## Fonte única
- Tokens/componentes: `public/assets/ds.css` (o render das peças e dos vídeos também usa).
- Brasão: logo padrão do cliente (`midia/logo/padrao-cliente.jpg`, arte 3D) → `python pecas/vetorizar_logo.py` gera `public/assets/logo/brasao.svg` → `python pecas/marca.py` gera brasao.js, PNGs, avatar, favicon (coroa + RM) e og.jpg. Depois re-renderizar peças e vídeos.
- Rastreio: `public/assets/rastreio.js` (origem no localStorage, links `.js-zap`, eventos `dataLayer`).
- Regras de marca e voz: `design-system.md`.

## Fotos e vídeos do site (troca sem mexer no HTML)
- Cada lugar do site é um *slot* com nome fixo (`hero-1`, `oferta-buffet`, `prato-01…08`, `galeria-01…10`, `churrasco-video`…), configurado em `pecas/fotos_site.json` (proporção, foco, alt, briefing).
- Foto nova: salvar como `midia/fotos-site/<slot>.jpg` (ou `.mp4` para vídeo) → `python pecas/fotos_site.py` → deploy. Gera `public/assets/fotos/site/<slot>-600|1200.webp`, `public/assets/video/site/<slot>.mp4` e a lista `/checklist/fotos/`. Cache dessas pastas é de 1h (`_headers`).
- Material bruto da dona (WhatsApp 30/10): `midia/fotos-site/brutos/L*.jpg` e `midia/brutos/leticia/L*.mp4` (fora do git). Vídeos com texto queimado (L22, L24–L26) não vão para o site.
- Se mudar textos do `index.html`, conferir a lista `TEXTOS` e o mapa `MSG` (data-ev dos links `cardapio/`) em `functions/_middleware.js`.

## Pipeline das peças (mesmo método do EliteTopTeam)
1. `python pecas/fotos.py`: frames em `midia/fotos/*.jpg` → `public/assets/fotos/*.webp` (recorta legendas queimadas).
2. `python pecas/render.py [E1 C2 ...]`: `pecas/copy.json` → `pecas/out/` (estático 4:5 + 9:16; carrossel = canvas 5400px fatiado em 5).
3. `python videos/editar.py M1 M2 M3` e depois `python videos/endcard.py M1 M2 M3`: `videos/videos.json` → `videos/final/*.mp4`.
   `"legendas": "whisper"` transcreve com faster-whisper (cache em `midia/analise/`); uma lista vira texto cinético.
4. `python pecas/exportar_web.py`: JPG, reels 720p e `manifest.json` em `public/assets/social/`.
5. Deploy (wrangler v4; o @latest não aceita mais `pages`): `npx wrangler@4 pages deploy public --project-name restaurante-mineirao --branch main --commit-dirty=true`.

Brutos (reels baixados com yt-dlp), frames e saídas intermediárias ficam fora do git (ver .gitignore).

## Regras
- Só foto/vídeo real do restaurante. Nunca banco de imagem ou IA de comida.
- Preços: os reais vêm das legendas do Instagram (2026). O cardápio online é **demonstrativo** até o restaurante validar.
- Nada de depoimento inventado. Os comentários do site são comentários reais do Instagram, sem @.
- Proposta: mensalidade de R$ 2.259 por R$ 1.259/mês, contrato mínimo de 3 meses. Cases: Elite Top Team, WFSA e Bom Beef (só entregas, sem métricas).
- Edite arquivos com acento pelo Edit/Python, nunca com PowerShell `Set-Content`.
