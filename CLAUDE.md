# Restaurante Mineirão — kit de marketing (L.F Consultoria e Sistemas)

> **PROJETO DESATIVADO EM 07/12/2026** (o contrato com o restaurante terminou). Tudo foi tirado do ar no prod-2:
> webhook da IA desligado, WhatsApp do restaurante deslogado da Evolution, `mineirao-web` e a stack inteira do
> prod-2 parados (`docker compose down`, volumes mantidos até o servidor ser cancelado). Cópia final do banco
> (44 pedidos, 36 clientes) só no advotrack-prod, em `/root/arquivo/mineirao-2026-12-07/` (root, 600; sem `.env`).
> Ficam com o Vítor e o Luiz, nos painéis: cancelar o servidor na Hetzner (projeto `clinitrack`), apagar o projeto
> Pages `restaurante-mineirao`, o D1 `mineirao` e o KV na Cloudflare e os registros A do domínio. Não publicar mais nada.

Restaurante de comida mineira na Enseada, Guarujá/SP (Rua Bolívia, 833 · WhatsApp 13 98191-9888 · @restaurantemineirao833).
Porta de entrada para quem chega: `README.md` e `docs/HANDOFF.md`.

## Ambientes
- **Em produção desde 10/11/2026:** o **prod-2** (Hetzner, `2.31.55.9`; infra em `/root/projetos/infra-prod-2`), Node 22 + o Postgres da infra, ao lado de n8n, Evolution e Chatwoot. Site, cardápio e painel estão todos lá: `restaurantemineirao.com.br` (site e cardápio: o cardápio foi liberado no domínio em 13/11 para a equipe testar, ainda com a faixa "demonstrativo"), `painel.` e `cardapio.` (DNS na Cloudflare, nuvem cinza). Publicar: `deploy/prod-2/publica.sh`; instalação, DNS, operação e pendências: `deploy/prod-2/LEIA-ME.md`.
- **Antes (saindo):** Cloudflare Pages, projeto `restaurante-mineirao` → https://restaurante-mineirao.pages.dev, banco D1 `mineirao`, sem o domínio desde 10/11. Fica no ar só até ser desligado; não publicar mais lá (`npm run deploy:cf`). O código ainda roda nos dois.
- Segredos só no `.env` (VPS/local; modelo em `.env.example`) e nos secrets do Pages. Nunca no git.

## Páginas (`public/`)
| Rota | O que é |
|---|---|
| `/` | site institucional animado (GSAP + ScrollTrigger via cdnjs, CSS 3D; lógica em `public/assets/site.js`). No domínio restaurantemineirao.com.br os botões levam ao cardápio desde 13/11 (`CARDAPIO_LIBERADO=1`); com o cardápio bloqueado, viram WhatsApp (regras e subdomínios `painel.`/`cardapio.` em `api/dominio.js`, usado pelo `functions/_middleware.js` e pelo `api/server.js`) |
| `/cardapio/` | cardápio online lendo a API (`/api/cardapio`), pedido gravado no sistema + confirmação no WhatsApp, etiqueta de origem (`?origem=ifood|ig|gmn|qr|site|tiktok`, `&mesa=N`) |
| `/pedido/` | acompanhamento do pedido (`?c=MN-0123&k=<token>`) — noindex |
| `/admin/` | painel da dona/equipe: pedidos, cardápio, cupons, clientes, relatórios, configurações, equipe, integrações, QR, backup — noindex |
| `/social-media/` | vitrine das peças em moldura de Instagram (lê `assets/social/manifest.json`) — noindex |
| `/apresentacao/` | proposta da agência (deck scroll-snap, modelo Dra. Ana) — noindex |
| `/design-system/` | design system "Trem Bão" vivo — noindex |
| `/contrato/` | contrato digital (preenche → PDF → gov.br), noindex. Valores: 1.259 + 29 + 50 = R$ 1.338/mês; IA R$ 387 bônus 3 meses; multa 20% antes de 3 meses |
| `/checklist/fotos/` | lista da sessão de fotos (gerada por `pecas/fotos_site.py`) — noindex |
| `/checklist/` | checklist de implantação (no Cloudflare: KV via `functions/api/tasks.js`; no Node: `GET/PUT /api/tasks` da API, tabela `config`, chave `checklist`; editar em `/checklist/#admin` com a `ADMIN_KEY`) — noindex |

