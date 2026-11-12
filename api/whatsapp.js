// Conexão do número do restaurante na Evolution API: tela "WhatsApp" do painel (só a dona).
// Mesma coreografia do imobtrack/advotrack (web/lib/evolution-*.ts e app/(app)/whatsapp/actions.ts), enxuta:
//  - Estado REAL (/instance/connectionState) antes de pedir QR. Com a sessão aberta, /instance/connect abre
//    um segundo socket e o WhatsApp derruba a sessão boa (440/401: advotrack, 16/09). Aberta = nunca pede QR.
//  - Em "connecting" o /instance/connect devolve o QR corrente (não gera outro); o Baileys troca a cada ~40 s.
//  - Logo depois da leitura a sessão passa por "close" (reinício 515): com `continuar`, não pede QR de novo.
//  - A tela para sozinha depois de 2 min sem leitura: cada QR conta contra a conta no WhatsApp.
//  - Sem logout aqui: na 2.4.0-rc2 o logout liga a bandeira isDeleting da instância, e uma queda transitória
//    vira definitiva até a Evolution reiniciar (armadilha em infra-prod-2/STATUS.md). Trocar de número = agência.
// Chave da INSTÂNCIA (EVOLUTION_KEY), nunca a global; o nome vem do .env, nunca do navegador. O fetchInstances
// devolve tokens: daqui só saem estado, número e nome do perfil.
// Conectar o número NÃO liga o envio automático aos clientes (WHATSAPP_AUTOMATICO, em api/notificar.js).
import { Hono } from 'hono';

const TEMPO = 15000;
const obj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function configEvolution(env) {
  const url = String(env?.EVOLUTION_URL || '').replace(/\/+$/, '');
  return url && env?.EVOLUTION_KEY && env?.EVOLUTION_INSTANCE ? { url, key: env.EVOLUTION_KEY, inst: env.EVOLUTION_INSTANCE } : null;
}

export const estadoDe = (v) => { const s = String(v ?? '').toLowerCase(); return s === 'open' || s === 'connecting' ? s : 'close'; };

export function telefoneDoJid(jid) {
  if (typeof jid !== 'string') return null;
  const d = (jid.split('@')[0] || '').split(':')[0].replace(/\D/g, '');
  return d.length >= 10 ? d : null;
}

/** fetchInstances (vem array, mesmo filtrado) → só número e perfil. */
export function lerInstancia(j, nome) {
  const lista = Array.isArray(j) ? j.filter(obj) : obj(j) ? [j] : [];
  const it = lista.find((x) => x.name === nome || x.instanceName === nome) || lista[0];
  if (!it) return null;
  return { numero: telefoneDoJid(it.ownerJid), perfil: typeof it.profileName === 'string' && it.profileName.trim() ? it.profileName.trim() : null };
}

/** /instance/connect: { base64, code, count } com a sessão fechada ou conectando; { instance: { state } } aberta. */
export function lerConnect(j) {
  if (!obj(j)) return { estado: 'close', qr: null };
  if (typeof j.base64 === 'string' && j.base64) return { estado: 'connecting', qr: j.base64.startsWith('data:') ? j.base64 : 'data:image/png;base64,' + j.base64 };
  return { estado: estadoDe((obj(j.instance) ? j.instance : j).state), qr: null };
}

async function chamar(cfg, caminho) {
  const r = await fetch(cfg.url + caminho, { headers: { apikey: cfg.key }, signal: AbortSignal.timeout(TEMPO) });
  const t = await r.text();
  // o corpo de erro pode ecoar dados da instância: não repassar
  if (!r.ok) throw new Error(`a Evolution respondeu ${r.status}`);
  try { return t ? JSON.parse(t) : {}; } catch { throw new Error('a Evolution devolveu uma resposta ilegível'); }
}

async function estadoAtual(cfg) {
  const j = await chamar(cfg, `/instance/connectionState/${encodeURIComponent(cfg.inst)}`);
  const estado = estadoDe(obj(j?.instance) ? j.instance.state : j?.state);
  if (estado !== 'open') return { estado, numero: null, perfil: null };
  try { return { estado, ...(lerInstancia(await chamar(cfg, `/instance/fetchInstances?instanceName=${encodeURIComponent(cfg.inst)}`), cfg.inst) || { numero: null, perfil: null }) }; }
  catch { return { estado, numero: null, perfil: null }; } // número é só informativo
}

/** Só o estado, para o vigia da IA (n8n 13): 'open' | 'connecting' | 'close'; null sem Evolution ou sem leitura. */
export async function estadoWhatsapp(env) {
  const cfg = configEvolution(env);
  if (!cfg) return null;
  try {
    const j = await chamar(cfg, `/instance/connectionState/${encodeURIComponent(cfg.inst)}`);
    return estadoDe(obj(j?.instance) ? j.instance.state : j?.state);
  } catch { return null; }
}

export function rotasWhatsapp() {
  const w = new Hono();
  const falha = (c, e) => c.json({ configurado: true, estado: 'erro', erro: `Não consegui falar com o WhatsApp do servidor: ${e.message}` }, 502);

  w.get('/', async (c) => {
    const cfg = configEvolution(c.env);
    if (!cfg) return c.json({ configurado: false, estado: 'close' });
    try { return c.json({ configurado: true, ...(await estadoAtual(cfg)) }); } catch (e) { return falha(c, e); }
  });

  // Começa (continuar=false) ou acompanha (continuar=true) o pareamento.
  w.post('/conectar', async (c) => {
    const cfg = configEvolution(c.env);
    if (!cfg) return c.json({ configurado: false, estado: 'close' });
    const b = await c.req.json().catch(() => ({}));
    try {
      const atual = await estadoAtual(cfg);
      if (atual.estado === 'open') return c.json({ configurado: true, ...atual, qr: null });
      if (atual.estado === 'close' && b?.continuar) return c.json({ configurado: true, ...atual, qr: null });
      const r = lerConnect(await chamar(cfg, `/instance/connect/${encodeURIComponent(cfg.inst)}`));
      if (r.estado === 'open') return c.json({ configurado: true, ...(await estadoAtual(cfg)), qr: null });
      return c.json({ configurado: true, estado: r.estado, numero: null, perfil: null, qr: r.qr });
    } catch (e) { return falha(c, e); }
  });

  return w;
}
