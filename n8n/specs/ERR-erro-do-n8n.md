# WF-ERR — Erro do n8n

**Export:** `n8n/exports/ERR-erro-do-n8n.json` (`n8n/build/fluxos.py:wferr`)
**Nome:** `mineirao - ERR - erro do n8n`
**Id:** `mineiraoIAwfERR0`
**Paridade:** é o WF-ERR do imobtrack, mais o passo de chamar a equipe.

## Propósito

Todo workflow `mineirao - *` tem este como Error Workflow. Quando uma execução morre, o Error Trigger recebe só os
metadados: workflow, id da execução, último nó e mensagem. O ERR chama `POST /v1/ia/erro`, e a API:

1. acha a conversa cuja **trava é o id desta execução**;
2. marca o lote como `erro` e solta a trava;
3. passa a conversa para a equipe (`estado = humano`, motivo `falha_tecnica`). Ela aparece na fila do painel, com
   som, e o painel avisa que foi falha técnica, não decisão do atendimento;
4. grava `n8n.erro` (workflow, nó, mensagem), que aparece nos Eventos e conta nos "erros nas últimas 24 h".

## Nós

`Em caso de erro` (Error Trigger) → `Registrar erro e soltar trava` (HTTP, 3 tentativas).

## Decisões

- **Sem nova tentativa automática:** num restaurante, cliente sem resposta é pior que cliente atendido por gente.
  A conversa vai para a equipe na hora, sem esperar o cliente mandar outra mensagem. O imobtrack aceitava "um turno
  sem resposta".
- O cliente não recebe mensagem automática do ERR: se o erro foi no envio, mandar de novo poderia duplicar.
