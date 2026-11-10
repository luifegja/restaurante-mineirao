# Mineirão no prod-2

O Mineirão inteiro (site, cardápio, painel e API) roda no **prod-2** (Hetzner, `2.31.55.9`), ao lado
da infra descrita em `/root/projetos/infra-prod-2` (Postgres, n8n, Evolution, Chatwoot e Caddy).
Um contêiner só, `mineirao-web`, na rede Docker `infra`.

**Estado (10/11/2026):** homologação no ar em https://mineirao.2-31-55-9.sslip.io, com o cardápio de
exemplo do código (é ele que a dona vai validar e editar: não há dados a migrar do Cloudflare) e um
login de teste (papel dona) em `/opt/mineirao/ACESSOS.txt` no prod-2
(`ssh prod-2 cat /opt/mineirao/ACESSOS.txt`, no seu terminal). Checklist copiado do Cloudflare.
O domínio ainda aponta para o Cloudflare.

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

## Domínio (virada do DNS)

Só depois de tudo testado no endereço provisório.

1. No Registro.br, trocar os servidores DNS para os do próprio Registro.br e criar registros **A** para
   `2.31.55.9`: `@`, `www`, `cardapio` e `painel`. Recriar os dois TXT de "domínio sem e-mail":
   `@ TXT "v=spf1 -all"` e `_dmarc TXT "v=DMARC1; p=reject;"`.
2. Esperar o DNS responder com o IP novo (`dig +short restaurantemineirao.com.br`) **antes** de pôr os
   nomes no Caddy, senão o Let's Encrypt gasta tentativas. Depois, no `mineirao.caddy`:

   ```caddyfile
   restaurantemineirao.com.br, www.restaurantemineirao.com.br, cardapio.restaurantemineirao.com.br, painel.restaurantemineirao.com.br {
   	encode zstd gzip
   	reverse_proxy mineirao-web:8788
   }
   ```

3. Painel → *Configurações → Link do cardápio nos QR codes*: `https://cardapio.restaurantemineirao.com.br/`
   antes de imprimir QR.
4. Manter o Cloudflare Pages no ar até a propagação terminar (algumas horas); depois desligar.

O que cada endereço mostra (regras em `api/dominio.js`, ligadas pelo `DOMINIO` do `.env`):

| Endereço | Enquanto o cardápio é demonstrativo | Com `CARDAPIO_LIBERADO=1` |
|---|---|---|
| `restaurantemineirao.com.br` | só o site; botões do cardápio viram WhatsApp | site completo |
| `www.` | redireciona para o domínio sem www | igual |
| `painel.` | abre o painel (`/admin/`); dá para ver o cardápio em `painel.…/cardapio/` | igual |
| `cardapio.` | redireciona para o site | abre o cardápio, mantendo `?origem=` e `&mesa=` |
| endereço provisório (sslip.io) | tudo, como o pages.dev | igual |

Liberar o cardápio: `CARDAPIO_LIBERADO=1` no `/opt/mineirao/.env` e `cd /opt/mineirao && docker compose up -d`
(com pedido explícito do Vítor: recria o contêiner).

## WhatsApp automático (Evolution)

Instância própria do Mineirão na Evolution da infra, com o chip do restaurante. No `.env`:
`EVOLUTION_URL=http://infra-evolution:8080`, `EVOLUTION_INSTANCE=<nome>` e `EVOLUTION_KEY=<apikey da instância>`
(nunca a global, que abre todas as instâncias). Antes de parear, ler as armadilhas da Evolution em
`infra-prod-2/STATUS.md`.

## Operação

| Tarefa | Comando |
|---|---|
| Versão no ar | `ssh prod-2 cat /opt/mineirao/VERSAO` |
| Saúde | `ssh prod-2 docker exec mineirao-web wget -qO- http://127.0.0.1:8788/api/saude` |
| Logs | `ssh prod-2 docker logs --tail 100 mineirao-web` |
| Banco (psql) | `ssh prod-2 docker exec -it infra-postgres psql -U postgres -d mineirao` |

Valem as regras do servidor: sem `docker compose down/stop/restart` nem reinício sem pedido explícito do Vítor.
