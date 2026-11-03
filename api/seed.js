// Dados iniciais: o cardápio demonstrativo que já estava no cardápio estático, cupom TREMBAO,
// bairros da Enseada e o primeiro usuário (dono). Idempotente: só roda se não houver categorias.
import { agora, hashSenha, uid } from './util.js';

const F = '/assets/fotos/';
const CARDAPIO = [
  { nome: 'Marmitex', descricao: 'Arroz, feijão, mistura do dia, guarnição e salada.', itens: [
    { n: 'Marmita P', d: 'Pra quem come de garfo leve. Mistura do dia + 2 guarnições.', p: 25, f: 'arroz.webp', tag: 'Mais barata' },
    { n: 'Marmita M', d: 'A queridinha da Enseada. Mistura do dia + 3 guarnições.', p: 30, f: 'ensopado.webp', tag: 'Mais pedida', destaque: 1 },
    { n: 'Marmita G', d: 'Fome de peão. Duas misturas + 3 guarnições.', p: 35, f: 'farofa.webp' },
    { n: 'Marmitex Churrasco Misto M', d: 'Arroz, feijão, farofa, vinagrete e mix da brasa.', p: 40, f: 'linguica.webp' },
    { n: 'Marmitex Churrasco Misto G', d: 'O mesmo, com mais carne. Dá pra dividir (ou não).', p: 50, f: 'picanha.webp' }] },
  { nome: 'Churrasco', descricao: 'Braseiro aceso todo santo dia.', itens: [
    { n: 'Espetinho', d: 'Carne, frango ou linguiça.', p: 15, f: 'grelha.webp', grupos: [{ nome: 'Escolha o espeto', minimo: 1, maximo: 1, opcoes: ['Carne', 'Frango', 'Linguiça'] }] },
    { n: 'Carne na brasa · 500g', d: 'Corte do dia no ponto que cê pedir (R$130/kg).', p: 65, f: 'picanha-corte.webp', tag: 'Brasa',
      grupos: [{ nome: 'Ponto da carne', minimo: 1, maximo: 1, opcoes: ['Mal passada', 'Ao ponto', 'Bem passada'] }] },
    { n: 'Porção de linguiça', d: 'Linguiça assada com farofa e vinagrete.', p: 28, f: 'linguica.webp' }] },
  { nome: 'Pratos da casa', descricao: 'O sabor de Minas, montado na hora.', itens: [
    { n: 'Feijoada do Mineirão', d: 'Cremosa, com mais carne que feijão. Arroz, couve, farofa e laranja.', p: 38, f: 'feijao.webp', tag: 'Coisa chique' },
    { n: 'Feijão tropeiro', d: 'Com linguiça, ovo, couve e torresminho.', p: 34, f: 'farofa.webp' },
    { n: 'Carne de panela com batata', d: 'Cozida devagar até desmanchar.', p: 34, f: 'ensopado.webp' },
    { n: 'Frango empanado crocante', d: 'Empanamento feito aqui, com arroz, feijão e salada.', p: 30, f: 'peixe-ensopado.webp' },
    { n: 'Frango assado', d: 'Coxa e sobrecoxa douradinhas, com acompanhamentos.', p: 30, f: 'frango.webp' }] },
  { nome: 'Sobremesas', descricao: 'Pra fechar com chave de ouro.', itens: [
    { n: 'Sorvete · pote 400g', d: 'Escolha até 2 sabores (R$89/kg).', p: 35.6, f: 'sorvete.webp',
      grupos: [{ nome: 'Sabores', minimo: 1, maximo: 2, opcoes: ['Chocolate', 'Creme', 'Morango', 'Flocos', 'Napolitano'] }] },
    { n: 'Romeu e Julieta', d: 'Goiabada cascão com queijo minas.', p: 12 },
    { n: 'Doce de leite com queijo', d: 'O clássico da roça.', p: 12 }] },
  { nome: 'Bebidas', itens: [
    { n: 'Refrigerante lata', d: 'Coca-Cola, Guaraná ou Fanta.', p: 7, grupos: [{ nome: 'Qual?', minimo: 1, maximo: 1, opcoes: ['Coca-Cola', 'Coca Zero', 'Guaraná', 'Fanta Laranja'] }] },
    { n: 'Refrigerante 2L', d: 'Pra família toda.', p: 15, grupos: [{ nome: 'Qual?', minimo: 1, maximo: 1, opcoes: ['Coca-Cola', 'Guaraná', 'Fanta Laranja'] }] },
    { n: 'Suco natural', d: 'Laranja, limão ou maracujá.', p: 10, variacoes: [['300ml', 8], ['500ml', 10]],
      grupos: [{ nome: 'Sabor', minimo: 1, maximo: 1, opcoes: ['Laranja', 'Limão', 'Maracujá'] }] },
    { n: 'Água mineral', d: 'Com ou sem gás.', p: 4, grupos: [{ nome: 'Qual?', minimo: 1, maximo: 1, opcoes: ['Sem gás', 'Com gás'] }] }] },
];

