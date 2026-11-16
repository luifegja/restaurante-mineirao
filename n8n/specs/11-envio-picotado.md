# WF-11 — Envio picotado

**Export:** `n8n/exports/11-envio-picotado.json` (`n8n/build/fluxos.py:wf11`)
**Nome:** `mineirao - 11 - envio picotado`
**Id:** `mineiraoIAwf0011`
**Paridade:** é o WF-11 do imobtrack, sem mídia nem disjuntor: a IA do restaurante não manda arquivo.

## Entrada

`{ conversa_id, execucao, mensagens: [...], ritmo }`. O `ritmo` vale 1 no WhatsApp e 0,2 no Testar IA.

## Nós

| Nó | O que faz |
|---|---|
| `Bolhas` | uma por mensagem (no máximo 6). Pausa = tamanho × 45 ms, entre 1,5 s (1ª) ou 2,5 s e 6 s, × ritmo; metade vira Wait, metade vira o "digitando…" da Evolution (`delay`) |
| `Uma por vez` | Split in Batches 3 |
| `Pausa entre mensagens` | Wait |
| `Enviar` | `POST /v1/ia/enviar`: a API grava a mensagem **antes** de mandar (o eco não pausa a IA) e manda pela Evolution com `linkPreview: false` e a chave da instância. No teste, só grava |
| `Parar?` | a API recusou porque a equipe assumiu no meio, a IA foi desligada ou a trava se perdeu → o laço para |
| `Resultado` | soma enviadas e falhas de **todas** as rodadas (`$('Enviar').all(0, r)`) |

## Decisões

- **O envio é da API, não um nó HTTP para a Evolution:** o n8n nunca guarda a chave da Evolution, e gravar antes de
  enviar fecha a corrida do eco: o webhook do "fromMe" pode chegar antes da resposta do envio.
- Falha de uma mensagem (Evolution fora) não para as outras. Vira `ia.envio_falhou` nos eventos e "não saiu" na
  conversa do painel.
