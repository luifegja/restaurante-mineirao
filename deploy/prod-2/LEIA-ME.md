# Mineirão no prod-2

> **PROJETO DESATIVADO EM 07/12/2026** (o contrato com o restaurante terminou). Tudo foi tirado do ar no prod-2:
> webhook da IA desligado, WhatsApp do restaurante deslogado da Evolution, `mineirao-web` e a stack inteira do
> prod-2 parados (`docker compose down`, volumes mantidos até o servidor ser cancelado). Cópia final do banco
> (44 pedidos, 36 clientes) só no advotrack-prod, em `/root/arquivo/mineirao-2026-12-07/` (root, 600; sem `.env`).
> Ficam com o Vítor e o Luiz, nos painéis: cancelar o servidor na Hetzner (projeto `clinitrack`), apagar o projeto
> Pages `restaurante-mineirao`, o D1 `mineirao` e o KV na Cloudflare e os registros A do domínio. Não publicar mais nada.

O Mineirão inteiro (site, cardápio, painel e API) roda no **prod-2** (Hetzner, `2.31.55.9`), ao lado
da infra descrita em `/root/projetos/infra-prod-2` (Postgres, n8n, Evolution, Chatwoot e Caddy).
Um contêiner só, `mineirao-web`, na rede Docker `infra`.

**Estado (10/11/2026):** homologação no ar em https://mineirao.2-31-55-9.sslip.io, com o cardápio de
exemplo do código (é ele que a dona vai validar e editar: não há dados a migrar do Cloudflare) e um
login de teste (papel dona) em `/opt/mineirao/ACESSOS.txt` no prod-2
(`ssh prod-2 cat /opt/mineirao/ACESSOS.txt`, no seu terminal). Checklist copiado do Cloudflare.
**Domínio no ar no prod-2 desde 10/11/2026** (ver "Domínio"). **Cardápio liberado no domínio em 13/11/2026**
(`CARDAPIO_LIBERADO=1`, pedido do Vítor: o site ainda não tem tráfego e a equipe quer testar), ainda com a faixa
"demonstrativo" ligada. O dia a dia da dona é em
https://painel.restaurantemineirao.com.br, e o checklist em https://painel.restaurantemineirao.com.br/checklist/.

| O quê | Onde |
|---|---|
| Código (oficina) | este repositório: `/root/projetos/restaurante-mineirao` (Vítor, no advotrack-prod) ou `/home/luiz/projetos/restaurante-mineirao` (Luiz, no prod-2) |
| O que está no ar | `/opt/mineirao` no prod-2: `compose.yml`, `.env` e `VERSAO` (commit no ar). **Ninguém edita lá à mão** |
| Banco | papel e banco `mineirao` no `infra-postgres`, isolado dos outros bancos; entra sozinho no backup diário da infra |
| Proxy | `infra-prod-2/stack/caddy/sites/mineirao.caddy` → `mineirao-web:8788` |

## Publicar uma mudança

```bash
git commit ...                    # só publica o que está commitado
deploy/prod-2/publica.sh          # constrói, envia, troca a versão e espera ficar saudável
deploy/prod-2/publica.sh --voltar # deu errado? volta para a versão anterior
```

Funciona dos dois lugares: no advotrack-prod constrói aqui e manda a imagem por SSH (`ssh prod-2`); no
próprio prod-2 constrói lá. As migrations do banco rodam sozinhas quando o contêiner sobe.
Regra entre Vítor e Luiz: publicar a `main` depois do pull request. Branch só para teste combinado.

## Primeira instalação (uma vez)

1. `deploy/prod-2/instala.sh`: cria `/opt/mineirao`, o banco `mineirao` e o `.env` com os segredos
   gerados no servidor. Rodar de novo só completa o que faltar.
2. `deploy/prod-2/publica.sh`
3. Caddy: criar `infra-prod-2/stack/caddy/sites/mineirao.caddy` e publicar com
   `infra-prod-2/scripts/envia-stack.sh`. Primeiro só o endereço provisório, que não depende de DNS:

   ```caddyfile
   mineirao.2-31-55-9.sslip.io {
   	encode zstd gzip
   	reverse_proxy mineirao-web:8788
   }
   ```

