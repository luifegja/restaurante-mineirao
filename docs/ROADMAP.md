# Roadmap do Mineirão

Ideias combinadas que ficam para depois. Começou em 17/11/2026, a partir das mensagens do Luiz no grupo.
Quando um item sair, ele passa para o `docs/IA.md` ou o `README.md` e sai daqui.

## Clube Trem Bão (benefício por fidelidade)

**Decisão de 17/11 (Luiz):** o lançamento é **sem** o clube. Para desligar, a dona vai em Configurações → Clube Trem
Bão → desmarca "Ativo". Com o clube desligado:
- o cardápio esconde o cartão do clube;
- o pedido não ganha nem gasta carimbo;
- a IA não fala do clube.

**Depois:** a cada 10 pedidos, o 11º ganha um benefício.

O que já existe no sistema, pronto para religar:
- a contagem de carimbos por telefone (`clientes.carimbos`);
- o resgate automático no pedido em que o cliente bate a meta;
- a devolução do carimbo quando o pedido é cancelado;
- a meta e o prêmio editáveis em Configurações;
- a IA, que já recebe no prompt quantos carimbos o cliente tem, quando o clube está ligado.

O que falta:
1. **Prêmio em reais.** O Luiz falou em "valor de X reais no pedido". Hoje o prêmio é um texto (ex.: "Marmitex M por
   nossa conta") que vai como brinde no pedido. Para ser um desconto de R$ X, falta um tipo de prêmio "desconto" no
   `criarPedido` (`api/pedidos.js`), aplicado como o cupom de valor e mostrado no total.
2. **A IA responder sobre o clube.** Perguntas como "quantos pedidos eu já fiz?", "quantos faltam para o meu
   bônus?" e "quando ganho?". Precisa de:
   - uma ferramenta `consultar_clube` em `api/ia/rotas.js`, que devolve os pedidos feitos, os carimbos, quantos
     faltam e se o próximo pedido já ganha, sempre só do número que está falando;
   - uma linha no prompt dizendo quando usar a ferramenta.

   A contagem vale para pedidos feitos pelo sistema. O que foi pedido por telefone ou no balcão só conta se a equipe
   lançou no painel.
3. **Regra para pedidos antigos.** Decidir se os pedidos feitos antes de religar contam.

## Avisos da equipe

- **Chip só de avisos.** Os avisos saem pelo número do restaurante (decisão de 17/11, ciente do risco). O mais seguro
  é um número separado, numa segunda instância da Evolution. Para trocar, a instância de envio vira uma variável
  (`EVOLUTION_INSTANCE_AVISOS`) em `api/avisos.js`.
- **Resumo do dia no grupo.** Quando fechar o dia, mandar ao grupo os totais do fechamento.

## Atendente de IA

- **Retomar a pergunta que ficou sem resposta.** Quando a pausa da equipe vence, a IA volta a atender, mas não
  responde sozinha uma pergunta que o cliente fez durante a pausa e que ninguém respondeu. Ela só responde quando
  chegar a próxima mensagem.
- **Cliente acrescentar item pelo próprio cardápio.** Pela página de acompanhamento ("esqueceu algo?"), sem passar
  pela equipe. Hoje é a equipe que acrescenta, no painel, depois do pedido de alteração.

## Acompanhamento do pedido

- **Cliente confirmar que recebeu.** Pedido do Lucas no grupo (18/11/2026): na página de acompanhamento, um botão
  "recebi" para o cliente. Hoje quem marca "entregue" é a equipe, no painel.
- **Marmita G com duas vezes a mesma carne.** As duas misturas da G são caixas de marcar, então o cliente não
  escolhe, por exemplo, 2× milanesa. Se a dona quiser isso, a opção precisa de quantidade.
