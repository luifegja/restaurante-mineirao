// Guardas sobre a resposta do agente (regra 8 do imobtrack: regra em prompt é pedido, não garantia).
// Entra o que o modelo devolveu (objeto, texto JSON ou texto solto); sai o que pode ir ao cliente.
import { MOTIVOS_HUMANO } from './prompt.js';

const ACOES = { responder: 'responder', continue: 'responder', reply: 'responder', aguardar: 'aguardar', wait: 'aguardar',
  chamar_humano: 'chamar_humano', handoff_human: 'chamar_humano', handoff: 'chamar_humano', humano: 'chamar_humano' };
const MAX_CHARS = 700;

// Valor em dinheiro: "R$ 25", "R$25,90", "R$ 1.200", "25 reais", "25,00 reais". Não pega "15 min", "2 marmitex", "MN-0123".
const RE_PRECO = /R\$\s?\d{1,3}(?:\.?\d{3})*(?:,\d{1,2})?|\b\d{1,4}(?:,\d{1,2})?\s?(?:reais|real|conto|contos|pila)\b/gi;
const RE_URL = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
const RE_WAME = /\b(?:wa\.me|api\.whatsapp\.com)\/[^\s]*/gi;

/** "mn 123", "MN-0123", "#MN0123" → "MN-0123" (o código do pedido tem 4 dígitos no mínimo; ver criarPedido). */
export function codigoPedido(t) {
  const m = String(t || '').match(/\bMN\s*-?\s*(\d{1,6})\b/i);
  return m ? 'MN-' + String(Number(m[1])).padStart(4, '0') : null;
}

/** Lê o que veio do n8n: `{output}` do agente, JSON em texto (às vezes dentro de ```), ou texto solto. */
export function lerSaida(saida) {
  let s = saida;
  if (s && typeof s === 'object' && !Array.isArray(s) && 'output' in s) s = s.output;
  if (typeof s === 'string') {
    const t = s.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { s = JSON.parse(t); } catch {
      const m = t.match(/\{[\s\S]*\}/);
      try { s = m ? JSON.parse(m[0]) : null; } catch { s = null; }
      if (!s) return t ? { acao: 'responder', mensagens: [t], solto: true } : null;
    }
  }
  if (s && typeof s === 'object' && !Array.isArray(s) && 'output' in s && typeof s.output !== 'undefined' && !('acao' in s) && !('action' in s)) return lerSaida(s.output);
  return s && typeof s === 'object' && !Array.isArray(s) ? s : null;
}

function limparTexto(t, perm, avisos) {
  let s = String(t ?? '').replace(/\r/g, '').trim();
  if (s.includes('—')) { s = s.replace(/\s*—\s*/g, ', ').replace(/,\s*,/g, ','); avisos.add('travessao'); }
  // links: só os permitidos (site e, com o cardápio liberado, o cardápio); wa.me e outros saem
  s = s.replace(RE_WAME, () => { avisos.add('link_removido'); return ''; });
  s = s.replace(RE_URL, (url) => {
    const ok = (perm.linkCardapio && url.startsWith(perm.linkCardapio.split('?')[0])) || (perm.site && (url === perm.site || url.startsWith(perm.site + '/')) && !/\/(admin|cardapio|pedido)\b/.test(url));
    if (ok) return url;
    avisos.add('link_removido');
    return '';
  });
  if (!perm.precos) {
    // valor de pedido já aceito pela equipe (perm.valores, rotas.js valoresConfirmados) passa; o resto vira "a confirmar"
    const liberados = (perm.valores || []).map((v) => Math.round(Number(v) * 100));
    s = s.replace(RE_PRECO, (achado) => {
      const n = Math.round(Number(achado.replace(/\./g, '').replace(/[^\d,]/g, '').replace(',', '.')) * 100);
      if (liberados.includes(n)) return achado;
      avisos.add('preco_removido'); return 'valor a confirmar';
    });
  }
  s = s.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/\(\s*\)/g, '').trim();
  return s.length > MAX_CHARS ? s.slice(0, MAX_CHARS - 1).replace(/\s+\S*$/, '') + '…' : s;
}

/**
 * Valida e aplica as guardas. `lote` = textos novos do cliente (para saber se ele perguntou algo).
 * Devolve { acao: 'enviar' | 'silencio' | 'humano', mensagens, motivo, resumo, avisos[] }.
 */
// "Vou confirmar com a equipe" numa resposta comum deixa o cliente esperando quem nunca foi chamado (teste real de
// 16/11, vale-refeição): promessa de consultar a equipe vira chamar_humano.
const PROMETE_EQUIPE = /\b(vou|vamos|deixa eu|deixe-me|já vou)\s+(confirmar|verificar|checar|conferir|perguntar|consultar|ver|chamar|avisar|passar)\b[^.!?\n]{0,40}\b(equipe|pessoal|cozinha|gerente|gerência|dona|atendente|alguém|responsável)/i;

