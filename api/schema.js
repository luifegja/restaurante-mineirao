// Esquema do banco (fonte única; `npm run schema` grava api/schema.pg.sql para o psql da migração).
// Subconjunto comum de SQLite (D1, agora) e Postgres (servidor do cliente, depois):
// ids TEXT gerados no código, datas em texto ISO, sem AUTOINCREMENT/json. BLOB vira BYTEA, REAL vira DOUBLE PRECISION.
// Bancos já existentes recebem as colunas novas por MIGRACOES (rodadas em POST /api/setup e no boot do Node).
import { tipoCancelamento } from './util.js';
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  papel TEXT NOT NULL DEFAULT 'equipe',
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  expira_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessoes_usuario ON sessoes (usuario_id);
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contador (
  chave TEXT PRIMARY KEY,
  n INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS limites (
  chave TEXT PRIMARY KEY,
  n INTEGER NOT NULL DEFAULT 0,
  janela INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS migracoes (
  id TEXT PRIMARY KEY,
  aplicado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bairros (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  taxa REAL NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS categorias (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  descricao TEXT,
  ordem INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS produtos (
  id TEXT PRIMARY KEY,
  categoria_id TEXT NOT NULL,
  nome TEXT NOT NULL,
  descricao TEXT,
  preco REAL NOT NULL DEFAULT 0,
  preco_promo REAL,
  foto_url TEXT,
  tag TEXT,
  ordem INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1,
  esgotado INTEGER NOT NULL DEFAULT 0,
  esgotado_em TEXT,
  destaque INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS produtos_categoria ON produtos (categoria_id);
CREATE TABLE IF NOT EXISTS variacoes (
  id TEXT PRIMARY KEY,
  produto_id TEXT NOT NULL,
  nome TEXT NOT NULL,
  preco REAL NOT NULL,
  ordem INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS variacoes_produto ON variacoes (produto_id);
CREATE TABLE IF NOT EXISTS grupos_opcoes (
  id TEXT PRIMARY KEY,
  produto_id TEXT NOT NULL,
  nome TEXT NOT NULL,
  minimo INTEGER NOT NULL DEFAULT 0,
  maximo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS grupos_produto ON grupos_opcoes (produto_id);
CREATE TABLE IF NOT EXISTS opcoes (
  id TEXT PRIMARY KEY,
  grupo_id TEXT NOT NULL,
  nome TEXT NOT NULL,
  preco_extra REAL NOT NULL DEFAULT 0,
  esgotado INTEGER NOT NULL DEFAULT 0,
  esgotado_em TEXT,
  ordem INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS opcoes_grupo ON opcoes (grupo_id);
CREATE TABLE IF NOT EXISTS fotos (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL,
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cupons (
  id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL DEFAULT 'brinde',
  valor REAL NOT NULL DEFAULT 0,
  brinde_texto TEXT,
  minimo REAL NOT NULL DEFAULT 0,
  so_primeiro_pedido INTEGER NOT NULL DEFAULT 0,
  origem_restrita TEXT,
  validade TEXT,
  limite_usos INTEGER,
  usos INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS clientes (
  telefone TEXT PRIMARY KEY,
  nome TEXT,
  bairro TEXT,
  endereco TEXT,
  complemento TEXT,
  referencia TEXT,
  pedidos INTEGER NOT NULL DEFAULT 0,
  total_gasto REAL NOT NULL DEFAULT 0,
  carimbos INTEGER NOT NULL DEFAULT 0,
  resgates INTEGER NOT NULL DEFAULT 0,
  primeiro_pedido_em TEXT,
  ultimo_pedido_em TEXT,
  origem_primeira TEXT,
  opt_in_transmissao INTEGER NOT NULL DEFAULT 1,
  obs_interna TEXT
);
CREATE INDEX IF NOT EXISTS clientes_ultimo ON clientes (ultimo_pedido_em);
CREATE TABLE IF NOT EXISTS pedidos (
  id TEXT PRIMARY KEY,
  numero INTEGER NOT NULL,
  codigo TEXT NOT NULL UNIQUE,
  token TEXT,
  idem TEXT,
  status TEXT NOT NULL DEFAULT 'novo',
  modo TEXT NOT NULL,
  mesa TEXT,
  cliente_tel TEXT NOT NULL,
  nome TEXT NOT NULL,
  endereco TEXT,
  complemento TEXT,
  referencia TEXT,
  bairro TEXT,
  taxa REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL,
  desconto REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  pagamento TEXT NOT NULL,
  troco_para REAL,
  obs TEXT,
  cupom TEXT,
  brinde TEXT,
  carimbo_delta INTEGER NOT NULL DEFAULT 0,
  origem TEXT,
  origem_primeira TEXT,
  criado_em TEXT NOT NULL,
  dia TEXT NOT NULL,
  hora INTEGER NOT NULL,
  aceito_em TEXT,
  pronto_em TEXT,
  finalizado_em TEXT,
  cancelado_motivo TEXT,
  previsao_min INTEGER,
  entregador TEXT,
  usuario_id TEXT,
  impresso INTEGER NOT NULL DEFAULT 0,
  whatsapp_status TEXT NOT NULL DEFAULT 'pendente',
  obs_interna TEXT
);
CREATE INDEX IF NOT EXISTS pedidos_dia ON pedidos (dia);
CREATE INDEX IF NOT EXISTS pedidos_status ON pedidos (status);
CREATE INDEX IF NOT EXISTS pedidos_tel ON pedidos (cliente_tel);
CREATE INDEX IF NOT EXISTS pedidos_numero ON pedidos (numero);
CREATE INDEX IF NOT EXISTS pedidos_criado ON pedidos (criado_em);
CREATE TABLE IF NOT EXISTS pedido_itens (
  id TEXT PRIMARY KEY,
  pedido_id TEXT NOT NULL,
  produto_id TEXT,
  nome TEXT NOT NULL,
  variacao TEXT,
  opcoes TEXT,
  qtd INTEGER NOT NULL,
  preco_unit REAL NOT NULL,
  total REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS itens_pedido ON pedido_itens (pedido_id);
CREATE TABLE IF NOT EXISTS eventos (
  id TEXT PRIMARY KEY,
  pedido_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  dados TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS eventos_pedido ON eventos (pedido_id);
CREATE TABLE IF NOT EXISTS auditoria (
  id TEXT PRIMARY KEY,
  usuario_id TEXT,
  acao TEXT NOT NULL,
  entidade TEXT NOT NULL,
  entidade_id TEXT,
  dados TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auditoria_criado ON auditoria (criado_em);
CREATE TABLE IF NOT EXISTS ia_conversas (
  id TEXT PRIMARY KEY,
  canal TEXT NOT NULL DEFAULT 'whatsapp',
  telefone TEXT NOT NULL,
  jid TEXT,
  nome TEXT,
  origem TEXT,
  estado TEXT NOT NULL DEFAULT 'ativa',
  pausa_motivo TEXT,
  pausada_ate TEXT,
  humano_motivo TEXT,
  humano_resumo TEXT,
  humano_em TEXT,
  trava TEXT,
  trava_em TEXT,
  ciclo_em TEXT,
  ultima_em TEXT,
  ultima_cliente_em TEXT,
  ultima_ia_em TEXT,
  ultima_equipe_em TEXT,
  previa TEXT,
  criado_em TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ia_conversas_tel ON ia_conversas (canal, telefone);
CREATE INDEX IF NOT EXISTS ia_conversas_ultima ON ia_conversas (ultima_em);
CREATE TABLE IF NOT EXISTS ia_mensagens (
  id TEXT PRIMARY KEY,
  conversa_id TEXT NOT NULL,
  externo_id TEXT,
  autor TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'texto',
  texto TEXT,
  texto_ia TEXT,
  midia TEXT,
  estado TEXT NOT NULL DEFAULT 'ok',
  lote TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ia_mensagens_conversa ON ia_mensagens (conversa_id, criado_em);
CREATE UNIQUE INDEX IF NOT EXISTS ia_mensagens_externo ON ia_mensagens (externo_id);
CREATE INDEX IF NOT EXISTS ia_mensagens_lote ON ia_mensagens (lote);
CREATE TABLE IF NOT EXISTS ia_eventos (
  id TEXT PRIMARY KEY,
  conversa_id TEXT,
  tipo TEXT NOT NULL,
  nivel TEXT NOT NULL DEFAULT 'info',
  dados TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ia_eventos_criado ON ia_eventos (criado_em);
CREATE INDEX IF NOT EXISTS ia_eventos_conversa ON ia_eventos (conversa_id);
CREATE TABLE IF NOT EXISTS ia_uso (
  id TEXT PRIMARY KEY,
  conversa_id TEXT,
  tipo TEXT NOT NULL,
  modelo TEXT NOT NULL,
  entrada INTEGER NOT NULL DEFAULT 0,
  saida INTEGER NOT NULL DEFAULT 0,
  segundos REAL NOT NULL DEFAULT 0,
  custo REAL NOT NULL DEFAULT 0,
  dia TEXT NOT NULL,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ia_uso_dia ON ia_uso (dia);
CREATE TABLE IF NOT EXISTS ia_versoes (
  id TEXT PRIMARY KEY,
  config TEXT NOT NULL,
  usuario TEXT,
  nota TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ia_versoes_criado ON ia_versoes (criado_em);
-- cache das consultas de CEP e de mapa da entrega por distância (api/entrega.js)
CREATE TABLE IF NOT EXISTS geo_cache (
  chave TEXT PRIMARY KEY,
  dados TEXT NOT NULL,
  criado_em TEXT NOT NULL
);
`;

// Colunas e tabelas acrescentadas depois do primeiro deploy (03/11/2026). Cada uma roda uma vez;
// "duplicate column"/"already exists" é ignorado para bancos criados já com o SCHEMA completo.
export const MIGRACOES = [
  ['001_pedidos_token', 'ALTER TABLE pedidos ADD COLUMN token TEXT'],
  ['002_pedidos_idem', 'ALTER TABLE pedidos ADD COLUMN idem TEXT'],
  ['002b_pedidos_idem_idx', 'CREATE UNIQUE INDEX IF NOT EXISTS pedidos_idem ON pedidos (idem)'],
  ['003_pedidos_carimbo', 'ALTER TABLE pedidos ADD COLUMN carimbo_delta INTEGER NOT NULL DEFAULT 0'],
  ['004_pedidos_previsao', 'ALTER TABLE pedidos ADD COLUMN previsao_min INTEGER'],
  ['005_pedidos_entregador', 'ALTER TABLE pedidos ADD COLUMN entregador TEXT'],
  ['006_pedidos_complemento', 'ALTER TABLE pedidos ADD COLUMN complemento TEXT'],
  ['007_pedidos_referencia', 'ALTER TABLE pedidos ADD COLUMN referencia TEXT'],
  ['008_clientes_complemento', 'ALTER TABLE clientes ADD COLUMN complemento TEXT'],
  ['009_clientes_referencia', 'ALTER TABLE clientes ADD COLUMN referencia TEXT'],
  ['010_produtos_esgotado_em', 'ALTER TABLE produtos ADD COLUMN esgotado_em TEXT'],
  ['011_opcoes_esgotado_em', 'ALTER TABLE opcoes ADD COLUMN esgotado_em TEXT'],
  ['012_contador_pedido', "INSERT INTO contador (chave, n) SELECT 'pedido', COALESCE(MAX(numero), 0) FROM pedidos WHERE NOT EXISTS (SELECT 1 FROM contador WHERE chave = 'pedido')"],
  // só SQLite (randomblob); no Postgres os tokens já vêm do export, por isso é opcional
  ['013_pedidos_token_preenche', "UPDATE pedidos SET token = substr(lower(hex(randomblob(6))), 1, 12) WHERE token IS NULL", true],
  // IA: quando o link do cardápio saiu na conversa e quando o follow-up saiu (16/11/2026)
  ['014_ia_conversas_link_em', 'ALTER TABLE ia_conversas ADD COLUMN link_em TEXT'],
  ['015_ia_conversas_followup_em', 'ALTER TABLE ia_conversas ADD COLUMN followup_em TEXT'],
  // entrega por distância (16/11/2026): CEP e km do pedido; "meu bairro não está aqui" = taxa a confirmar ao aceitar
  ['016_pedidos_cep', 'ALTER TABLE pedidos ADD COLUMN cep TEXT'],
  ['017_pedidos_distancia', 'ALTER TABLE pedidos ADD COLUMN distancia_km REAL'],
  ['018_pedidos_taxa_pendente', 'ALTER TABLE pedidos ADD COLUMN taxa_pendente INTEGER NOT NULL DEFAULT 0'],
  ['019_clientes_cep', 'ALTER TABLE clientes ADD COLUMN cep TEXT'],
  // alteração de pedido (17/11/2026, cenários do Luiz): o que o cliente pediu para mudar, até a equipe marcar "feita";
  // item acrescentado depois do pedido aparece destacado na cozinha
  ['020_pedidos_alteracao', 'ALTER TABLE pedidos ADD COLUMN alteracao TEXT'],
  ['021_pedidos_alteracao_em', 'ALTER TABLE pedidos ADD COLUMN alteracao_em TEXT'],
  ['022_pedido_itens_adicionado_em', 'ALTER TABLE pedido_itens ADD COLUMN adicionado_em TEXT'],
  // resposta pelo painel (17/11/2026): quem da equipe escreveu
  ['023_ia_mensagens_por', 'ALTER TABLE ia_mensagens ADD COLUMN por TEXT'],
  // fila dos avisos da equipe no grupo do WhatsApp (api/avisos.js); chave = mesmo assunto na mesma janela
  ['024_avisos', 'CREATE TABLE IF NOT EXISTS avisos (id TEXT PRIMARY KEY, tipo TEXT NOT NULL, chave TEXT, texto TEXT NOT NULL, estado TEXT NOT NULL, tentativas INTEGER NOT NULL DEFAULT 0, erro TEXT, criado_em TEXT NOT NULL, enviado_em TEXT)'],
  ['025_avisos_chave', 'CREATE UNIQUE INDEX IF NOT EXISTS avisos_chave ON avisos (chave)'],
  ['026_avisos_estado', 'CREATE INDEX IF NOT EXISTS avisos_estado ON avisos (estado, criado_em)'],
  // foto de IA no cardápio só com o selo "imagem ilustrativa" (17/11/2026, decisão do Luiz e do Vítor)
  ['027_produtos_foto_ilustrativa', 'ALTER TABLE produtos ADD COLUMN foto_ilustrativa INTEGER NOT NULL DEFAULT 0'],
  // dias de venda do produto ("3,6" = quartas e sábados; vazio = todo dia) e observação por item (18/11/2026, grupo)
  ['028_produtos_dias', 'ALTER TABLE produtos ADD COLUMN dias TEXT'],
  ['029_pedido_itens_obs', 'ALTER TABLE pedido_itens ADD COLUMN obs TEXT'],
  // motivo do cancelamento em categoria + quem cancelou + em que etapa estava (24/11/2026, pedido do Luiz);
  // os cancelados de antes são preenchidos uma vez a partir do evento 'cancelado' (preencherCancelados)
  ['030_pedidos_cancelado_tipo', 'ALTER TABLE pedidos ADD COLUMN cancelado_tipo TEXT'],
  ['031_pedidos_cancelado_por', 'ALTER TABLE pedidos ADD COLUMN cancelado_por TEXT'],
  ['032_pedidos_cancelado_etapa', 'ALTER TABLE pedidos ADD COLUMN cancelado_etapa TEXT'],
  // Pix antecipado (01/12/2026): o comprovante que o cliente mandou no WhatsApp (descrição da foto) e quando chegou
  ['033_pedidos_comprovante_em', 'ALTER TABLE pedidos ADD COLUMN comprovante_em TEXT'],
  ['034_pedidos_comprovante', 'ALTER TABLE pedidos ADD COLUMN comprovante TEXT'],
];

/** Cancelados sem categoria (de antes da 030): categoria pelo texto, quem e a etapa pelo último evento 'cancelado'. */
async function preencherCancelados(db) {
  const ps = await db.all("SELECT id, cancelado_motivo FROM pedidos WHERE status = 'cancelado' AND cancelado_tipo IS NULL");
  for (const p of ps) {
    const ev = await db.get("SELECT dados FROM eventos WHERE pedido_id = ? AND tipo = 'cancelado' ORDER BY criado_em DESC LIMIT 1", [p.id]);
    let d = {}; try { d = JSON.parse(ev?.dados || '{}'); } catch {}
    await db.run('UPDATE pedidos SET cancelado_tipo = ?, cancelado_por = ?, cancelado_etapa = ? WHERE id = ?',
      [tipoCancelamento(null, p.cancelado_motivo ?? d.motivo), d.por || null, d.de || null, p.id]);
  }
}

export async function instalar(db) {
  await db.exec(SCHEMA);
  const feitas = new Set((await db.all('SELECT id FROM migracoes')).map((m) => m.id));
  for (const [id, sql, opcional] of MIGRACOES) {
    if (feitas.has(id)) continue;
    try { await db.run(sql); } catch (e) { if (!opcional && !/duplicate column|already exists/i.test(String(e))) throw e; }
    await db.run('INSERT INTO migracoes (id, aplicado_em) VALUES (?, ?)', [id, new Date().toISOString()]);
  }
  await db.run("INSERT INTO contador (chave, n) SELECT 'pedido', 0 WHERE NOT EXISTS (SELECT 1 FROM contador WHERE chave = 'pedido')");
  await preencherCancelados(db);
}

export const TABELAS = ['usuarios', 'config', 'contador', 'bairros', 'categorias', 'produtos', 'variacoes', 'grupos_opcoes', 'opcoes', 'fotos', 'cupons', 'clientes', 'pedidos', 'pedido_itens', 'eventos', 'auditoria'];