4. Dados. Em 10/11 a parte pública do Cloudflare (cardápio, preços, bairros, cupom e loja) era **idêntica**
   ao cardápio de exemplo do `/api/setup`, sem foto nenhuma, e o Luiz confirmou que não há nada a trazer:
   **não houve importação**. O banco do prod-2 nasceu do `/api/setup` e a dona edita direto no painel novo.
   Se um dia for preciso importar uma exportação,
   **com o banco vazio** (hoje ele tem o exemplo: recriar antes, com pedido explícito do Vítor, porque para o
   contêiner: `docker compose stop`, `DROP DATABASE mineirao` + `CREATE DATABASE mineirao OWNER mineirao` +
   `REVOKE CONNECT ON DATABASE mineirao FROM PUBLIC` no `infra-postgres`, `docker compose up -d`):
   - do Cloudflare: exportar no painel atual (*Mais → Backup → Exportar tudo*) e
     `docker exec -i -e DONO_EMAIL=... -e DONO_SENHA=... mineirao-web node api/importar.js /dev/stdin < arquivo.json`
   - do zero: `POST /api/setup` com `x-key: ADMIN_KEY` (cria a dona e o cardápio de exemplo)
5. Checklist de implantação: copiar o do Cloudflare
   (`curl -s https://restaurante-mineirao.pages.dev/api/tasks`) e gravar com `PUT /api/tasks` e `x-key: ADMIN_KEY`.

A `ADMIN_KEY` e as outras chaves ficam só em `/opt/mineirao/.env`. Para usar uma, leia no servidor
(`ssh prod-2 grep ADMIN_KEY /opt/mineirao/.env`) e rode no seu terminal. Não cole em chat.

## Domínio

**No ar desde 10/11/2026.** O DNS continua na Cloudflare (conta do Luiz), só como DNS: quatro registros
**A** para `2.31.55.9` com a nuvem **cinza** ("Somente DNS"), TTL automático (300 s): `@`, `www`, `cardapio`
e `painel`. Os dois TXT de "domínio sem e-mail" (`v=spf1 -all` e `_dmarc` `p=reject`) ficaram como estavam.
Certificados do Let's Encrypt emitidos e renovados pelo Caddy (`infra-prod-2/stack/caddy/sites/mineirao.caddy`).

Como foi a virada, para repetir se um dia mudar de servidor:
1. Conferir antes que a página do domínio no servidor novo é igual à que está no ar (HTML e cada arquivo
   que ela usa). Foi assim que apareceu o bug do HTML cortado em 10/11, antes de afetar alguém.
2. Trocar os registros na Cloudflare (nuvem cinza).
3. Esperar o IP novo no autoritativo e nos públicos
   (`dig +short A restaurantemineirao.com.br @alice.ns.cloudflare.com`, `@1.1.1.1`, `@8.8.8.8`) **antes** de
   pôr os nomes no Caddy, senão o Let's Encrypt gasta tentativas.
4. Nomes no `mineirao.caddy` → `infra-prod-2/scripts/envia-stack.sh` → conferir o certificado de cada nome.
5. Painel → *Configurações → Link do cardápio nos QR codes*. Gravado:
   `https://cardapio.restaurantemineirao.com.br/cardapio/`. Termina em `/cardapio/` porque é o formato que o
   `linkAcompanhar` (`api/notificar.js`) entende.
6. Deixar o Cloudflare Pages no ar um ou dois dias e então desligar (o Luiz faz: tirar os domínios
   personalizados do projeto e desativar o projeto `restaurante-mineirao`).

Para sair de vez da Cloudflare (opcional): no Registro.br, trocar os servidores DNS para os do Registro.br
e recriar lá os mesmos quatro A e os dois TXT. Ninguém percebe, porque os registros são os mesmos.
Se um dia quiser o CDN da Cloudflare na frente (nuvem laranja), precisa do SSL em "Full (strict)" e cuidado
com a renovação do certificado do Caddy: testar antes.

O que cada endereço mostra (regras em `api/dominio.js`, ligadas pelo `DOMINIO` do `.env`):

| Endereço | Enquanto o cardápio é demonstrativo | Com `CARDAPIO_LIBERADO=1` |
|---|---|---|
| `restaurantemineirao.com.br` | só o site; botões do cardápio viram WhatsApp | site, cardápio e acompanhamento do pedido; `/admin` leva ao `painel.` |
| `www.` | redireciona para o domínio sem www | igual |
| `painel.` | abre o painel (`/admin/`); dá para ver o cardápio em `painel.…/cardapio/`. Única casa das páginas internas (checklist, social-media, apresentação, contrato, design-system) | igual |
| `cardapio.` | redireciona para o site (menos `/pedido/`) | abre o cardápio, mantendo `?origem=` e `&mesa=`; só cardápio e pedido |
| endereço provisório (sslip.io) | tudo, como o pages.dev | igual |

Liberar o cardápio: `CARDAPIO_LIBERADO=1` no `/opt/mineirao/.env` e `cd /opt/mineirao && docker compose up -d`
(com pedido explícito do Vítor: recria o contêiner). **Feito em 13/11/2026.** Bloquear de novo: o mesmo com `0`.

