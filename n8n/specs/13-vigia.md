# WF-13 — Vigia (a cada minuto)

**Export:** `n8n/exports/13-vigia.json` (`n8n/build/fluxos.py:wf13`)
**Nome:** `mineirao - 13 - vigia`
**Id:** `mineiraoIAwf0013`
**Paridade:** é o WF-13 do imobtrack sem religar. Aqui o vigia só espelha o estado: parear é com a tela "Conectar
WhatsApp".

## O que a API faz em `/v1/ia/vigia`

1. **Pausas vencidas:** a conversa volta para a IA (`ia.retomada`, "a pausa venceu").
2. **Travas esquecidas:** com mais de 10 min, o vigia solta a trava, marca o lote como `erro` e registra
   `ia.trava_vencida`.
3. **Mensagem parada:** pendente há mais de 90 s, sem ninguém cuidando (o disparo se perdeu). Volta em `presas`, e
   o 13 dispara o WF-10.
4. **Estado do WhatsApp:** `/instance/connectionState`, com a chave da instância, de dentro da API.
   - "Conectado" vale na hora; queda, só depois de **duas leituras seguidas**: a reconexão normal do Baileys não
     vira alarme.
   - Na mudança, grava `whatsapp.conectado` / `whatsapp.desconectado`. O painel mostra a faixa "WhatsApp
     desconectado" quando a IA está ligada.
5. **Follow-up do cardápio** (16/11): conversas que receberam o link do cardápio, ficaram `followup_min` em
   silêncio e não fizeram pedido recebem **uma** mensagem (`followupsDevidos` em `api/ia/nucleo.js`; envio pela
   própria API, marcado antes de enviar). Volta em `followups` (quantas saíram).
6. **Batimento:** grava `n8n_em`. Na Visão geral, "n8n funcionando" usa este sinal (fica ⚠️ se passar de 3 min).

## Nós

`A cada minuto` (Schedule) → `Vigiar` (`POST /v1/ia/vigia`) → `Conversas paradas` (um item por id) →
`Pipeline (WF-10)` (sem esperar).

## Decisões

- **Não salva execução que deu certo:** seriam 1.440 por dia. Erro continua salvo.
- **Nunca `connect` nem `logout`:** `connect` com sessão aberta derruba a sessão, e `logout` liga o `isDeleting` da
  2.4.0-rc2 (armadilhas do `infra-prod-2/STATUS.md`).