## Sistema de cardápio (`api/`)
- API Hono em `api/app.js` (roda no Pages via `functions/api/[[rota]].js` e em Node via `api/server.js`). Banco: D1 `mineirao` (binding `DB`), temporário até migrar para o Postgres do servidor do cliente (`docs/MIGRACAO.md`). SQL só no subconjunto comum SQLite/Postgres, pelo adaptador `api/db.js`; esquema + migrations incrementais em `api/schema.js` (`instalar()`); coluna nova = entrada em `MIGRACOES`.
- Regras do pedido em `api/pedidos.js` (preço sempre do servidor, bairro/taxa, cupom, Clube Trem Bão com `carimbo_delta`, idempotência `idem`, token de acompanhamento), configuração em `api/config.js` (padrões no código, overrides na tabela `config`; turno que vira a meia-noite é aceito), mensagens em `api/notificar.js` (no ato só "recebido" sem texto livre; confirmação completa ao aceitar; Evolution → webhook n8n assinado → senão botão wa.me), rate limit portável em `api/limites.js` (tabela `limites`).
- Entrega por distância (`api/entrega.js`, desde 17/11/2026, regra da dona: até 5 km R$ 10, acima R$ 15): o cardápio pede o CEP → ViaCEP (rua e bairro) → OpenStreetMap/Nominatim (ponto da rua; as coordenadas de CEP da BrasilAPI caem num centro genérico e não servem) → distância em linha reta × 1,3 → faixas de `config.entrega` (painel: Configurações → Taxa de entrega por distância, com "Testar um CEP" e a localização do restaurante). Cache em `geo_cache`; o pedido refaz a conta no servidor. Sem CEP: lista de bairros (taxa do bairro) ou "meu bairro não está aqui" (`taxa_pendente`, a equipe define a taxa no Aceitar). Pedido mínimo vale só na entrega.
- Desde 18/11/2026 (pedidos do grupo): **dias de venda** por produto (`produtos.dias`, ex. `"3,6"` = quartas e sábados; vazio = todo dia; `util.js diasDe/diasTexto/vendeNoDia`): o cardápio mostra "Só qua e sáb" e o servidor recusa o pedido fora do dia (o pedido manual do painel passa). **Observação por item** (`pedido_itens.obs`, "sem macarrão") sai no painel, na comanda, no WhatsApp e no acompanhamento. **Pedir de novo** no cardápio: os 3 últimos pedidos ficam no aparelho (`mn_ultimos`) e voltam ao carrinho, conferidos contra o cardápio atual.
- Cancelamento (24/11/2026, pedido do Luiz): motivo em categoria fixa (`pedidos.cancelado_tipo`, lista `MOTIVOS_CANCELAMENTO` em `util.js` = `MOTIVOS_CANCEL` no `admin.js`, o teste confere) + detalhe livre (`cancelado_motivo`, o que o cliente lê) + `cancelado_por` e `cancelado_etapa`. Sem categoria (integração antiga), `tipoCancelamento()` classifica pelo texto; os cancelados de antes são preenchidos no boot pelo evento. Relatório e fechamento agrupam por motivo, etapa e quem; o CSV traz as quatro colunas.
- Pix antecipado (01/12/2026, Kris/Lucas, fluxo do Luiz): `loja.pix_antecipado` + chave em `loja.pix` (`config.js pixAntecipado`, mesa fica de fora). O "recebido" vira `recebido_pix` (total + instrução) e a chave sai em seguida numa mensagem só dela (`notificar.js`). A foto de comprovante marca o pedido (`nucleo.js registrarComprovante`, `pedidos.comprovante_em`, aviso `comprovante`). A equipe aceita depois de conferir, e o Aceitar avisa quando falta o comprovante. Detalhes em `docs/IA.md`.
- Fluxo de status: `novo → preparando` (Aceitar, com previsão) `→ saiu_entrega | pronto_retirada | servido → entregue`; `cancelado` de qualquer aberto; `POST .../desfazer` volta a última mudança em até 10 min. Transições em `util.js TRANSICOES`; UPDATE condicional (`AND status = ?`) devolve 409 em corrida.
- Instalação/migrations: `POST /api/setup` com header `x-key: ADMIN_KEY` (ou `SETUP_KEY`) e corpo `{email, senha, nome}`. Idempotente: roda o esquema e as migrations, só cria o dono se não houver usuário. Mesa só com QR assinado (`GET /api/admin/mesas`, HMAC com `MESA_SECRET` ou `ADMIN_KEY`).
- Secrets (`wrangler pages secret put`, valem no próximo deploy): `ADMIN_KEY` (já existe), `API_TOKEN` (já existe; IA/n8n, rotas `/api/v1/*`), `EVOLUTION_URL|KEY|INSTANCE`, `WEBHOOK_URL`, `WEBHOOK_SECRET`, `MESA_SECRET`. Local: `.dev.vars` (fora do git). Senha do painel e token em `.admin-login` (fora do git).
- Node/VPS: `api/server.js` lê o `.env`, roda `instalar()` no boot, serve `public/` e aplica os cabeçalhos de `public/_headers` (fonte única para Cloudflare e VPS). Saúde em `GET /api/saude`. Sem `DATABASE_URL` usa SQLite em `api/local.db`. `DOMINIO` liga as regras do domínio próprio (sem ele, serve tudo como o pages.dev), `CARDAPIO_LIBERADO=1` tira o bloqueio do cardápio e `CONFIAR_PROXY=1` (atrás do Caddy) usa o IP do `X-Forwarded-For` e o https do `X-Forwarded-Proto` (links do WhatsApp e QR).
- Dev: `npm run dev:node` (Node + SQLite, porta 8788) ou `npm run dev:cf` (wrangler + D1 local, porta 8811).
- Testes: `npm test` (SQLite) e `npm run test:pg` (a mesma bateria em Postgres embutido, PGlite, pelo adaptador `pg()`): os dois verdes antes de subir. SQL novo precisa passar no Postgres (ex.: `ROUND` só com `CAST(... AS NUMERIC)`; `COUNT(*)` sempre com `Number()`). Telas: `npm run e2e -- URL email senha pasta` (`testes/e2e.py`, Playwright, cria pedidos de teste).
- Migração de dados: `npm run importar -- exportacao.json` (`api/importar.js`, banco vazio, `DONO_EMAIL/DONO_SENHA`).
- Painel (`public/admin/`): `admin.js` + `admin.css` + `sw.js` (casca offline, nunca a API nem CDNs). Polling global a cada 8 s com alerta em loop (`<audio>` WAV gerado) até tocar na tela; Chart.js e qrcodejs carregados sob demanda do cdnjs. Subir o `?v=` em `index.html` e `sw.js` quando mudar o JS/CSS.
- Papéis: `dono` vê tudo; `equipe` opera pedidos, lança pedido manual e marca esgotado. Sessão por cookie `mn_sess` (renovada quando faltam < 7 dias).

