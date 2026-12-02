# Atendente de IA do WhatsApp — como funciona

Para o Vítor e o Luiz. Escrito em 12/11/2026, na branch `ia-whatsapp`.

## Em uma frase

Uma atendente virtual responde os clientes no WhatsApp do restaurante, o número 13 98191-9888, que já está
conectado. Ela tira dúvidas, ajuda a escolher, dá notícia de pedido e **chama alguém da equipe** quando precisa;
nesse caso o painel toca, como num pedido novo. Quando alguém da equipe responde pelo celular, ela fica quieta
naquela conversa.

## Estado (16/11/2026)

| Parte | Situação |
|---|---|
| Código (API, telas, fluxos do n8n) | na `main` e **publicado** no prod-2 desde 16/11 |
| Testes | baterias verdes (49 no SQLite, 40 no Postgres) e ensaio de ponta a ponta num n8n de verdade (14 cenários) |
| n8n do prod-2 | os 6 fluxos `mineirao - *` **ativos** |
| Chave da OpenAI | gravada (por enquanto a do Vítor e a do Luiz; depois, uma conta do restaurante) |
| WhatsApp → n8n (webhook da Evolution) | **ligado** |
| Chave geral da IA (painel) | **ligada em modo de teste**: só os telefones da lista recebem resposta |
| Mensagens automáticas de pedido (`WHATSAPP_AUTOMATICO`) | **ligadas** em 16/11: "recebemos seu pedido" e, quando a equipe aceita, a confirmação com o total |
| Follow-up do cardápio | **ligado** em 16/11 (20 min) |

O passo a passo de [Como ligar](#como-ligar-passo-a-passo) foi seguido até o passo 8. Falta o 9 (ligar para
todos), quando os testes estiverem bons.

## Novidades de 17/11/2026 (pedidos do Luiz no grupo)

**Alteração de pedido** (endereço errado, item a mais no meio do preparo):
- A IA tem um motivo novo para chamar a equipe, `alteracao_pedido`. Antes de chamar, ela junta o que a cozinha
  precisa: o pedido, o endereço completo ou o item com tamanho. Ela nunca diz que já mudou e não fala o valor novo.
- O pedido ganha a faixa vermelha **"✏️ Cliente pediu alteração"** no quadro e no modo cozinha, com o resumo, até
  alguém tocar em **"✓ Alteração feita"**. A conversa entra na fila "Pedem atendente", como antes.
- No pedido, a dona e a equipe têm:
  - **📍 Mudar endereço**: manter a taxa, recalcular pelo CEP ou escolher o bairro da lista. A taxa é sempre do
    servidor, e o cadastro do cliente fica com o endereço certo.
  - **➕ Acrescentar item**: o preço vem do servidor, e o item aparece com ➕ na cozinha e no cupom impresso.
  - **💬 Conversa**: abre a conversa do WhatsApp daquele cliente.
- Pedido já aceito: o cliente recebe a mensagem **"pedido alterado"** com o que mudou e o total novo. O texto é
  editável em Configurações → Mensagens. Pedido ainda "novo" não recebe essa mensagem, porque a confirmação ao
  aceitar já vai com tudo.
- Pedido que já saiu para entrega: o endereço ainda muda (é urgente, por causa do entregador), mas item a mais vira
  pedido novo.

**Conversar pelo painel:**
- Na conversa há uma caixa **"Responder ao cliente"**. A mensagem sai pelo WhatsApp do restaurante, e o painel
  mostra quem escreveu.
- Responder conta como "a equipe respondeu": a conversa sai da fila e a IA para pelo tempo dos Ajustes.
- O chat atualiza sozinho enquanto está aberto.
- Novas pausas de **15 min, 30 min e 1 h**, além das de 2, 6, 12 e 24 h e de "até devolver". Valem nos Ajustes e no
  "Assumir".
- Quando a pausa vence, a IA volta lendo as últimas 30 mensagens: o que a equipe e o cliente falaram, inclusive pelo
  celular.

**Avisos da equipe no WhatsApp** (`api/avisos.js`; tela Mais → 📣 Avisos no WhatsApp, só a dona):
- Os avisos vão para **um grupo** da equipe, criado pelo número do restaurante ou escolhido numa lista.
- Avisos: cliente pede atendente, alteração de pedido, pedido novo parado sem aceitar há N min, e a IA parou (sem
  crédito, teto do dia, erro). Pedido novo e cancelado são opcionais e começam desligados.