const BAIRROS = [['Enseada', 0], ['Jardim Las Palmas', 5], ['Jardim Virgínia', 5], ['Tortuga', 6], ['Pernambuco', 8], ['Jardim Santa Rosa', 6], ['Jardim Helena Maria', 7], ['Vila Áurea', 7], ['Pitangueiras', 10], ['Astúrias', 10]];

export async function seed(db, dono) {
  const ops = [];
  const t = agora();
  if (!(await db.get('SELECT id FROM categorias LIMIT 1'))) {
    CARDAPIO.forEach((c, ci) => {
      const cid = uid();
      ops.push(['INSERT INTO categorias (id, nome, descricao, ordem, ativo) VALUES (?, ?, ?, ?, 1)', [cid, c.nome, c.descricao || null, ci]]);
      c.itens.forEach((i, ii) => {
        const pid = uid();
        ops.push(['INSERT INTO produtos (id, categoria_id, nome, descricao, preco, foto_url, tag, ordem, ativo, esgotado, destaque) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)',
          [pid, cid, i.n, i.d || null, i.p, i.f ? F + i.f : null, i.tag || null, ii, i.destaque || 0]]);
        (i.variacoes || []).forEach(([nome, preco], vi) => ops.push(['INSERT INTO variacoes (id, produto_id, nome, preco, ordem) VALUES (?, ?, ?, ?, ?)', [uid(), pid, nome, preco, vi]]));
        (i.grupos || []).forEach((g, gi) => {
          const gid = uid();
          ops.push(['INSERT INTO grupos_opcoes (id, produto_id, nome, minimo, maximo, ordem) VALUES (?, ?, ?, ?, ?, ?)', [gid, pid, g.nome, g.minimo, g.maximo, gi]]);
          g.opcoes.forEach((o, oi) => ops.push(['INSERT INTO opcoes (id, grupo_id, nome, preco_extra, esgotado, ordem) VALUES (?, ?, ?, 0, 0, ?)', [uid(), gid, o, oi]]));
        });
      });
    });
    BAIRROS.forEach(([nome, taxa], i) => ops.push(['INSERT INTO bairros (id, nome, taxa, ativo, ordem) VALUES (?, ?, ?, 1, ?)', [uid(), nome, taxa, i]]));
    ops.push(['INSERT INTO cupons (id, codigo, tipo, valor, brinde_texto, minimo, so_primeiro_pedido, ativo) VALUES (?, ?, ?, 0, ?, 0, 1, 1)',
      [uid(), 'TREMBAO', 'brinde', 'Doce de leite com queijo de cortesia']]);
  }
  if (dono?.email && dono.senha && !(await db.get('SELECT id FROM usuarios LIMIT 1'))) {
    ops.push(['INSERT INTO usuarios (id, nome, email, senha_hash, papel, ativo, criado_em) VALUES (?, ?, ?, ?, ?, 1, ?)',
      [uid(), dono.nome || 'Dono', dono.email.toLowerCase(), await hashSenha(dono.senha), 'dono', t]]);
  }
  await db.batch(ops);
  return ops.length;
}