## Atendente de IA do WhatsApp (`api/ia/`, `n8n/`; tudo em `docs/IA.md`)
- A regra de negócio fica na API: `api/ia/nucleo.js` (quem responde, eco da IA, equipe pelo celular pausa a IA, trava, espera, lote, vigia), `prompt.js` (o prompt, fonte única), `guardas.js` (preço barrado enquanto o cardápio for demonstrativo, links, formato), `modelo.js` (proxy OpenAI `/api/v1/llm`, uso e custo, teto diário, áudio e foto) e `rotas.js` (`/api/v1/ia/*` para o n8n; `/api/admin/ia/*` para o painel). Tabelas `ia_*`; configuração em `config.ia` (nasce desligada e em modo de teste; só muda pela tela, que guarda versão).
- O n8n do prod-2 orquestra: 6 fluxos `mineirao - *` gerados por `python3 n8n/build/gera_exports.py` (nunca editar o JSON; spec em `n8n/specs/`). O n8n só guarda o `API_TOKEN`: a chave da OpenAI e a da Evolution ficam na API.
- Mudou fluxo ou regra da IA: `npm test`, `npm run test:pg` e o ensaio `bash testes/n8n/roda.sh` (n8n 2.45.3 descartável, 14 cenários) verdes antes de subir.
- Prod-2: `deploy/prod-2/ia-n8n.sh` (importar/atualizar; `--ativar`), `ia-webhook.sh` (WhatsApp → n8n), `ia-chave.sh` (OPENAI_API_KEY). Ordem para ligar em `docs/IA.md`. Aviso à equipe: painel e, se a dona ligar, **um grupo** do WhatsApp (`api/avisos.js`, tela Avisos no WhatsApp); nunca pessoas uma a uma pelo número do restaurante (regra 9 do imobtrack).
- Alteração de pedido (17/11): motivo `alteracao_pedido` → faixa no pedido (`pedidos.alteracao`); a equipe muda endereço e acrescenta item no painel (`PUT /api/admin/pedidos/:id/endereco`, `POST .../itens`); o cliente aceito recebe a mensagem `alterado`. A equipe responde pelo painel (`POST /api/admin/ia/conversas/:id/enviar`). Pendências e ideias: `docs/ROADMAP.md`.

