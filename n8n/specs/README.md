# Workflows do n8n da IA do WhatsApp — mapa e runbook

n8n do **prod-2** (2.45.3, `https://n8n.2-31-55-9.sslip.io`; por dentro, `http://infra-n8n:5678`).
Hoje os fluxos `mineirao - *` são os únicos desse n8n. Credenciais começam com `mineirao-*`, webhooks com `mineirao-*`.
Cada workflow tem dois arquivos: o export em `n8n/exports/NN-nome.json` (o que roda) e a spec em `n8n/specs/NN-nome.md`
(por que roda assim). Visão geral, decisões e passo a passo para ligar: [`docs/IA.md`](../../docs/IA.md).

## Os exports são gerados, nunca editados à mão

```bash
python3 n8n/build/gera_exports.py        # n8n/build/fluxos.py + n8nlib.py → n8n/exports/*.json
```

O gerador passa todo Code node por `node --check`. Sem Node no host, a checagem roda num contêiner `node:22`
sem rede. Se um Code node não compilar, o gerador aborta.

Os ids são fixos e a CLI do n8n os mantém ao importar, então os nós "Execute Workflow" e o "Error Workflow" já
apontam certo:

| WF | Id |
|---|---|
| 01 | `mineiraoIAwf0001` |
| 03 | `mineiraoIAwf0003` |
| 10 | `mineiraoIAwf0010` |
| 11 | `mineiraoIAwf0011` |
| 13 | `mineiraoIAwf0013` |
| ERR | `mineiraoIAwfERR0` |
| credenciais | `mineiraoIAcred01` e `02` |

O token do caminho dos webhooks sai no export como `MINEIRAO_WEBHOOK_TOKEN`. Quem troca pelo `IA_WEBHOOK_TOKEN` é
o importador, no servidor. Nenhum segredo entra no JSON.

## Os workflows

| WF | Nome no n8n | Gatilho | Papel |
|---|---|---|---|
| 01 | `mineirao - 01 - entrada do whatsapp` | Webhook `POST /webhook/mineirao-whatsapp/<token>` (Evolution) e `POST /webhook/mineirao-teste/<token>` (Testar IA do painel) | Entrega o corpo à API (`/v1/ia/entrada`), que decide tudo, e dispara o 10 para cada conversa que a IA deve responder. Não salva execução |
| 10 | `mineirao - 10 - pipeline IA` | Execute Workflow (chamado pelo 01, pelo 13 e por ele mesmo) | Trava da conversa, espera o cliente terminar de digitar, lote, mídia, contexto, agente, turno com as guardas, conferência antes de enviar (reprocessa até 2 vezes), envio, concluir e recursão |
| 03 | `mineirao - 03 - atendente` | Execute Workflow (chamado pelo 10) | Agente LangChain com `consultar_cardapio` e `consultar_pedidos` (HTTP para a API); o modelo passa pelo proxy da API |
| 11 | `mineirao - 11 - envio picotado` | Execute Workflow (chamado pelo 10) | Uma mensagem por vez, com pausa proporcional ao tamanho; para se a equipe assumir no meio |
| 13 | `mineirao - 13 - vigia` | Schedule, a cada 1 min | API `/v1/ia/vigia`: pausas vencidas, travas esquecidas, estado do WhatsApp, follow-up do cardápio; conversas paradas voltam ao 10. Batimento do painel |
| ERR | `mineirao - ERR - erro do n8n` | Error Trigger (o Error Workflow de todos) | API `/v1/ia/erro`: solta a trava da execução que morreu e passa a conversa para a equipe |

Quem chama quem:

```
Evolution ─webhook→ 01 ─(sem esperar)→ 10 ──→ 03 (agente) ──→ 10 ──→ 11 (envio) ──→ 10 (concluir) ─(mensagem nova)→ 10
painel (Testar IA) ─webhook→ 01 ─→ 10 …                       Schedule → 13 ─(conversa parada)→ 10
erro em qualquer um → ERR
```

**Quem pode chamar sub-workflow:** os sub-workflows (03, 10 e 11) saem com `callerPolicy: workflowsFromAList`.
Cada um só aceita os workflows que de fato o chamam:

| Sub-workflow | Quem pode chamar |
|---|---|
| 10 | 01, 13 e o próprio 10 |
| 03 | 10 |
| 11 | 10 |

## Credenciais (o segredo nunca está no JSON)

| Credencial | Tipo | Valor | Usada por |
|---|---|---|---|
| `mineirao-api` | Header Auth | `Authorization: Bearer <API_TOKEN>` | todo nó HTTP para a API e as ferramentas do 03 |
| `mineirao-llm` | OpenAI API | chave = `API_TOKEN`; URL = `http://mineirao-web:8788/api/v1/llm` (proxy da API) | o modelo do 03 |

