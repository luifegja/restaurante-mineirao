# Handoff: Mineirão para a VPS

Para o Vitor (e para o Claude Code que for trabalhar com ele). Estado em 10/11/2026.

> **Atualização 10/11 (Vítor):** a VPS é o **prod-2** (Hetzner, `2.31.55.9`) e site, cardápio e painel vão
> todos para lá. O passo a passo concreto (instalação, publicação, DNS) está em
> [deploy/prod-2/LEIA-ME.md](../deploy/prod-2/LEIA-ME.md). Os dois pontos de atenção do checklist e da regra
> do domínio já estão resolvidos no código (ver abaixo). Homologação no ar desde 10/11 em
> https://mineirao.2-31-55-9.sslip.io (cardápio de exemplo; login de teste em `/opt/mineirao/ACESSOS.txt`).
> **Domínio virado para o prod-2 no mesmo dia** (DNS na Cloudflare, nuvem cinza): o site sai de lá e o painel
> fica em https://painel.restaurantemineirao.com.br. Pendências em `deploy/prod-2/LEIA-ME.md`.

## O que existe e onde está no ar

| Peça | Situação |
|---|---|
| Site institucional animado | No ar em restaurantemineirao.com.br (Cloudflare Pages). Fotos reais da dona; slots trocáveis (`pecas/fotos_site.py`) |
| Cardápio online + pedido | No ar em restaurante-mineirao.pages.dev/cardapio/. **Demonstrativo**: itens e preços ainda não validados pela dona |
| Painel da dona (`/admin/`) | No ar no pages.dev. Pedidos em tempo real com alerta sonoro, cardápio, cupons, clientes, relatórios, fechamento do dia, pedido de balcão, modo cozinha, QR das mesas, backup |
| API v1 para IA/n8n | No ar, com `API_TOKEN` configurado no Cloudflare |
| WhatsApp automático (Evolution) | **Ainda não ligado.** Sem ele, o cliente recebe o botão "Confirmar no WhatsApp" com a mensagem pronta |
| Banco | Cloudflare D1. Dados atuais: só o cardápio demonstrativo e a conta da agência; nenhum pedido real ainda |
| Páginas internas | Proposta, contrato, checklist de implantação, design system, vitrine das peças (todas noindex) |

O domínio próprio mostra só o site: `functions/_middleware.js` bloqueia cardápio/painel/API lá e troca os botões "ver cardápio" por WhatsApp. Isso continua até a dona validar os preços.

## O que o Luiz te passa fora do git (canal seguro, nunca no repositório)

- Senha do painel (conta `lfca.consultor@gmail.com`, papel dona) e o `API_TOKEN`: arquivo `.admin-login` dele.
- `ADMIN_KEY` (instalação/migrations e checklist): arquivo `.admin-key` dele. Use a **mesma** na VPS: ela assina os QR das mesas enquanto não houver `MESA_SECRET`.
- Acesso ao Cloudflare (conta onde estão o Pages `restaurante-mineirao`, o D1 `mineirao`, o KV do checklist e o DNS do domínio).
- Registro.br do domínio `restaurantemineirao.com.br` (nameservers hoje apontam para o Cloudflare).

## Primeiros passos sugeridos

1. Clonar, `npm ci`, `cp .env.example .env`, `npm run dev:node`, rodar o `/api/setup` local (README) e abrir `/admin/`.
2. `npm test` e `npm run test:pg` verdes na sua máquina.
3. Na VPS, seguir [MIGRACAO.md](MIGRACAO.md) passos 1 e 2 num subdomínio de homologação. **Não validei `docker build` nem `docker compose` aqui (a máquina do Luiz não tem Docker)**: o primeiro build na VPS é a validação; o `server.js` e a API já foram testados em Node com SQLite e com Postgres (PGlite). *Validado em 10/11 (Vítor): imagem montada e testada num Postgres 17 de verdade, com setup, pedido, subdomínios, exportar → importar e checklist.*
4. Ligar a Evolution na homologação e testar o fluxo: pedido → "recebido" → aceitar → confirmação com previsão.
5. Só então importar os dados reais e virar o DNS (MIGRACAO.md passos 3 a 5).

## Pontos de atenção na migração

- **Checklist de implantação (`/checklist/`)** usa o KV do Cloudflare (`functions/api/tasks.js`), não a API Hono. *Resolvido:* no Node a API responde `GET/PUT /api/tasks` (tabela `config`, chave `checklist`, vai junto no backup). Copie o JSON atual com `GET https://restaurante-mineirao.pages.dev/api/tasks` antes de desligar o Pages.
- **Regra "domínio mostra só o site"** vive no middleware do Cloudflare. *Resolvido:* as regras foram para `api/dominio.js`, usado pelo middleware e pelo `server.js` (ligado por `DOMINIO` no `.env`), junto com os subdomínios `painel.` e `cardapio.`.
- **QR das mesas** são assinados com `MESA_SECRET` (ou `ADMIN_KEY`). Mesma chave na VPS, e atualizar a URL base no painel (*Configurações → Link do cardápio nos QR codes*) antes de imprimir.
- **Cabeçalhos de segurança** (CSP do painel etc.) saem do próprio app lendo `public/_headers`. Se o proxy acrescentar outra CSP, ela soma e pode quebrar o painel.
- **Sessões**: cookie `mn_sess`, `Secure` fora de localhost. Atrás de proxy HTTPS está ok.

## Pendências do projeto (do lado do cliente/negócio)

- Dona validar itens e preços do cardápio e depois desmarcar a faixa "demonstrativo" (*Configurações → Loja*). O cardápio já está liberado no domínio desde 13/11/2026, para a equipe testar (`CARDAPIO_LIBERADO=1` no prod-2).
- Ligar a Evolution (chip exclusivo do atendimento) e definir as mensagens.
- GA4/GTM e Meta Pixel (os eventos já vão para o `dataLayer`; o painel tem CSP, então liberar os domínios em `public/_headers`).
- Atendente de IA: construída aqui em 12/11/2026 (branch `ia-whatsapp`): fluxos do n8n, telas no painel e regras na API. Como funciona, como ligar e o que falta: [docs/IA.md](IA.md).
- Sessão de fotos para os slots ainda com foto fraca (lista em `/checklist/fotos/`).
- Verificação do domínio na Meta: metatag já publicada na página inicial.

## Como trabalhar no repositório

- Branch por tarefa e pull request para a `main`. `npm test` e `npm run test:pg` antes do PR.
- Mudou coluna/tabela? Entrada nova em `MIGRACOES` (`api/schema.js`); nunca editar migração já aplicada.
- Mudou `admin.js`/`admin.css`? Subir o `?v=` em `public/admin/index.html` e o nome do cache em `public/admin/sw.js`.
- O Cloudflare continua publicando por `npm run deploy:cf` até a virada (precisa de login no wrangler da conta do Cloudflare).
- Histórico do git foi reescrito em 10/11/2026 para tirar arquivos de outro cliente. Se alguém tiver um clone anterior, apague e clone de novo.
