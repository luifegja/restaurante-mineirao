# Design System "Trem Bão" — Restaurante Mineirão

> Uma cozinha de roça mineira no meio da Enseada.
> Nobre no brasão, direta no prato. O cliente tem que sentir o cheiro de feijão saindo da tela.

Tokens: `public/assets/ds.css` é a fonte única. O site, o cardápio e a vitrine o importam, e o `pecas/render.py` o embute nas peças. A versão viva fica em `/design-system/`.

## 1. De onde vem
Partimos da marca que o restaurante **já tem**, sem inventar uma nova:

| Origem | O que virou |
|---|---|
| Brasão dourado sobre verde-mata (logo atual) | `--mata`, `--ouro`, fonte **Cinzel** e o logo padrão do cliente vetorizado (`assets/logo/brasao.svg`, gerado de `midia/logo/padrao-cliente.jpg`) |
| Selo verde "Delivery · Disponível no iFood" com moldura de madeira | `--selo`, `--madeira` e o componente `.selo` |
| Letreiro vermelho da fachada, tipografia slab | `--brasa` e a fonte **Alfa Slab One** |
| Pano de prato / toalha xadrez de mesa mineira | `--pano`, `.xadrez` e a borda tracejada de costura nos botões |
| "Aqui no Mineirão é só trem bão! 🤠" | voz da marca e a fonte **Caveat Brush** para os bilhetes escritos à mão |

## 2. Cor
| Token | Hex | Uso |
|---|---|---|
| `--mata` | #12332A | fundo escuro principal (seções nobres, deck, capas) |
| `--ferro` | #14100C | preto da casa, fundo das peças sociais com foto |
| `--pano` | #F6EEDF | fundo claro (site, cardápio) |
| `--brasa` | #C62B3A | **ação**: CTA, preço em destaque, avisos |
| `--ouro` | #D4A43A | ornamento, preço nobre, eyebrow sobre escuro |
| `--milho` | #F5C542 | marca-texto `.hl` (no máx. 1 por título) |
| `--selo` | #23713A | selos, confirmação, "aberto agora" |
| `--cafe` | #3E2718 | texto sobre claro |
| `--madeira` | #8A5A35 | molduras e texto secundário |

Regra 60/30/10: 60% mata ou pano, 30% foto de comida, 10% brasa e ouro. **Brasa é só para ação.**

## 3. Tipografia
- **Alfa Slab One:** títulos que gritam (o letreiro). Caixa normal, nunca tudo em maiúsculas acima de 6 palavras.
- **Cinzel:** marca, eyebrow, preço. É a voz nobre do brasão. Sempre em caixa alta e espaçada.
- **Work Sans:** todo o texto corrido e os botões (500–800).
- **Caveat Brush:** só bilhetes curtos ("é trem bão!", "pede que chega quentinho"). Máximo de 1 por tela.

Escala das peças (1080px): título 88–110, subtítulo 34–40, eyebrow 24–26, bilhete 54–70.
Escala web: `clamp()` com o mínimo em 390px.

## 4. Assinaturas visuais
1. **Grão** (feTurbulence, opacidade .07–.12) por cima de tudo, para tirar o aspecto digital.
2. **Faixa xadrez** de pano de prato (vermelho sobre creme) como rodapé e divisória.
3. **Selo carimbado** (círculo verde, moldura de madeira, girado −8°) para prova social e preço.
4. **Costura**: borda tracejada interna nos botões e cartões.
5. **Marca-texto milho** em `*palavra*` no título, com a mesma regex do pipeline do Elite.
6. **Foto real do restaurante, sempre.** Nunca banco de imagem nem IA de comida.

## 5. Voz (escola Ladeira)
- **Fala com quem tá com fome, não com quem tá lendo.** Frase curta, verbo no imperativo, benefício concreto.
- **Mineirês na medida:** "uai", "trem bão", "cê", "sô" no máximo uma vez por peça. Tempero, não fantasia.
- **Número vende:** "R$35 à vontade", "churrasco todo santo dia", "4,7 no Google". Sempre preço real.
- **Inimigo comum:** a marmita sem gosto, o almoço caro no shopping, a taxa do app. Nunca um concorrente pelo nome.
- **Humor de balcão,** não de publicitário: "Seu regime pode esperar até sexta."
- **Nunca:** inventar depoimento, prometer "o melhor do Brasil", usar "grátis" em anúncio pago, banco de imagem.

Exemplos:
- ✅ "Comida de vó, *sem precisar viajar pra Minas*."
- ✅ "Pede direto no Zap: chega igual, sai mais barato."
- ❌ "Venha conhecer nossa culinária diferenciada e saborosa."

## 6. Componentes (classes em ds.css)
`.btn` (brasa) · `.btn-ouro` · `.btn-zap` · `.btn-linha` · `.selo` / `.selo-brasa` · `.card` / `.card-pano` · `.preco` · `.etiqueta(-brasa|-ouro)` · `.eyebrow` · `.t-display` · `.mao` · `.hl` · `.xadrez` · `.grao` · `.s-claro | .s-escuro | .s-ferro | .s-brasa` · `[data-brasao]` (injeta o brasão via `assets/logo/brasao.js`; `data-brasao="claro"` para fundo claro)

## 7. Peças sociais
- **Feed 4:5** (1080×1350), **1:1** e **9:16** (1080×1920, safe zone de 270px no topo e 670px embaixo).
- **Estático:** foto full-bleed → degradê ferro → brasão no topo → eyebrow, título, sub e CTA embaixo → faixa xadrez → grão.
- **Carrossel:** canvas de 5400px fatiado em 5 slides (capa → 3 pontos → CTA). Elementos cruzam os cortes: faixa de costura ondulada, números vazados e fotos inclinadas com borda ouro.
- **Motion:** reel real + headline nos primeiros segundos + legenda dinâmica + endcard "Pede direto no WhatsApp ↓".
