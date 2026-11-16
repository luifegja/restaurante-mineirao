# WF-10 — Pipeline de uma resposta

**Export:** `n8n/exports/10-pipeline-ia.json` (`n8n/build/fluxos.py:wf10`)
**Nome:** `mineirao - 10 - pipeline IA`
**Id:** `mineiraoIAwf0010`
**Paridade:** é o WF-10 do imobtrack, sem triagem/hop (aqui é um agente só) e sem espera de origem (a origem vem da
etiqueta da mensagem).

## Propósito

Tudo que não depende do modelo: trava por conversa, espera o cliente terminar de digitar, reivindica o lote, lê
áudio e foto, monta o contexto, chama o agente (WF-03), aplica as guardas (API), confere antes de enviar,
reprocessa se chegou mensagem nova, envia (WF-11), conclui e dispara de novo se ficou mensagem.

## Entrada

`{ conversa_id }`, vindo do 01, do 13 ou dele mesmo. A trava da conversa é o **id desta execução**
(`$execution.id`): o ERR acha a trava pela execução que morreu.

## Sequência

```
Travar → Conseguiu a trava? (não → Outra execução cuida)
 → Esperar o cliente ⇄ Aguardar (a API diz quantos segundos: janela desde a última mensagem, teto desde o início)
 → Tem mensagem? (não → Nada a fazer: concluir)
 → Reivindicar lote → Lote tem mensagem? → Tem mídia? → Separar mídias → Ler mídia (1 por vez) → Mídias lidas
 → Montar contexto → Contexto ok? (não: a API já concluiu: pausada, desligada, fora do teste)
 → Atendente (WF-03) → Fechar o turno (guardas + chamar a equipe na API)
 → Tipo de turno: enviar/humano → Conferir antes de enviar · silêncio → Concluir · abortar → Fim
 → Pode enviar?: enviar → Envio picotado (WF-11)
                 reprocessar → Ainda pode reprocessar? (até 2×) → Devolver o lote → Esperar o cliente
                 abortar → Fim (a API soltou a trava)
 → Concluir → Chegou mensagem nova? → De novo (WF-10, sem esperar)
```

## Nós e rotas

| Nó | Rota da API | Notas |
|---|---|---|
| `Travar` | `/v1/ia/travar` | trava vencida (10 min) pode ser tomada |
| `Esperar o cliente` | `/v1/ia/espera` | `iteracao = $runIndex`; teto de 12 voltas |
| `Aguardar` | — | Wait de 1 a 60 s (o número vem da API) |
| `Reivindicar lote` | `/v1/ia/lote` | pendentes → lote desta execução; lote vazio solta a trava |
| `Ler mídia` | `/v1/ia/midia` | baixa da Evolution e transcreve/descreve **na API**; falha vira aviso no texto |
| `Montar contexto` | `/v1/ia/contexto` | confere de novo a pausa; o prompt é montado na API |
| `Fechar o turno` | `/v1/ia/turno` | guardas (preço, link, travessão, teto de mensagens, silêncio) e "chamar a equipe" |
| `Conferir antes de enviar` | `/v1/ia/pre-envio` | equipe assumiu → aborta; mensagem nova → reprocessa |
| `Devolver o lote` | `/v1/ia/devolver` | lote volta a pendente e o ciclo recomeça a contar |
| `Envio picotado (WF-11)` | — | espera o envio terminar |
| `Concluir` | `/v1/ia/concluir` | lote respondido, trava solta, conta pendentes |

## Pontos onde a trava é solta

- `Nada a fazer`;
- lote vazio, dentro de `/lote`;
- `Contexto ok?` falso, dentro de `/contexto`;
- abortar, dentro de `/pre-envio`;
- `Concluir`;
- erro (ERR → `/v1/ia/erro`);
- trava esquecida (vigia, depois de 10 min).

## Decisões

- **Mídia lida na API, não no n8n:** o binário nunca passa pelo n8n (execução salva sem áudio nem foto), e a chave
  da Evolution e a da OpenAI ficam só na API.
- **Reprocesso no máximo 2 vezes** (`$runIndex` do IF): cliente que não para de mandar recebe resposta mesmo
  assim; o que chegar depois o `Concluir` pega na volta seguinte.
- **"Chamar a equipe" ainda manda o aviso** mesmo com mensagem nova (`/pre-envio` libera quando a conversa já está
  com a equipe): o cliente sempre sabe que vai falar com gente.
- No Testar IA (`canal teste`), a espera é curta (3 s, teto de 8 s) e o ritmo do envio é 0,2.