## Fonte única
- Tokens/componentes: `public/assets/ds.css` (o render das peças e dos vídeos também usa).
- Brasão: logo padrão do cliente (`midia/logo/padrao-cliente.jpg`, arte 3D) → `python pecas/vetorizar_logo.py` gera `public/assets/logo/brasao.svg` → `python pecas/marca.py` gera brasao.js, PNGs, avatar, favicon (coroa + RM) e og.jpg. Depois re-renderizar peças e vídeos.
- Rastreio: `public/assets/rastreio.js` (origem no localStorage, links `.js-zap`, eventos `dataLayer`).
- Regras de marca e voz: `design-system.md`.

## Fotos e vídeos do site (troca sem mexer no HTML)
- Cada lugar do site é um *slot* com nome fixo (`hero-1`, `oferta-buffet`, `prato-01…08`, `galeria-01…10`, `churrasco-video`…), configurado em `pecas/fotos_site.json` (proporção, foco, alt, briefing).
- Foto nova: salvar como `midia/fotos-site/<slot>.jpg` (ou `.mp4` para vídeo) → `python pecas/fotos_site.py` → deploy. Gera `public/assets/fotos/site/<slot>-600|1200.webp`, `public/assets/video/site/<slot>.mp4` e a lista `/checklist/fotos/`. Cache dessas pastas é de 1h (`_headers`).
- Material bruto da dona (WhatsApp 30/10): `midia/fotos-site/brutos/L*.jpg` e `midia/brutos/leticia/L*.mp4` (fora do git). Vídeos com texto queimado (L22, L24–L26) não vão para o site.
- Se mudar textos do `index.html`, conferir a lista `TEXTOS` e o mapa `MSG` (data-ev dos links `cardapio/`) em `api/dominio.js` (`npm test` confere no `index.html` de verdade).

## Pipeline das peças (mesmo método do EliteTopTeam)
1. `python pecas/fotos.py`: frames em `midia/fotos/*.jpg` → `public/assets/fotos/*.webp` (recorta legendas queimadas).
2. `python pecas/render.py [E1 C2 ...]`: `pecas/copy.json` → `pecas/out/` (estático 4:5 + 9:16; carrossel = canvas 5400px fatiado em 5).
3. `python videos/editar.py M1 M2 M3` e depois `python videos/endcard.py M1 M2 M3`: `videos/videos.json` → `videos/final/*.mp4`.
   `"legendas": "whisper"` transcreve com faster-whisper (cache em `midia/analise/`); uma lista vira texto cinético.
4. `python pecas/exportar_web.py`: JPG, reels 720p e `manifest.json` em `public/assets/social/`.
5. Publicar no Cloudflare: `npm run deploy:cf`.

Brutos (reels baixados com yt-dlp), frames e saídas intermediárias ficam fora do git (ver .gitignore). Dependências Python em `requirements.txt` (+ ffmpeg); não são necessárias na VPS.

## Regras
- Só foto/vídeo real do restaurante no site e nas peças. Nunca banco de imagem. Exceção (17/11/2026, Luiz e Vítor): no **cardápio**, onde ainda não houver foto real, pode ir foto de IA, sempre com a caixa "Foto feita por IA" marcada (selo "imagem ilustrativa"), aprovada pela dona e trocada quando a real chegar.
- Preços: os reais vêm das legendas do Instagram (2026). O cardápio online é **demonstrativo** até o restaurante validar.
- Nada de depoimento inventado. Os comentários do site são comentários reais do Instagram, sem @.
- Proposta: mensalidade de R$ 2.259 por R$ 1.259/mês, contrato mínimo de 3 meses. Cases: Elite Top Team, WFSA e Bom Beef (só entregas, sem métricas).
- Edite arquivos com acento pelo Edit/Python, nunca com PowerShell `Set-Content`. Repositório em UTF-8 com LF (`.gitattributes`, `.editorconfig`).
- Trabalho em branch + pull request para a `main`; commits em português.
