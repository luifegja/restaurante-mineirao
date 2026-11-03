// Esquema do banco (fonte única; `npm run schema` grava api/schema.sql para o psql da migração).
// Subconjunto comum de SQLite (D1, agora) e Postgres (servidor do cliente, depois):
// ids TEXT gerados no código, datas em texto ISO, sem AUTOINCREMENT/RETURNING/json. BLOB vira BYTEA.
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
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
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
  destaque INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS variacoes (
  id TEXT PRIMARY KEY,
  produto_id TEXT NOT NULL,
  nome TEXT NOT NULL,
  preco REAL NOT NULL,
  ordem INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS grupos_opcoes (
  id TEXT PRIMARY KEY,
  produto_id TEXT NOT NULL,
  nome TEXT NOT NULL,
  minimo INTEGER NOT NULL DEFAULT 0,
  maximo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS opcoes (
  id TEXT PRIMARY KEY,
  grupo_id TEXT NOT NULL,
  nome TEXT NOT NULL,
  preco_extra REAL NOT NULL DEFAULT 0,
  esgotado INTEGER NOT NULL DEFAULT 0,
  ordem INTEGER NOT NULL DEFAULT 0
);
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
CREATE TABLE IF NOT EXISTS pedidos (
  id TEXT PRIMARY KEY,
  numero INTEGER NOT NULL,
  codigo TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'novo',
  modo TEXT NOT NULL,
  mesa TEXT,
  cliente_tel TEXT NOT NULL,
  nome TEXT NOT NULL,
  endereco TEXT,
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
  origem TEXT,
  origem_primeira TEXT,
  criado_em TEXT NOT NULL,
  dia TEXT NOT NULL,
  hora INTEGER NOT NULL,
  aceito_em TEXT,
  pronto_em TEXT,
  finalizado_em TEXT,
  cancelado_motivo TEXT,
  usuario_id TEXT,
  impresso INTEGER NOT NULL DEFAULT 0,
  whatsapp_status TEXT NOT NULL DEFAULT 'pendente',
  obs_interna TEXT
);
CREATE INDEX IF NOT EXISTS pedidos_dia ON pedidos (dia);
CREATE INDEX IF NOT EXISTS pedidos_status ON pedidos (status);
CREATE INDEX IF NOT EXISTS pedidos_tel ON pedidos (cliente_tel);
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
`;

export const TABELAS = ['usuarios', 'config', 'bairros', 'categorias', 'produtos', 'variacoes', 'grupos_opcoes', 'opcoes', 'cupons', 'clientes', 'pedidos', 'pedido_itens', 'eventos', 'auditoria'];
