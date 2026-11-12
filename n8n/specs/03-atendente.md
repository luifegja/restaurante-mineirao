# WF-03 — Atendente (agente com ferramentas)

**Export:** `n8n/exports/03-atendente.json` (`n8n/build/fluxos.py:wf03`)
**Nome:** `mineirao - 03 - atendente`
**Id:** `mineiraoIAwf0003`
**Paridade:** é o WF-03 do imobtrack, enxuto: um agente só, sem efeitos estruturados. A ficha e as etapas que lá
eram efeitos aqui não existem; o "chamar a equipe" é a ação do JSON, aplicada pela API.

## Entrada e saída

**Entrada:** `{ conversa_id, execucao, system, entrada, modelo, max_tokens }`.
- `system` e `entrada` vêm prontos de `/v1/ia/contexto` (`api/ia/prompt.js`).
- `modelo` é `mineirao:atendente:<conversa>`.

**Saída:** `{ saida, ferramentas }`, ou `{ saida: null, erro, ferramentas: [] }` quando o agente falha.

## Nós

| Nó | Tipo | O que faz |
|---|---|---|
| `Atendente` | LangChain Agent 3 | `text` = entrada; `systemMessage` = system; `maxIterations` 6; `returnIntermediateSteps`; 2 tentativas; erro pela saída de erro |
| `Modelo (mineirao-llm)` | lmChatOpenAi 1.3 | credencial `mineirao-llm` (proxy da API); `responseFormat: json_object`; `responsesApiEnabled: false` |
| `consultar_cardapio` | HTTP Request Tool 4.3 | `GET /v1/ia/ferramentas/cardapio?conversa_id&busca` |
| `consultar_pedidos` | HTTP Request Tool 4.3 | `GET /v1/ia/ferramentas/pedidos?conversa_id&codigo` |
| `Resumo do turno` | Code | `{saida: output, ferramentas: [{nome, entrada}]}` (o painel mostra o que a IA consultou) |
| `Erro do agente` | Code | `{saida: null, erro}`: a API transforma em "chamar a equipe", com o motivo |

O que as ferramentas devolvem:
- **`consultar_cardapio`**: descrição, tamanhos, opções e esgotados. Preço só com o cardápio validado.
- **`consultar_pedidos`**: só os pedidos do número desta conversa. Código de outro número volta "não achei".

## Contrato de saída (o prompt pede; a API garante)

```json
{"acao": "responder | aguardar | chamar_humano", "mensagens": ["..."], "motivo": null, "resumo": null}
```

- **responder:** 1 a `max_bolhas` mensagens.
- **aguardar:** sem resposta (só um "ok"/"obrigado"). Com `?` no lote, a API não aceita o silêncio.
- **chamar_humano:** 1 aviso ao cliente, mais `motivo` e `resumo` para a equipe.
  - Motivos: `pediu_pessoa`, `reclamacao`, `problema_pedido`, `cancelamento`, `pagamento`, `comprovante`,
    `encomenda`, `reserva`, `alergia`, `pedido`, `preco`, `outro`.

## Decisões

- **Sem output parser:** o modelo responde em `json_object` e a API lê e valida (`api/ia/guardas.js`). Formato
  quebrado ou ação desconhecida viram "chamar a equipe". Menos peças no n8n, e a regra fica testada no
  `npm test`.
- **Ferramentas por HTTP para a API**, não Postgres Tool: o Mineirão tem backend, e a API é quem filtra (só o que é
  desta conversa, preço só liberado).
- **Erro do modelo** (sem chave, teto do dia, OpenAI fora) não derruba a execução: sai pela saída de erro, e o
  cliente recebe o aviso de que a equipe vai responder.