O público nunca vê as páginas internas: no domínio e no `cardapio.`, `/apresentacao/`, `/contrato/`, `/checklist/`,
`/social-media/` e `/design-system/` voltam para a home, e `/admin` leva ao `painel.`. Elas abrem só no `painel.` e
no endereço provisório. Até 13/11/2026 (cardápio liberado, antes desta regra) o domínio servia tudo, como o pages.dev.

## Pendências

- **Contas reais:** criar a dona e o Luiz em *Equipe* e depois apagar o login de teste (e o `ACESSOS.txt`).
- **Cardápio validado:** liberado no domínio em 13/11 para testes, mas os itens e preços ainda são de exemplo.
  Quando a dona validar, desmarcar a faixa "demonstrativo" (*Configurações → Loja*). Pedido feito agora entra no
  painel como pedido de verdade. A IA só fala preço depois que a faixa sair.
- **Link de acompanhamento pelo endereço do cliente:** resolvido na branch `ia-whatsapp` (12/11). O
  `linkAcompanhar` prefere o `url_cardapio` (o `cardapio.`, que serve `/pedido/` mesmo antes de liberar o
  cardápio). Vale quando for publicada.
- **Atendente de IA do WhatsApp:** pronta na branch `ia-whatsapp`, sem publicar. Ligar na ordem de
  [`docs/IA.md`](../../docs/IA.md#como-ligar-passo-a-passo): publicar, `ia-n8n.sh`, `ia-chave.sh`, ativar os
  fluxos, Testar IA, `ia-webhook.sh`, modo de teste, todos.
- **Desligar o Cloudflare Pages** (um ou dois dias depois de 10/11).

## WhatsApp (Evolution)

Duas coisas separadas de propósito:
- **Conectar o número** (para a atendente de IA): `deploy/prod-2/evolution.sh`, uma vez, rodado por uma pessoa
  (usa a chave global da Evolution). Ele cria a instância `mineirao` (ignora grupos, sem histórico, sem ponte
  com o Chatwoot), grava a chave DA INSTÂNCIA no `.env` e recria o contêiner. Depois o gerente entra no painel
  → *Mais → Conectar WhatsApp*, segue os passos e lê o QR com o celular do restaurante. A tela confere o estado
  real antes de pedir QR, para sozinha em 2 min e não tem "desconectar" (logout deixa a instância frágil nesta
  versão da Evolution; trocar de número é com a agência). Regras em `api/whatsapp.js`.
- **Mensagens automáticas aos clientes** (pedido recebido/aceito/saiu): continuam DESLIGADAS com
  `WHATSAPP_AUTOMATICO=0`, mesmo com o número conectado. Ligar (`1` + recriar o contêiner) só depois de
  resolver a pendência do link de acompanhamento e com o OK da dona.

Antes de mexer na sessão, ler as armadilhas da Evolution em `infra-prod-2/STATUS.md`.

## Atendente de IA (n8n)

Tudo em [`docs/IA.md`](../../docs/IA.md). Resumo dos scripts desta pasta:

| Script | O que faz |
|---|---|
| `ia-n8n.sh` | importa no n8n do prod-2 as credenciais `mineirao-api` e `mineirao-llm` (só o `API_TOKEN`) e os 6 fluxos `mineirao - *`, **desativados**; gera `IA_WEBHOOK_TOKEN` e `N8N_URL` no `.env` sem nunca sobrescrever. `--listar`, `--ativar`, `--desativar` (estes dois precisam de `N8N_API_KEY` no `.env`; sem ela, pela tela do n8n). Com fluxo ativo, recusa a CLI (ela desativaria) e atualiza pela API do n8n |
| `ia-chave.sh` | grava a `OPENAI_API_KEY` (digitada sem aparecer) e pergunta antes de recriar o contêiner; com `--n8n`, grava a `N8N_API_KEY` (ativar e atualizar fluxos pela API do n8n) |
| `ia-webhook.sh` | liga a entrega das mensagens da Evolution para o fluxo 01 (chave da instância; recusa se o 01 estiver inativo). `--ver`, `--desligar` |

Ligar o webhook não faz a IA responder ninguém: isso é a chave geral na tela *Mais → Atendente de IA*, que nasce
desligada e em modo de teste.

## Operação

| Tarefa | Comando |
|---|---|
| Versão no ar | `ssh prod-2 cat /opt/mineirao/VERSAO` |
| Saúde | `ssh prod-2 docker exec mineirao-web wget -qO- http://127.0.0.1:8788/api/saude` |
| Logs | `ssh prod-2 docker logs --tail 100 mineirao-web` |
| Banco (psql) | `ssh prod-2 docker exec -it infra-postgres psql -U postgres -d mineirao` |

Valem as regras do servidor: sem `docker compose down/stop/restart` nem reinício sem pedido explícito do Vítor.
