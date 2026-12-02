// Configuração da loja: padrões no código, só o que a dona mudar fica na tabela config (JSON por chave).
import { diaHora } from './util.js';

export const PADRAO = {
  // Entrega por distância (api/entrega.js; decisão de 16/11/2026 com a dona Arlete: até 5 km R$ 10, acima R$ 15)
  entrega: {
    por_distancia: true,              // o cardápio pede o CEP e a taxa sai da distância; a lista de bairros fica para quem não sabe o CEP
    faixas: [{ ate_km: 5, taxa: 10 }], // "até X km → R$ Y", em ordem
    taxa_acima: 15,                   // depois da última faixa
    raio_max_km: 0,                   // 0 = sem limite; acima disso o pedido não entra
    cidades: ['Guarujá'],             // CEP de outra cidade não entra (vazio = qualquer uma)
    origem: { lat: -23.9818, lng: -46.2322 }, // o restaurante (Rua Bolívia, 833): conferir no mapa e ajustar no painel
    fator_rua: 1.3,                   // linha reta × fator ≈ caminho pelas ruas
  },
  loja: {
    nome: 'Mineirão Restaurante',
    telefone: '5513981919888',
    endereco: 'Rua Bolívia, 833 · Enseada, Guarujá',
    pix: '',
    pix_titular: '',                // nome de quem recebe o Pix, como sai no comprovante (a IA confere com ele)
    url_cardapio: '',               // base dos QR codes (vazio = origem atual)
    tempo_entrega: 50,
    tempo_retirada: 25,
    pedido_minimo: 0,
    pausado: false,
    pausa_motivo: '',
    pausa_ate: '',                  // ISO; vazio = até retomar
    pagamentos: ['Pix', 'Cartão', 'Dinheiro'],
    // Pix antecipado (01/12/2026, Lucas e Kris, fluxo do Luiz): pedido de entrega/retirada pago por Pix só vai para a
    // cozinha depois do comprovante. O "recebido" leva o total e a chave; o comprovante que chega no WhatsApp marca o
    // pedido (ia/nucleo.js registrarComprovante) e a equipe aceita depois de conferir. Mesa fica de fora (paga no salão).
    pix_antecipado: false,
    modos: ['entrega', 'retirada', 'mesa'],
    aviso: '',
    demonstrativo: true,
    entregadores: [],
    imprimir_ao_aceitar: false,
  },
  // dia da semana 0=domingo; cada turno [abre, fecha]; fecha <= abre significa que vira a meia-noite
  horarios: { 0: [], 1: [['11:00', '15:30']], 2: [['11:00', '15:30']], 3: [['11:00', '15:30']], 4: [['11:00', '15:30']], 5: [['11:00', '15:30']], 6: [['11:00', '15:30']] },
  prato_do_dia: { 0: '', 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' },
  mensagens: {
    recebido: 'Olá, {nome}! Recebemos seu pedido *{codigo}* no {loja}. Já já a cozinha confirma por aqui 😋\nAcompanhe: {link}',
    // no lugar do "recebido" quando o Pix é antecipado; {pix} = instrução com o valor (a chave vai numa mensagem só dela)
    recebido_pix: 'Olá, {nome}! Recebemos seu pedido *{codigo}* no {loja} 😋\n\n{itens}\n\n*Total: {total}*\n{modo}\n\n{pix}\n\nAcompanhe: {link}',
    confirmacao: '{nome}, seu pedido *{codigo}* foi aceito e já está no fogão! 🔥\n\n{itens}\n\n*Total: {total}*\n{modo}\nPagamento: {pagamento}\n\nPrevisão: {tempo} min. Qualquer coisa é só responder aqui!',
    saiu_entrega: '{nome}, seu pedido {codigo} saiu para entrega! 🛵 Chega em instantes.',
    pronto_retirada: '{nome}, seu pedido {codigo} está pronto pra retirar no balcão! 🏃',
    servido: '{nome}, seu pedido {codigo} está indo pra sua mesa! 🍽️',
    cancelado: '{nome}, infelizmente precisamos cancelar o pedido {codigo}. Motivo: {motivo}. Pode chamar a gente aqui que resolvemos.',
    // a equipe mudou o endereço ou acrescentou item num pedido já aceito (17/11/2026)
    alterado: '{nome}, seu pedido *{codigo}* foi alterado ✏️\n{mudanca}\n\n{itens}\n\n*Total: {total}*\n{modo}',
    enviar: { recebido: true, confirmacao: true, saiu_entrega: true, pronto_retirada: true, servido: false, cancelado: true, alterado: true },
  },
  // avisos da equipe num grupo do WhatsApp (api/avisos.js; 17/11/2026). Nasce desligado; muda só pela tela própria.
  avisos: {
    ativo: false,
    grupo_jid: '',
    grupo_nome: '',
    tipos: { atendente: true, alteracao: true, comprovante: true, parado: true, ia_falha: true, novo_pedido: false, cancelado: false },
    parado_min: 10,                   // pedido "novo" sem Aceitar há N min
    teto_hora: 20,                    // no máximo N avisos por hora no grupo
  },
  clube: { ativo: true, meta: 10, premio: 'Marmitex M por nossa conta', texto: 'A cada 10 pedidos diretos, o 11º marmitex é por nossa conta. A contagem é pelo seu telefone.' },
  // Atendente de IA do WhatsApp (docs/IA.md). Nasce DESLIGADA e em modo de teste: só responde cliente com a
  // chave geral ligada, e no modo de teste só os telefones da lista. Mudar só pela tela "Atendimento IA"
  // (PUT /api/admin/ia/config grava versão e auditoria); o PUT /api/admin/config ignora esta chave.
  ia: {
    ligada: false,
    modo_teste: true,
    telefones_teste: [],
    nome: '',                         // nome da atendente (vazio = "a atendente do Mineirão")
    dizer_que_e_ia: true,             // se perguntarem, diz que é a assistente virtual
    tom: 'Simpática, acolhedora e direta, como no balcão. Frases curtas. Um toque mineiro ("uai", "trem bão", "cê") no máximo uma vez por conversa. No máximo um emoji por mensagem.',
    regras: '',                       // regras da casa, uma por linha (a dona escreve)
    conhecimento: '',                 // base de conhecimento: o que a IA pode responder (perguntas frequentes)
    msg_humano: 'Vou chamar alguém da equipe pra te atender, só um instante! 🙏',
    modelo: 'gpt-6-sol',
    esforco: 'low',                   // modelos de raciocínio: none | low | medium
    modelo_imagem: 'gpt-4o-mini',
    modelo_audio: 'whisper-1',
    ler_audio: true,
    ler_imagem: true,
    max_bolhas: 3,
    janela_s: 12,                     // espera o cliente parar de digitar (s)
    teto_s: 40,                       // ...mas nunca mais que isso (s)
    pausa_equipe_h: 6,                // alguém da equipe respondeu pelo celular: a IA cala nessa conversa por N horas
    limite_dia_usd: 3,                // teto de gasto por dia (US$); passou, a IA para e chama a equipe
    fora_do_horario: true,            // responde fora do horário (dizendo quando abre)
    // follow-up (ideia do Luiz, 16/11): recebeu o link do cardápio, ficou followup_min em silêncio e não pediu → UMA
    // mensagem (só com a loja aberta, a conversa com a IA e o número liberado; uma vez por link)
    followup: false,
    followup_min: 20,
    followup_texto: 'Conseguiu fazer seu pedido pelo cardápio? Se precisar de ajuda, é só me chamar aqui 😊',
  },
};

/** Modelos que a tela oferece (US$ por milhão de tokens: entrada/saída). Outro nome também vale (campo livre). */
export const MODELOS_IA = {
  'gpt-6-sol': { entrada: 2, saida: 10, nota: 'padrão: bom com ferramentas' },
  'gpt-6-luna': { entrada: 0.1, saida: 0.5, nota: 'barato, mais simples' },
  'gpt-5.6-terra': { entrada: 2, saida: 12, nota: 'o das contas oficiais do imobtrack' },
  'gpt-5.6-luna': { entrada: 0.2, saida: 1.2, nota: 'barato' },
  'gpt-4.1-mini': { entrada: 0.4, saida: 1.6, nota: 'clássico, barato' },
  'gpt-4o-mini': { entrada: 0.15, saida: 0.6, nota: 'clássico; padrão para ler imagem' },
};

export async function lerConfig(db) {
  const linhas = await db.all('SELECT chave, valor FROM config');
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  for (const l of linhas) {
    if (!(l.chave in PADRAO)) continue; // outras chaves da tabela (ex.: "checklist") não são configuração da loja
    try { cfg[l.chave] = mesclar(cfg[l.chave], JSON.parse(l.valor)); } catch {}
  }
  return cfg;
}

export function validarConfig(parcial) {
  const erros = [];
  if (parcial.horarios) {
    for (const d of Object.keys(parcial.horarios)) {
      if (!/^[0-6]$/.test(d) || !Array.isArray(parcial.horarios[d])) { erros.push('horários: dia inválido'); continue; }
      for (const t of parcial.horarios[d]) {
        if (!Array.isArray(t) || t.length !== 2 || !t.every((h) => /^\d{2}:\d{2}$/.test(h))) erros.push('horários: use HH:MM');
      }
    }
  }
  if (parcial.loja) {
    const L = parcial.loja;
    for (const k of ['tempo_entrega', 'tempo_retirada', 'pedido_minimo']) if (L[k] != null && !(Number.isFinite(Number(L[k])) && Number(L[k]) >= 0)) erros.push(`loja.${k} inválido`);
    if (L.pagamentos && (!Array.isArray(L.pagamentos) || !L.pagamentos.length)) erros.push('escolha ao menos uma forma de pagamento');
    if (L.modos && (!Array.isArray(L.modos) || !L.modos.some((m) => ['entrega', 'retirada'].includes(m)))) erros.push('escolha entrega ou retirada');
  }
  if (parcial.entrega) {
    const E = parcial.entrega;
    const num = (v, a, b) => v == null || (Number.isFinite(Number(v)) && Number(v) >= a && Number(v) <= b);
    if (E.faixas != null && (!Array.isArray(E.faixas) || E.faixas.length > 5 || !E.faixas.every((f) => f && num(f.ate_km, 0.1, 100) && num(f.taxa, 0, 300) && f.ate_km != null && f.taxa != null))) erros.push('faixas de entrega: até 5, cada uma com km (0,1 a 100) e taxa (0 a 300)');
    if (!num(E.taxa_acima, 0, 300)) erros.push('taxa acima da última faixa: 0 a 300');
    if (!num(E.raio_max_km, 0, 200)) erros.push('raio máximo: 0 a 200 km');
    if (!num(E.fator_rua, 1, 2)) erros.push('fator das ruas: entre 1 e 2');
    if (E.origem != null && !(E.origem && num(E.origem.lat, -34, 6) && num(E.origem.lng, -74, -28) && E.origem.lat != null && E.origem.lng != null)) erros.push('localização do restaurante inválida (latitude e longitude do Brasil)');
    if (E.cidades != null && (!Array.isArray(E.cidades) || E.cidades.length > 10 || !E.cidades.every((c) => typeof c === 'string' && c.length <= 60))) erros.push('cidades atendidas: até 10');
  }
  if (parcial.clube && parcial.clube.meta != null && !(Number(parcial.clube.meta) >= 2 && Number(parcial.clube.meta) <= 50)) erros.push('meta do clube entre 2 e 50');
  if (parcial.ia) erros.push(...validarIa(parcial.ia));
  return erros;
}

/** Faixas dos números da IA; texto livre tem teto de tamanho (vai inteiro no prompt). */
export function validarIa(ia) {
  const erros = [];
  const faixa = (k, a, b, nome) => { if (ia[k] != null && !(Number(ia[k]) >= a && Number(ia[k]) <= b)) erros.push(`${nome}: entre ${a} e ${b}`); };
  faixa('max_bolhas', 1, 6, 'mensagens por resposta');
  faixa('janela_s', 2, 60, 'espera do cliente terminar (s)');
  faixa('teto_s', 5, 180, 'espera máxima (s)');
  faixa('pausa_equipe_h', 0, 72, 'pausa quando a equipe responde (h)');
  faixa('limite_dia_usd', 0, 100, 'teto de gasto por dia (US$)');
  faixa('followup_min', 5, 180, 'follow-up depois de (min)');
  if (ia.janela_s != null && ia.teto_s != null && Number(ia.teto_s) < Number(ia.janela_s)) erros.push('a espera máxima não pode ser menor que a espera do cliente terminar');
  for (const [k, max] of [['tom', 1500], ['regras', 6000], ['conhecimento', 20000], ['msg_humano', 300], ['nome', 40], ['followup_texto', 300]]) {
    if (ia[k] != null && String(ia[k]).length > max) erros.push(`${k}: no máximo ${max} caracteres`);
  }
  for (const k of ['modelo', 'modelo_imagem', 'modelo_audio']) if (ia[k] != null && !/^[a-z0-9][a-z0-9._:-]{1,60}$/i.test(String(ia[k]))) erros.push(`${k}: nome de modelo inválido`);
  if (ia.esforco != null && !['none', 'low', 'medium', 'high'].includes(ia.esforco)) erros.push('esforço: none, low, medium ou high');
  if (ia.telefones_teste != null && (!Array.isArray(ia.telefones_teste) || ia.telefones_teste.length > 30)) erros.push('telefones de teste: lista de até 30');
  return erros;
}

export async function gravarConfig(db, parcial) {
  const atual = await lerConfig(db);
  const ops = [];
  for (const chave of Object.keys(PADRAO)) {
    if (!(chave in parcial)) continue;
    const novo = mesclar(atual[chave], parcial[chave]);
    ops.push(['DELETE FROM config WHERE chave = ?', [chave]]);
    ops.push(['INSERT INTO config (chave, valor) VALUES (?, ?)', [chave, JSON.stringify(novo)]]);
  }
  await db.batch(ops);
  return lerConfig(db);
}

function mesclar(base, extra) {
  if (Array.isArray(base) || Array.isArray(extra) || typeof base !== 'object' || base === null) return extra ?? base;
  const r = { ...base };
  for (const k in extra || {}) r[k] = mesclar(base[k], extra[k]);
  return r;
}

const min = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const hh = (t) => String(t).replace(':00', 'h').replace(':', 'h');

/** O pedido segue o fluxo do Pix antecipado? (ligado, com chave, pago por Pix e não é mesa) */
export function pixAntecipado(cfg, pedido) {
  return Boolean(cfg.loja.pix_antecipado && String(cfg.loja.pix || '').trim() && pedido?.pagamento === 'Pix' && pedido.modo !== 'mesa');
}

/** Pausa ativa? (pausa com prazo expira sozinha) */
export function pausada(cfg, d = new Date()) {
  if (!cfg.loja.pausado) return false;
  if (cfg.loja.pausa_ate && Date.parse(cfg.loja.pausa_ate) <= d.getTime()) return false;
  return true;
}

/** Situação da loja agora: aberta?, texto para o cliente. Turno que vira a meia-noite (fecha <= abre) é aceito. */
export function situacao(cfg, d = new Date()) {
  if (pausada(cfg, d)) {
    const ate = cfg.loja.pausa_ate ? ' · volta às ' + new Date(cfg.loja.pausa_ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':', 'h') : '';
    return { aberto: false, pausado: true, texto: (cfg.loja.pausa_motivo || 'Pedidos pausados no momento') + ate };
  }
  const { hora, minuto, semana } = diaHora(d);
  const m = hora * 60 + minuto;
  const turnos = (dia) => (cfg.horarios[dia] || []).map(([a, f]) => ({ a: min(a), f: min(f) <= min(a) ? min(f) + 1440 : min(f), txt: f }));
  for (const t of turnos(semana)) if (m >= t.a && m < t.f) return { aberto: true, texto: `Aberto agora · até ${hh(t.txt)}` };
  for (const t of turnos((semana + 6) % 7)) if (t.f > 1440 && m + 1440 < t.f) return { aberto: true, texto: `Aberto agora · até ${hh(t.txt)}` };
  const prox = turnos(semana).find((t) => m < t.a);
  if (prox) return { aberto: false, texto: `Fechado agora · abre hoje às ${hh((cfg.horarios[semana].find(([a]) => min(a) === prox.a) || [])[0])}` };
  for (let i = 1; i <= 7; i++) {
    const t = cfg.horarios[(semana + i) % 7] || [];
    if (t.length) return { aberto: false, texto: `Fechado agora · abre ${i === 1 ? 'amanhã' : DIAS[(semana + i) % 7]} às ${hh(t[0][0])}` };
  }
  return { aberto: false, texto: 'Fechado no momento.' };
}

export function horariosTexto(cfg) {
  const t = (turnos) => turnos.map(([a, f]) => `${hh(a)}–${hh(f)}`).join(' e ');
  const grupos = [];
  for (let d = 0; d < 7; d++) {
    const txt = cfg.horarios[d]?.length ? t(cfg.horarios[d]) : 'fechado';
    const ult = grupos[grupos.length - 1];
    if (ult && ult.txt === txt && ult.ate === d - 1) ult.ate = d;
    else grupos.push({ de: d, ate: d, txt });
  }
  const nome = (d) => DIAS[d].slice(0, 3).replace(/^./, (c) => c.toUpperCase()) + '.';
  return grupos.filter((g) => g.txt !== 'fechado').map((g) => `${g.de === g.ate ? nome(g.de) : nome(g.de) + ' a ' + nome(g.ate)} ${g.txt}`).join(' · ');
}