A chave da OpenAI (`OPENAI_API_KEY`) fica **só** no `.env` do Mineirão.

O proxy faz três coisas:
- troca `mineirao:atendente:<conversa>` pelo modelo escolhido na tela "Atendente de IA";
- confere o teto de gasto do dia antes de cada chamada;
- grava o uso real em `ia_uso`.

Por isso trocar de modelo não exige mexer no n8n.

## Rotas da API que o n8n chama (todas `POST`, com Bearer, salvo indicação)

| Rota | O que faz |
|---|---|
| `/v1/ia/entrada` | corpo do webhook da Evolution |
| `/v1/ia/travar` | `{conversa_id, execucao}` |
| `/v1/ia/espera` | `{…, iteracao}` → `{esperar, pendentes}` |
| `/v1/ia/lote` | → `{mensagens, midias}` |
| `/v1/ia/midia` | `{mensagem_id}` |
| `/v1/ia/contexto` | → `{ok, system, entrada, modelo, ritmo}` |
| `/v1/ia/turno` | `{…, saida, erro, ferramentas}` → `{acao, mensagens}` |
| `/v1/ia/pre-envio` | → `{acao: enviar \| reprocessar \| abortar}` |
| `/v1/ia/devolver` | devolve o lote para reprocessar |
| `/v1/ia/enviar` | `{…, texto, digitando_ms}` |
| `/v1/ia/concluir` | → `{pendentes}` |
| `/v1/ia/erro` | registra o erro e solta a trava |
| `/v1/ia/vigia` | rodado pelo vigia, a cada minuto |
| `GET /v1/ia/ferramentas/cardapio` | `?conversa_id&busca` |
| `GET /v1/ia/ferramentas/pedidos` | `?conversa_id&codigo` |
| `/v1/llm/chat/completions` | o proxy do modelo |

Os parâmetros que não aparecem acima são sempre `{conversa_id, execucao}`.

Regra de negócio nunca vira erro: a API devolve `{ok:false, motivo}` e o workflow segue o caminho previsto. Uma
execução vermelha no n8n é bug, e o ERR passa a conversa para a equipe.

## Importar, ativar, ligar (runbook)

Tudo pelos scripts do repositório. Os segredos ficam no `/opt/mineirao/.env` do prod-2 e nunca aparecem na tela.

```bash
deploy/prod-2/ia-n8n.sh              # importa credenciais + workflows (1ª vez pela CLI: tudo DESATIVADO)
deploy/prod-2/ia-n8n.sh --listar     # o que existe e o que está ativo
deploy/prod-2/ia-n8n.sh --ativar     # com N8N_API_KEY no .env; sem ela, pela tela do n8n (Publish), na ordem ERR, 11, 03, 10, 13, 01
deploy/prod-2/ia-webhook.sh          # a Evolution passa a entregar as mensagens ao 01 (recusa se o 01 estiver inativo)
deploy/prod-2/ia-webhook.sh --desligar
```

**Atualizar** depois de ativar: rode `ia-n8n.sh` de novo. Com fluxo ativo, ele **recusa** a CLI, porque
`n8n import:workflow` desativa tudo que importa, e atualiza pela API pública do n8n. Para isso precisa de
`N8N_API_KEY` no `.env`, criada em n8n → Settings → n8n API.

## Ensaio de ponta a ponta (antes de subir qualquer mudança nos workflows)

```bash
bash testes/n8n/roda.sh            # n8n 2.45.3 descartável + API + Evolution/OpenAI de mentira; 13 cenários
MANTER=1 bash testes/n8n/roda.sh   # deixa de pé para investigar; depois: bash testes/n8n/roda.sh --limpar
```

## Armadilhas que estes exports já respeitam

- **Corpo da Evolution:** traz a `apikey` da instância. Por isso o 01 não salva execução, nem com erro.
- **Instância da Evolution:** nenhum nó chama a Evolution. O envio e a mídia passam pela API, com a chave DA
  INSTÂNCIA. Nada de `fetchInstances`, `connect` ou `logout`.
- **Envio:** `linkPreview: false` em todo envio (sem isso, a mensagem com prévia some do aparelho na 2.4.0-rc2).
- **Webhooks:** o n8n abre o `/healthz` antes de montar as rotas dos webhooks; o ensaio espera o webhook responder.
- **Laços:** `$('Nó').last()` / `.first()` leem a última rodada (o 10 tem laços), e o `Resultado` do 11 soma todas as
  rodadas (`all(0, r)`).
- **Agente:** o 03 não tem output parser. A saída é JSON (`json_object`) e a API valida e aplica as guardas;
  resposta ilegível vira "chamar a equipe".
- **Execuções salvas:** o 13 roda a cada minuto e não salva as que deram certo.