- O mesmo assunto em 30 min vira um aviso só. Há um teto por hora (20). Aviso com mais de 3 h é descartado.
- O aviso sai na hora, e o vigia de 1 minuto repete o que ficou na fila.
- Nasce **desligado**. A decisão está em [Decisões](#decisões-e-por-quê), item 8.

**Foto de IA no cardápio:** só com o selo "imagem ilustrativa". É uma caixa no produto, no painel.

**Clube Trem Bão:** o lançamento é sem o clube (desmarcar em Configurações). O que falta para religar com prêmio em
reais, e a IA respondendo "quantos faltam", está em [ROADMAP.md](ROADMAP.md).

## Novidades de 01/12/2026 (grupo: Lucas, Kris e Luiz)

**Pix antecipado.** A pedido do Kris, cartão e dinheiro ficam pausados e o pedido só vai para a cozinha depois do
pagamento. O fluxo foi desenhado pelo Luiz:

1. A IA manda o cardápio e o cliente faz o pedido.
2. O cliente recebe, no lugar do "recebido", a mensagem `recebido_pix`, com os itens, o total e o pedido do
   comprovante. Logo depois vai a chave Pix, numa mensagem só dela, para ficar fácil de copiar.
3. O cliente manda a foto do comprovante. A leitura de imagem já descreve comprovantes começando por
   "Comprovante de pagamento:". Com isso, `registrarComprovante` (em `nucleo.js`) marca o pedido Pix "novo" daquele
   número (`pedidos.comprovante`/`comprovante_em`, evento `comprovante`) e põe o aviso `comprovante` no grupo da equipe.
4. A equipe confere no banco e toca em **Aceitar**. O cartão do pedido mostra "⏳ Aguardando o Pix" ou
   "💠 Comprovante do Pix chegou". Aceitar sem o comprovante abre um alerta, mas não trava, porque o cliente pode ter
   mandado o comprovante por outro caminho.

Liga em Configurações → Pagamento e modos → "Pix antecipado", com a chave na seção Loja. Pedido de mesa fica de fora,
porque paga no salão. A IA recebe a chave e as regras no bloco "Pagamento por Pix (antecipado)". Ela não diz que o
pagamento foi confirmado e não chama a equipe só porque chegou um comprovante. Comprovante que não bate com o pedido,
ou que chega sem pedido, vai para a equipe (motivo `comprovante`). Comprovante em PDF ainda não é lido, porque só foto
e áudio passam pela leitura de mídia.

**Correção de 02/12 (MN-0031).** A leitura da foto trocou quem pagou e quem recebeu. A IA leu o nome do cliente
como recebedor, achou que o Pix não tinha ido para o restaurante e chamou a equipe. O cliente ficou 20 min perguntando
"deu certo?" sem resposta, mesmo depois de o pedido ter sido aceito. Agora:
- a leitura da foto copia os rótulos como estão no comprovante ("Origem", "Destino", "Pagador"...), sem deduzir;
- o nome do titular da chave fica em Configurações → Loja (`loja.pix_titular`). A IA confere o valor e se o titular
  aparece no comprovante, em qualquer posição. O evento do comprovante guarda `titular: true/false`, e o aviso ao
  grupo alerta quando o nome não aparece;
- ao Aceitar, a conversa que estava com a equipe por `comprovante` ou `pagamento` volta para a IA
  (`nucleo.js devolverAposAceite`), e a confirmação do pedido responde o cliente.

**Mídia com a conversa na equipe (02/12, MN-0033).** A cliente pagou R$ 60 e depois mandou em foto o Pix dos R$ 10 da
entrega. Como a conversa já estava com a equipe, ninguém leu a foto. Agora:
- uma foto que chega com a conversa na equipe (ou pausada) é lida quando o número tem pedido Pix "novo" nas últimas
  24 h (`rotas.js comprovanteComEquipe`). Se for comprovante, marca o pedido e avisa o grupo. A IA não responde;
- vários comprovantes do mesmo pedido somam: o pedido confere quando um deles é o total ou quando a soma dá o total
  (eventos `comprovante` com `valor` e `soma`);
- na conversa do painel, "🖼️ Ver foto" e "▶️ Ouvir" baixam a mídia da Evolution na hora
  (`GET /api/admin/ia/mensagens/:id/midia`). Nada fica guardado no servidor.

**Almoço no salão ≠ marmita.** A IA passava o preço da marmita a quem queria comer no restaurante. Agora o prompt
separa as duas coisas e manda a IA usar a base de conhecimento. O preço do self-service (R$ 44,90) entra em
Ajustes → "O que a IA sabe", pela dona ou pela equipe.

**Atendente de IA → Para melhorar.** A tela mostra por que a IA chamou a equipe (por motivo, com o resumo de cada
chamada) e quem conversou e não pediu (possível desistência, com as últimas mensagens). O botão "Copiar resumo" gera o
texto para o grupo. Serve de material para o ajuste contínuo que o Luiz pediu.

## O que foi feito

1. **Na API do Mineirão (`api/ia/`)**, a parte que decide:
   - quem é a mensagem e se a IA deve responder;
   - pausa quando a equipe responde;
   - trava por conversa;
   - espera o cliente terminar de digitar;
   - monta o que a IA lê (o prompt);
   - aplica as guardas sobre o que ela responde;
   - registra uso e custo;
   - lê áudio e foto;
   - serve de **proxy** para a OpenAI: a chave fica só no servidor.
2. **Seis fluxos no n8n (`n8n/`)**, no mesmo método do imobtrack: gerados por código, uma spec por fluxo, ids fixos.
   São eles: entrada do WhatsApp, pipeline, atendente (agente com ferramentas), envio picotado, vigia e erro.
3. **Duas telas no painel**:
   - **Conversas do WhatsApp**, para a dona e a equipe: fila de "pede atendente" com som; assumir e devolver para
     a IA.
   - **Atendente de IA**, só para a dona: ligar e desligar, modo de teste, ajustes com versões, Testar IA, uso e
     custo, eventos.
4. **Scripts do prod-2 (`deploy/prod-2/ia-*.sh`)**: importar e ativar os fluxos, ligar o webhook, gravar a chave.
5. **Ensaio (`testes/n8n/`)**: sobe nesta máquina um n8n 2.45.3 descartável, a API, e uma Evolution e uma OpenAI de
   mentira. Roda 13 situações reais e confere o que saiu.
6. **Consertos no caminho**:
   - O link de acompanhamento agora usa o endereço do cardápio. Era uma pendência antes de ligar o envio
     automático, e o `cardapio.` passou a abrir `/pedido/` mesmo antes de liberar.
   - O aviso automático de pedido entra no histórico da conversa.
   - A chave "esgotou hoje" do Cardápio não abre mais o produto: o CSP barrava um `onclick` e o toque vazava.

## Como funciona: o caminho de uma mensagem

```
Cliente manda "tem feijoada hoje?"
   │
   ▼
Evolution (prod-2) ──webhook──▶ n8n 01 ──▶ API /v1/ia/entrada ── decide quem é e se a IA responde
                                              │ grava a mensagem (Conversas do painel)
                                              ▼
                                n8n 10: trava a conversa → espera o cliente parar de digitar (12 s; no máx. 40 s)
                                        → pega o lote (as 3 mensagens picotadas viram uma pergunta só)
                                        → áudio? a API baixa e transcreve · foto? a API descreve
                                        → API monta o prompt: loja agora, cardápio e esgotados, cliente, histórico
                                              ▼
                                n8n 03: agente (modelo pelo proxy da API) ── consulta cardápio / pedidos na API
                                              ▼
                                n8n 10: API aplica as guardas (preço, link, formato) e decide:
                                        responder · ficar quieta ("obrigado") · chamar a equipe
                                        → confere antes de enviar: a equipe assumiu? chegou mensagem nova?
                                              ▼
                                n8n 11: manda uma mensagem por vez, com "digitando…", pela API → Evolution
```

Cada passo do n8n chama a API, e quem decide é a API. O n8n orquestra: webhook, esperas, laços, o agente e o
envio. Assim a regra fica testada no `npm test`, e a chave da OpenAI e a da Evolution nunca entram no n8n.

## Quem responde em cada situação

| Situação | O que acontece |
|---|---|
| Chave geral **desligada** | a mensagem fica registrada em Conversas; ninguém responde sozinho (a equipe, pelo celular, como hoje) |
| **Modo de teste** ligado | a IA só responde os telefones da lista; os outros ficam como acima |
| Alguém da **equipe responde pelo celular ou pelo painel** | a IA fica quieta naquela conversa por 6 h (ajustável: 15 min, 30 min, 1, 2, 6, 12, 24 h ou "até devolver"). Cada resposta da equipe renova o prazo. Quando volta, a IA lê o que foi conversado |
| A equipe faz um **envio em massa** pelo celular (o cardápio do dia que vai todo dia aos clientes fixos) | o mesmo texto (de 30 caracteres ou mais) em mais de uma conversa em até 3 h é envio em massa: fica no histórico e **não** pausa a IA. O primeiro destinatário chega a ser pausado, e a pausa é desfeita quando o texto aparece na segunda conversa (só se a conversa estava com a IA e ninguém escreveu depois). Se o cliente responder ao cardápio, a IA atende já sabendo o que foi mandado. Desde 18/11/2026; antes, cada envio calava a IA por 6 h com cada cliente da lista |
| Cliente quer **mudar um pedido** (endereço, item a mais) | a IA junta a mudança e chama a equipe; o pedido ganha a faixa "cliente pediu alteração" na cozinha; a equipe muda no painel e o cliente recebe "pedido alterado" com o total |
| A IA **chama a equipe** | o cliente recebe um aviso curto ("Vou chamar alguém da equipe…"); a conversa entra na fila **Pedem atendente** e o painel toca em loop até alguém tocar na tela. A IA não responde mais ali até alguém devolver |
| **Erro técnico** (n8n, OpenAI fora, teto de gasto do dia) | a conversa vai para a fila com o motivo "falha técnica" (o painel avisa que não foi decisão do atendimento). No erro do modelo, o cliente recebe o aviso de que a equipe vai responder |
| **Fora do horário** | por padrão a IA responde e diz quando abre (desligável nos Ajustes) |
| Aviso automático de pedido ("aceito", "saiu") | entra na conversa como "aviso automático"; o eco não é confundido com a equipe |
| Recebeu o link do cardápio e **sumiu sem pedir** | depois de 20 min de silêncio (ajustável), **uma** mensagem de follow-up ("Conseguiu fazer seu pedido pelo cardápio?…"). Só com a loja aberta, a conversa com a IA (não pausada, não na fila) e uma vez por link. Pedido daquele número feito depois do link cancela o follow-up |
| Telefone de teste manda **`#excluir@`** | apaga **tudo** daquele número: a conversa (mensagens, pausa, fila, link), os pedidos (com itens e histórico; o uso de cupom volta) e o cadastro (dados e carimbos do Clube). O testador recebe "🧹 Tudo apagado" com um link `?esquecer=1` que limpa o que ficou guardado no celular (nome, endereço, carrinho) e recomeça do zero. Vale mesmo com a conversa pausada. Número fora da lista de teste: nada é apagado (evento "reset negado") |
| Grupo, status, reação | ignorados |

Quando a IA chama a equipe, os motivos são:
- o cliente pediu uma pessoa;
- reclamação ou problema com pedido;
- **alteração de pedido** (endereço, acrescentar, tirar ou trocar item);
- cancelamento;
- pagamento ou comprovante;
- encomenda grande ou reserva;
- alergia;
- **pedido pronto para fechar**;
- pergunta de **preço** (enquanto o cardápio for demonstrativo);
- qualquer coisa que ela não saiba.

Em cada caso ela escreve um resumo para a equipe, que aparece na conversa.

## O que a IA sabe e o que ela nunca faz

**Ela lê do sistema a cada resposta:**
- horário e se está aberto agora;
- endereço, modos de atendimento, pagamento e tempos;
- bairros de entrega, prato do dia da semana inteira (hoje, amanhã e os outros dias; "N/A" no painel = sem prato naquele dia) e aviso do dia;
- o Clube Trem Bão;
- o cardápio inteiro, com o que **esgotou hoje**;
- os pedidos daquele número.

**A dona escreve na tela:** o jeito de falar, as regras da casa e as perguntas frequentes.

**O sistema barra, em código e não só no prompt** (lição do imobtrack: regra em prompt é pedido, não garantia):

- **Preço:** enquanto o cardápio estiver "demonstrativo", todo valor em reais que a IA escrever vira "valor a
  confirmar", e a ferramenta do cardápio nem devolve preço. Libera sozinho quando a dona desmarcar a faixa
  "demonstrativo" em Configurações.
- **Links:** só o do site e, com o cardápio liberado, o do cardápio com `?origem=zap`. Qualquer outro link sai
  da mensagem, incluindo wa.me.
- **Formato:**
  - no máximo 3 mensagens por vez (ajustável), sem travessão;
  - silêncio diante de pergunta não vale: vira "chamar a equipe";
  - resposta fora do formato também vira "chamar a equipe".
- **Link do cardápio garantido:** se a resposta fala do cardápio e não traz o link, o sistema acrescenta o link
  numa mensagem só dele, a não ser que já tenha ido nos últimos 30 minutos.
- **Promessa vira chamada:** "vou confirmar com a equipe" numa resposta comum deixaria o cliente esperando sem
  ninguém ser chamado. O sistema transforma em "chamar a equipe", com o que o cliente escreveu no resumo.
- **Pedidos de outro número:** a ferramenta só enxerga os pedidos de quem está falando.
- **Total de pedido aceito passa:** com o cardápio demonstrativo, valor nenhum sai no chat, **exceto** o total, o
  subtotal e a taxa de um pedido daquele número que a equipe já aceitou (são os mesmos da confirmação automática,
  confirmados por gente). A ferramenta `consultar_pedidos` devolve o total só desses pedidos.

**Avisos automáticos de pedido no contexto:** "recebemos seu pedido", "aceito (com o total)", "saiu para entrega"
entram na conversa como "Aviso automático do sistema", e o prompt diz à IA que são mensagens reais enviadas ao
cliente. Teste de 16/11: a IA respondeu "ainda não apareceu nenhum pedido" logo depois da confirmação, porque o
WhatsApp entrega o número **sem o nono dígito** (conta antiga) e o cliente digitou **com** o 9 no cardápio: eram duas
pessoas para o sistema. Desde então `normalizarTel` grava todo celular com o 9, e a conversa antiga sem o 9 é
encontrada e renomeada na próxima mensagem.

**Link do cardápio com o cliente identificado:** o link que a IA manda leva `&c=<token>` (telefone + validade de
48 h, assinado com o segredo do servidor; `api/cliente-link.js`). O cardápio pede `/api/cliente/link` e abre com o
WhatsApp, o nome e o último endereço preenchidos, em qualquer aparelho; o token sai da barra de endereço. Sem a
assinatura ninguém consulta o cadastro de outro número. Além disso, o próprio cardápio já guarda os dados no celular
depois do primeiro pedido.
- **Gasto:** acima do teto do dia (US$ 3 por padrão), o proxy recusa e a IA passa as conversas para a equipe até
  a meia-noite.

**Pedido (16/11/2026, ideia do Luiz):** o objetivo principal dela é levar o cliente ao cardápio online. Com o
cardápio no ar no domínio (`CARDAPIO_LIBERADO=1`), quem quer pedir recebe o link (`?origem=zap`) já na primeira
resposta; ela tira dúvidas curtas e sempre volta ao link. O pedido entra no painel, e quando a equipe aceita o cliente
recebe a confirmação com o total e a entrega (mensagem automática de pedido, que depende de `WHATSAPP_AUTOMATICO`).
Enquanto a faixa "demonstrativo" estiver marcada, ela manda o link mas não escreve valor nenhum no chat (os valores
estão no cardápio). Só monta pedido pelo chat e chama a equipe quando o cliente não consegue ou não quer usar o link.
Com o cardápio bloqueado no domínio, volta ao modo antigo: ajuda a escolher e chama a equipe para fechar.

## As telas do painel

**Mais → 💬 Conversas do WhatsApp** (dona e equipe). Quando a IA está ligada, aparece também no menu de baixo.

- **Abas e busca:** Pedem atendente · Com a IA · Com a equipe · Todas, com busca por nome ou telefone.
- **Ao tocar numa conversa:**
  - o histórico com as bolhas do cliente, da IA, da equipe e dos avisos automáticos;
  - a transcrição dos áudios e o que a IA viu nas fotos;
  - o motivo e o resumo de quando ela chamou a equipe;
  - "o que a IA fez" e os pedidos daquele número.
- **Botões:**
  - **Assumir**: a IA para por 2 h, 6 h ou até devolver;
  - **Devolver à IA**;
  - **Abrir no WhatsApp**.
- **Em qualquer tela:**
  - a faixa vermelha "🙋 N clientes pedem atendente";
  - som em loop no cliente novo da fila;
  - a faixa "📵 WhatsApp desconectado", quando a IA está ligada e o número cai.

**Mais → 🤖 Atendente de IA** (só a dona):

- **Visão geral:**
  - o estado (⚪ desligada / 🧪 modo de teste / 🟢 ligada) e os botões de ligar e desligar, que pedem dois toques;
  - a lista **"Pronto para ligar?"**, com cinco pendências: chave da IA, fluxos importados, n8n dando sinal,
    WhatsApp conectado, mensagens chegando;
  - os números do dia: conversas, respostas, chamadas para a equipe, gasto;
  - os telefones de teste.
- **Ajustes:**
  - nome da atendente, jeito de falar, regras da casa, perguntas frequentes, mensagem ao chamar a equipe;
  - ouvir áudio, ver foto, responder fora do horário, mensagens por resposta, pausa quando a equipe responde;
  - **Avançado**: modelo, esforço, modelo para foto e para áudio, esperas, teto de gasto.
  - Cada "Salvar" guarda uma **versão**, e "Versões anteriores" restaura sem mexer na chave geral.
  - "**Ver o que a IA recebe**" mostra o texto exato que vai para o modelo.
- **Testar:** uma conversa de mentira que passa pelo caminho de verdade (n8n, modelo e guardas). Nada sai pelo
  WhatsApp e funciona com a IA desligada. Embaixo aparece o que a IA consultou e o que foi barrado.
- **Uso e custo:** gasto por dia, por tipo (respostas, áudios, fotos, testes) e por modelo, com a média por dia e
  a projeção por mês.
- **Eventos:** tudo que a IA fez, em português, com filtro de avisos e erros.

## Como ligar, passo a passo

Os comandos rodam no advotrack-prod, na pasta do repositório.

| # | Passo | Comando / onde | Responde cliente? |
|---|---|---|---|
| 1 | Revisar o pull request e fazer o merge | GitHub | não |
| 2 | Publicar no prod-2 (as tabelas novas nascem sozinhas no boot) | `deploy/prod-2/publica.sh` | não |
| 3 | Importar os fluxos no n8n (credenciais + 6 workflows, **desativados**; gera o token dos webhooks no `.env`) | `deploy/prod-2/ia-n8n.sh` | não |
| 4 | Gravar a chave da OpenAI (digitada sem aparecer) e responder **s** para recriar o contêiner: ele passa a enxergar a chave e o token do passo 3 | `deploy/prod-2/ia-chave.sh` | não |
| 5 | Ativar os fluxos no n8n | tela do n8n → cada `mineirao - …` → **Publish**, na ordem ERR, 11, 03, 10, 13, 01 (ou `ia-n8n.sh --ativar` depois de gravar a chave de API do n8n com `ia-chave.sh --n8n`) | não: o WhatsApp ainda não entrega nada ao n8n |
| 6 | **Testar IA** no painel e ajustar regras e perguntas frequentes com a dona | painel → Atendente de IA → Testar / Ajustes | não |
| 7 | Ligar a entrega das mensagens (WhatsApp → n8n). A partir daqui as conversas aparecem no painel | `deploy/prod-2/ia-webhook.sh` | **não**: a chave geral segue desligada |
| 8 | Pôr o seu celular nos telefones de teste e **ligar em modo de teste** | painel → Atendente de IA → Visão geral | só para os telefones de teste |
| 9 | Quando estiver bom: **Ligar para todos** | idem | sim |

**Desligar** (de trás para frente):

| Para | Como | Efeito |
|---|---|---|
| Parar a IA na hora | botão **Desligar** no painel | as mensagens seguem chegando e ficam registradas |
| Parar de receber do WhatsApp | `deploy/prod-2/ia-webhook.sh --desligar` | as conversas param de chegar no painel |
| Parar os fluxos | desativar no n8n (`ia-n8n.sh --desativar` ou pela tela) | nada roda no n8n |

**Atualizar os fluxos depois de ativos:** rode `deploy/prod-2/ia-n8n.sh` de novo. Ele recusa a CLI (que desativaria
tudo) e atualiza pela API do n8n, que precisa da `N8N_API_KEY`: crie em n8n → Settings → n8n API e grave com `deploy/prod-2/ia-chave.sh --n8n`.

## Testes

| O quê | Comando | O que prova |
|---|---|---|
| API (SQLite e Postgres) | `npm test` e `npm run test:pg` (no host: `docker run --rm -v "$PWD":/app -w /app node:22.23.4-bookworm-slim npm test`) | normalização da Evolution (texto, áudio, foto, LID, grupo), eco, pausa pela equipe, trava, espera, lote, reprocesso, guardas, proxy, teto de gasto, mídia, ferramentas, erro do n8n, vigia, painel e permissões |
| Ensaio de ponta a ponta | `bash testes/n8n/roda.sh` (~2 min) | n8n 2.45.3 de verdade + API + Evolution e OpenAI de mentira; ver a lista de cenários abaixo |
| Telas | `MANTER=1 bash testes/n8n/roda.sh` e depois o comando no topo de `testes/n8n/telas.mjs` | navegador de verdade, dona e equipe, 375 px e computador: sem erro de console nem rolagem lateral; Testar IA respondendo |

Os 14 cenários do ensaio:
- resposta simples, com o eco que não pausa;
- rajada de 3 mensagens virando uma resposta;
- ferramenta com o preço barrado;
- chamar a equipe;
- equipe respondendo pelo celular;
- silêncio no "obrigado";
- modelo fora do ar;
- áudio transcrito;
- Testar IA;
- número fora da lista de teste;
- vigia;
- chave geral desligada;
- nenhum erro de workflow.

## Custo (estimado)

Cada resposta lê o prompt inteiro: regras, cardápio e histórico, uns 4 a 6 mil tokens. Com o `gpt-6-sol`
(US$ 2 e 10 por milhão), dá **cerca de US$ 0,01 a 0,03 por resposta**. Com consulta ao cardápio são duas
chamadas ao modelo. Áudio transcrito custa US$ 0,006 por minuto.

Mil respostas por mês ficam perto de US$ 15 a 30. O teto de US$ 3 por dia protege contra laço ou abuso, e a
aba "Uso e custo" mostra o real.

## Decisões (e por quê)

1. **A regra fica na API, não no n8n.** O imobtrack não tem backend e põe a regra em funções SQL. O Mineirão tem
   a API Hono, que roda em SQLite e Postgres e tem bateria de testes. O n8n continua orquestrando como no
   imobtrack: webhook, espera, laço, agente e envio.
2. **Sem Chatwoot.** A equipe responde pelo celular do restaurante. "Humano assumiu" é detectado pela mensagem
   `fromMe` que a IA não mandou. Para não confundir com o eco da própria IA, a API grava cada mensagem **antes**
   de mandar e reconhece o eco pelo id ou, se o webhook chegar antes, pelo texto igual nos últimos 3 minutos.
3. **Chaves só na API.** A da OpenAI fica atrás do proxy `/api/v1/llm` (credencial `mineirao-llm`, como o proxy do
   imobtrack). A da instância da Evolution só a API usa: envio, mídia e estado. O n8n guarda só o `API_TOKEN`, e
   nenhum nó chama a Evolution, então nada de `fetchInstances`, `connect` ou `logout`.
4. **Modelo:** `gpt-6-sol` por padrão.
   - É o padrão do imobtrack nos agentes com ferramentas (o Testar IA e os sandboxes de lá).
   - O áudio precisa de transcrição (`whisper-1`), e cliente de restaurante manda muito áudio.
   - Foto vai para o `gpt-4o-mini`.
   - Os três são configuráveis na tela, sem mexer no n8n, porque o proxy troca o nome do modelo.
   - A conta e a cobrança são uma decisão do Vítor (ver abaixo).
5. **Um agente só**, sem triagem e especialista como no imobtrack: restaurante tem um assunto só. As ferramentas
   são só de leitura (cardápio e pedidos deste número); a única ação é "chamar a equipe".
6. **Sem pedido pela IA enquanto o cardápio for demonstrativo.** Ela monta o pedido e passa para a equipe fechar.
   Com o cardápio liberado, manda o link (o pedido entra no sistema com origem `zap`).
7. **Follow-up só do cardápio** (16/11, ideia do Luiz). Não é o WF-07 do imobtrack, que retoma conversas paradas
   há dias: aqui é **uma** mensagem, minutos depois do link, para quem acabou de conversar e não pediu. Mensagem
   não pedida pelo número principal é o padrão que baniu número no imobtrack, por isso o limite: uma vez por link,
   loja aberta, link de até 3 h. Mora na API (`followupsDevidos` em `nucleo.js`, chamada pelo vigia a cada minuto),
   sem fluxo novo no n8n.
8. **Aviso para a equipe: painel e um grupo do WhatsApp, nunca pessoas uma a uma.** Até 16/11 era só o painel (regra
   9 do imobtrack: aviso a pessoas, uma a uma, pelo número de atendimento foi o gatilho do banimento da Garcia). Em
   17/11 o Luiz pediu avisos no WhatsApp, e o Vítor escolheu um **grupo pelo número do restaurante**, ciente do
   risco. É o mesmo desenho do Beach Club (WF-26): só grupo, poucos tipos, um aviso por assunto em 30 min, teto por
   hora e descarte do que estiver velho. O mais seguro seria um chip só de avisos ([ROADMAP.md](ROADMAP.md)).
9. **Erro vira atendimento humano na hora** (WF-ERR), em vez de esperar o cliente mandar outra mensagem.
10. **Fluxos importados desativados.** A primeira importação é pela CLI do n8n, que mantém os ids fixos. As
    atualizações vão pela API do n8n, porque a CLI desativaria tudo.

## O que falta e o que o Vítor precisa decidir

- **Revisar e fazer o merge do PR, e publicar.** Nada disto está no ar.
- **Chave da OpenAI.** De qual conta? A "chave da casa" que o imobtrack usa já ficou sem crédito três vezes sem
  ninguém ser avisado. Sugestão: uma chave só do Mineirão, com limite de gasto na própria OpenAI, além do teto
  diário daqui.
- **Rodar os passos 3 a 5** de "Como ligar". O modo automático do Claude não deixa criar credenciais com segredo
  no prod-2.
- **Número principal × chip exclusivo.** A IA vai atender no número que a equipe usa no celular (o contrato
  falava em chip exclusivo). Funciona: quem responde pelo celular assume. Mas o risco de bloqueio por automação é
  do número principal. Confirmar com o Luiz.
- **Com a dona:**
  - nome da atendente (ou sem nome);
  - regras da casa e perguntas frequentes (o que vem em cada marmita, vegetariano, estacionamento, vale-refeição);
  - por quanto tempo a IA fica quieta depois que a equipe responde.
- **Telefones de teste:** os de vocês dois.
- **Monitoramento:** se a OpenAI ficar sem crédito, a IA passa tudo para a equipe e os Eventos mostram, mas
  ninguém recebe alerta fora do painel. É a pendência antiga do `infra-prod-2/STATUS.md`.

## Onde está cada coisa

| O quê | Onde |
|---|---|
| Regra de negócio | `api/ia/nucleo.js` |
| Prompt | `api/ia/prompt.js` |
| Guardas | `api/ia/guardas.js` |
| Proxy, mídia e uso | `api/ia/modelo.js` |
| Rotas | `api/ia/rotas.js` |
| Testes da API | `api/ia.test.js` |
| Tabelas | `ia_conversas`, `ia_mensagens`, `ia_eventos`, `ia_uso`, `ia_versoes` (`api/schema.js`) |
| Configuração | `ia` em `api/config.js` (padrões no código; a tela grava na tabela `config`) |
| Fluxos | `n8n/build/` (gerador), `n8n/exports/` (o que importa), `n8n/specs/` (uma spec por fluxo e o README) |
| Telas | `public/admin/admin.js`, seção "atendente de IA" |
| Scripts | `deploy/prod-2/ia-n8n.sh`, `ia-webhook.sh`, `ia-chave.sh` |
| Ensaio e telas | `testes/n8n/roda.sh`, `e2e.mjs`, `mock.mjs`, `telas.mjs` |