// Confirmação pura ("ok", "obrigado", 👍): o único caso em que ficar em silêncio é natural. Silêncio diante de um
// comentário ("beleza, tô com fome", teste de 16/11) é registrado como aviso, para aparecer nos Eventos do painel.
const CONFIRMACAO = new Set(['ok', 'okay', 'okk', 'blz', 'beleza', 'belezinha', 'obrigado', 'obrigada', 'obg', 'brigado', 'brigada', 'vlw', 'valeu',
  'certo', 'certinho', 'show', 'top', 'perfeito', 'combinado', 'ta', 'bom', 'otimo', 'joia', 'sim', 'entendi', 'fechado', 'tranquilo', 'massa',
  'legal', 'opa', 'boa', 'demais', 'agradeco', 'de', 'nada', 'muito', 'mt', 'mto', 'isso', 'entao', 'ai', 'blza', 'tmj']);
export function soConfirmacao(lote = []) {
  const palavras = lote.join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  return palavras.length <= 4 && palavras.every((w) => CONFIRMACAO.has(w));
}

export function validarTurno(saidaCrua, { cfg, perm, lote = [], erro = null, linkRecente = false } = {}) {
  const avisos = new Set();
  const maxB = Math.min(6, Math.max(1, Number(cfg.ia.max_bolhas) || 3));
  const humano = (motivo, resumo, mensagens) => ({ acao: 'humano', mensagens: mensagens?.length ? mensagens : [String(cfg.ia.msg_humano || '').trim() || 'Vou chamar alguém da equipe pra te atender!'], motivo, resumo: resumo || null, avisos: [...avisos] });
  if (erro) {
    const e = String(erro);
    const motivo = /limite|quota|insufficient|429|teto/i.test(e) ? 'limite_de_gasto' : /chave|401|api key|aguardando_chave/i.test(e) ? 'ia_sem_chave' : 'ia_indisponivel';
    return humano(motivo, 'A IA não conseguiu responder (' + motivo.replace(/_/g, ' ') + '). Responda pelo celular.');
  }
  const s = lerSaida(saidaCrua);
  if (!s) return humano('ia_resposta_ilegivel', 'A IA devolveu uma resposta que o sistema não entendeu. Responda pelo celular.');
  if (s.solto) avisos.add('resposta_fora_do_json');
  const acao = ACOES[String(s.acao ?? s.action ?? '').toLowerCase()] || (Array.isArray(s.mensagens || s.next_messages) ? 'responder' : null);
  if (!acao) return humano('ia_acao_invalida', 'A IA devolveu uma ação desconhecida. Responda pelo celular.');

  let msgs = (Array.isArray(s.mensagens) ? s.mensagens : Array.isArray(s.next_messages) ? s.next_messages : typeof s.mensagens === 'string' ? [s.mensagens] : [])
    .map((t) => limparTexto(t, perm, avisos)).filter(Boolean);
  if (msgs.length > maxB) { msgs = [...msgs.slice(0, maxB - 1), msgs.slice(maxB - 1).join('\n\n')]; avisos.add('bolhas_juntadas'); }

  if (acao === 'chamar_humano') {
    const m = String(s.motivo || '');
    const motivo = MOTIVOS_HUMANO.includes(m) ? m : /altera/i.test(m) ? 'alteracao_pedido' : (m ? 'outro' : 'motivo_nao_informado');
    const resumo = String(s.resumo || s.nota || '').trim().slice(0, 600) || null;
    return { ...humano(motivo, resumo, msgs.slice(0, 1)), pedido: codigoPedido(s.pedido) || codigoPedido(resumo) };
  }
  if (acao === 'aguardar') {
    // silêncio diante de pergunta não vale: quem perguntou espera resposta
    if (lote.some((t) => String(t || '').includes('?'))) return humano('ia_ficou_em_silencio', 'O cliente perguntou e a IA não soube responder. Responda pelo celular.');
    if (!soConfirmacao(lote)) avisos.add('silencio_em_comentario');
    return { acao: 'silencio', mensagens: [], motivo: null, resumo: null, avisos: [...avisos] };
  }
  if (!msgs.length) return humano('ia_sem_resposta', 'A IA não escreveu resposta. Responda pelo celular.');
  if (msgs.some((m) => PROMETE_EQUIPE.test(m))) {
    avisos.add('promessa_virou_chamada');
    const pergunta = lote.map((t) => String(t || '').trim()).filter(Boolean).join(' / ').slice(0, 300);
    return humano('outro', 'A IA disse ao cliente que ia confirmar com a equipe' + (pergunta ? '. O cliente escreveu: ' + pergunta : '.'), msgs);
  }
  // falou do cardápio e não mandou o link (16/11: "pode fazer seu pedido pelo cardápio online" sem link): o link vai
  // junto, numa mensagem só dele, a não ser que já tenha ido nos últimos 30 min (linkRecente)
  if (perm.linkCardapio && !linkRecente && msgs.some((m) => /card[aá]pio/i.test(m)) && !msgs.some((m) => m.includes(perm.linkCardapio.split('?')[0]))) {
    if (msgs.length < maxB) msgs.push(perm.linkCardapio); else msgs[msgs.length - 1] += '\n' + perm.linkCardapio;
    avisos.add('link_acrescentado');
  }
  return { acao: 'enviar', mensagens: msgs, motivo: null, resumo: null, avisos: [...avisos] };
}
