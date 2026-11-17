// Entrega por distância (16/11/2026, decisão do grupo com a dona Arlete: "até 5 km R$ 10, acima de 5 km R$ 15").
// O cliente põe o CEP; o sistema acha a rua e o bairro (ViaCEP, reserva BrasilAPI), o ponto da rua no mapa
// (OpenStreetMap/Nominatim) e a distância até o restaurante; a taxa sai das faixas de config.entrega.
// Cada CEP consulta os serviços uma vez só: o resultado fica na tabela geo_cache (90 dias).
// Distância = linha reta × fator_rua (aproxima o caminho pelas ruas sem serviço pago de rotas).
// As coordenadas de CEP da BrasilAPI NÃO servem: para a Rua Bolívia (Enseada) elas caíam em Pitangueiras (centro
// genérico), por isso o ponto vem do OpenStreetMap pelo nome da rua.
// Quem não sabe o CEP escolhe o bairro na lista (taxa do bairro) ou "meu bairro não está aqui" (taxa a confirmar).
import { agora, arred } from './util.js';

const UA = 'mineirao-cardapio/1.0 (+https://restaurantemineirao.com.br)';
const VALIDADE_MS = 90 * 864e5;
const TIMEOUT = 8000;

export const normalizarCep = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length === 8 ? d : null; };
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

async function emCache(db, chave, fn) {
  const linha = await db.get('SELECT dados, criado_em FROM geo_cache WHERE chave = ?', [chave]);
  if (linha && Date.now() - Date.parse(linha.criado_em) < VALIDADE_MS) return JSON.parse(linha.dados);
  const dados = await fn();
  if (dados) {
    try {
      await db.batch([['DELETE FROM geo_cache WHERE chave = ?', [chave]], ['INSERT INTO geo_cache (chave, dados, criado_em) VALUES (?, ?, ?)', [chave, JSON.stringify(dados), agora()]]]);
    } catch { /* outra consulta gravou junto: tanto faz */ }
  }
  return dados;
}

async function pegarJson(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'pt-BR' }, signal: AbortSignal.timeout(TIMEOUT) });
  return { status: r.status, ok: r.ok, j: r.ok || r.status === 404 ? await r.json().catch(() => null) : null };
}

/** Rua, bairro, cidade e UF do CEP. null = CEP que não existe; exceção = serviço fora do ar. */
export function enderecoDoCep(db, cep) {
  return emCache(db, 'cep:' + cep, async () => {
    try {
      const { ok, status, j } = await pegarJson(`https://viacep.com.br/ws/${cep}/json/`);
      if (!ok) throw new Error('viacep ' + status);
      if (!j || j.erro) return null;
      return { rua: j.logradouro || '', bairro: j.bairro || '', cidade: j.localidade || '', uf: j.uf || '' };
    } catch (e) {
      const { ok, status, j } = await pegarJson(`https://brasilapi.com.br/api/cep/v1/${cep}`);
      if (status === 404) return null;
      if (!ok || !j) throw e;
      return { rua: j.street || '', bairro: j.neighborhood || '', cidade: j.city || '', uf: j.state || '' };
    }
  });
}

// Nominatim pede no máximo 1 consulta por segundo: as consultas desta instância saem em fila.
let fila = Promise.resolve();
const esperaMs = () => Number(globalThis.process?.env?.NOMINATIM_ESPERA_MS ?? 1100);
function naFila(fn) {
  const p = fila.then(fn);
  fila = p.catch(() => {}).then(() => new Promise((r) => setTimeout(r, esperaMs())));
  return p;
}
// Uma nova tentativa quando o serviço recusa (429, "devagar") ou falha: 17/11, um CEP de teste caiu numa recusa
// momentânea e o cliente viu "não consegui calcular a distância"; segundos depois o mesmo CEP funcionou.
const nominatim = (params) => naFila(async () => {
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&' + new URLSearchParams(params);
  let ultimo;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    if (tentativa) await new Promise((r) => setTimeout(r, Math.max(esperaMs(), 0) * 2));
    try {
      const { ok, status, j } = await pegarJson(url);
      if (ok) return Array.isArray(j) && j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null;
      ultimo = new Error('nominatim ' + status);
    } catch (e) { ultimo = e; }
  }
  console.warn('[entrega] mapa (Nominatim) não respondeu:', ultimo?.message || ultimo);
  throw ultimo;
});

/** Ponto no mapa do CEP: a rua (nivel 'rua'); sem ela, o bairro (nivel 'bairro'). */
export function pontoDoCep(db, cep, end) {
  return emCache(db, 'ponto:' + cep, async () => {
    if (end.rua) { const p = await nominatim({ street: end.rua, city: end.cidade, state: end.uf, country: 'Brasil' }); if (p) return { ...p, nivel: 'rua' }; }
    if (end.bairro) { const p = await nominatim({ q: `${end.bairro}, ${end.cidade}, ${end.uf}, Brasil` }); if (p) return { ...p, nivel: 'bairro' }; }
    return null;
  });
}

