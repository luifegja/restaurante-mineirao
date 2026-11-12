# WF-01 — Entrada do WhatsApp

**Export:** `n8n/exports/01-entrada-do-whatsapp.json` (`n8n/build/fluxos.py:wf01`)
**Nome no n8n:** `mineirao - 01 - entrada do whatsapp`
**Id:** `mineiraoIAwf0001`
**Paridade:** é o WF-01 do imobtrack sem Chatwoot. O que lá era `process_chatwoot_webhook()` aqui é a API
(`/api/v1/ia/entrada`).

## Propósito

Receber **toda** mensagem do número do restaurante, entrando e saindo (o que o celular manda também chega), e
entregar à API, que decide:
- é cliente → registra; se a IA deve responder, devolve a conversa em `processar`;
- é eco do que a IA (ou o aviso de pedido) mandou → ignora;
- é alguém da equipe respondendo pelo celular → registra e **pausa a IA** naquela conversa;
- grupo, status, reação, edição → ignora;
- IA desligada, modo de teste, conversa pausada ou na fila da equipe → registra sem responder.

O 01 só dispara o pipeline (WF-10), sem esperar. A Evolution recebe 200 na hora.

Segunda porta: o **Testar IA** do painel. A API grava a mensagem na conversa de teste e chama
`/webhook/mineirao-teste/<token>` com `{conversa_id}`.

## Gatilhos

| Webhook | Quem chama | Configurado por |
|---|---|---|
| `POST /webhook/mineirao-whatsapp/<IA_WEBHOOK_TOKEN>` | Evolution (`MESSAGES_UPSERT`) | `deploy/prod-2/ia-webhook.sh`, pela rede interna: `http://infra-n8n:5678/…` |
| `POST /webhook/mineirao-teste/<IA_WEBHOOK_TOKEN>` | API do Mineirão (`N8N_URL`) | o Testar IA do painel |

O token no caminho é a autenticação: a Evolution não assina webhook. Ele é trocado pelo importador e nunca fica no
repositório.

## Nós

| Nó | O que faz |
|---|---|
| `Webhook WhatsApp` | recebe; responde 200 na hora |
| `Registrar na API` | `POST /v1/ia/entrada` com o corpo inteiro; 3 tentativas |
| `Conversas a responder` | um item por id em `processar` (vazio = acaba aqui) |
| `Pipeline (WF-10)` | Execute Workflow, **sem esperar**, um por conversa |
| `Webhook Testar IA` → `Conversa de teste` → `Pipeline teste (WF-10)` | o mesmo, para a conversa de teste |

## Decisões

- **Execução não é salva, nem com erro** (`saveDataSuccessExecution` e `saveDataErrorExecution` = `none`): o corpo da
  Evolution traz a `apikey` da instância (armadilha do `infra-prod-2/STATUS.md`). O que importa fica na API
  (`ia_mensagens`, `ia_eventos`), e um erro aqui chega ao ERR, que registra.
- **Toda a decisão é na API**, não em Code node: ela é testada em SQLite e Postgres (`api/ia.test.js`). O imobtrack
  decidia em função SQL pelo mesmo motivo: regra de negócio fora do workflow.

## Verificação

`deploy/prod-2/ia-webhook.sh --ver` mostra o webhook da instância (sem o token). Uma mensagem de teste aparece em
painel → Conversas. No ensaio: `bash testes/n8n/roda.sh`, cenários "resposta simples" e "modo de teste".