/** Bairro ativo da lista cujo nome aparece no bairro do CEP (ou o contrário), sem acento e sem caixa. */
export async function bairroDaLista(db, bairroCep) {
  const alvo = semAcento(bairroCep);
  if (!alvo) return null;
  const lista = await db.all('SELECT nome, taxa FROM bairros WHERE ativo = 1');
  return lista.find((b) => semAcento(b.nome) === alvo)
    || lista.filter((b) => semAcento(b.nome).length >= 4 && (alvo.includes(semAcento(b.nome)) || semAcento(b.nome).includes(alvo))).sort((a, b) => b.nome.length - a.nome.length)[0]
    || null;
}

/** Distância estimada pelas ruas (km, 1 casa): linha reta (haversine) × fator. */
export function distanciaKm(a, b, fator = 1.3) {
  const R = 6371, rad = (x) => (Number(x) * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * (Number(fator) || 1) * 10) / 10;
}

/** Taxa pelas faixas ("até X km → R$ Y", em ordem) e a taxa de cima; acima do raio máximo (se houver), fora da área. */
export function taxaPorDistancia(E, km) {
  if (Number(E.raio_max_km) > 0 && km > Number(E.raio_max_km)) return { fora: true, taxa: null };
  const faixas = (E.faixas || []).filter((f) => Number(f.ate_km) > 0).sort((a, b) => a.ate_km - b.ate_km);
  const f = faixas.find((x) => km <= Number(x.ate_km));
  return { fora: false, taxa: arred(Number(f ? f.taxa : E.taxa_acima) || 0) };
}

/** Texto das faixas para o cliente e para a IA: "até 5 km R$ 10,00 · acima de 5 km R$ 15,00". */
export function faixasTexto(E, brl) {
  const faixas = (E.faixas || []).filter((f) => Number(f.ate_km) > 0).sort((a, b) => a.ate_km - b.ate_km);
  const partes = faixas.map((f) => `até ${String(f.ate_km).replace('.', ',')} km ${Number(f.taxa) ? brl(f.taxa) : 'grátis'}`);
  if (faixas.length) partes.push(`acima de ${String(faixas.at(-1).ate_km).replace('.', ',')} km ${brl(E.taxa_acima)}`);
  return partes.join(' · ');
}

/**
 * Cotação da entrega pelo CEP: { ok, cep, rua, bairro, cidade, uf, km, nivel, fora_da_area, motivo_fora, taxa }
 * ou { ok: false, erro, temporario? }. A cidade precisa estar em config.entrega.cidades (vazio = qualquer uma).
 */
export async function cotarEntrega(db, cfg, cepCru) {
  const E = cfg.entrega;
  const cep = normalizarCep(cepCru);
  if (!cep) return { ok: false, erro: 'Coloca o CEP com 8 números, ex.: 11441-080.' };
  let end;
  try { end = await enderecoDoCep(db, cep); } catch { return { ok: false, temporario: true, erro: 'Não consegui consultar o CEP agora. Tenta de novo ou escolhe o bairro na lista.' }; }
  if (!end) return { ok: false, erro: 'Não achei esse CEP. Confere os números ou escolhe o bairro na lista.' };
  const cidades = (E.cidades || []).map(semAcento).filter(Boolean);
  if (cidades.length && !cidades.includes(semAcento(end.cidade))) {
    return { ok: true, cep, ...end, km: null, nivel: null, fora_da_area: true, motivo_fora: `Por enquanto a gente entrega só em ${E.cidades.join(', ')}.`, taxa: null };
  }
  let ponto = null;
  try { ponto = await pontoDoCep(db, cep, end); } catch { ponto = null; }
  if (!ponto) {
    // sem o mapa: o bairro do CEP ("Vila Áurea (Vicente de Carvalho)") casa com um bairro da lista ("Vila Áurea")?
    const b = await bairroDaLista(db, end.bairro);
    if (b) return { ok: true, cep, ...end, km: null, nivel: 'lista', fora_da_area: false, motivo_fora: null, taxa: arred(Number(b.taxa) || 0) };
    return { ok: false, temporario: true, erro: 'Achei o CEP, mas não consegui calcular a distância agora. Tenta de novo em alguns segundos ou escolhe o bairro na lista.', cep, ...end };
  }
  const km = distanciaKm(E.origem, ponto, E.fator_rua);
  const t = taxaPorDistancia(E, km);
  return { ok: true, cep, ...end, km, nivel: ponto.nivel, fora_da_area: t.fora, motivo_fora: t.fora ? `Fica a uns ${String(km).replace('.', ',')} km: fora da nossa área de entrega.` : null, taxa: t.taxa };
}
