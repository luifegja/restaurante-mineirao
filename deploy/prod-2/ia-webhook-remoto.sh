#!/usr/bin/env bash
# Parte do deploy/prod-2/ia-webhook.sh que roda NO prod-2 (como root). Não rodar à mão.  $1 = ligar | ver | desligar
# As chaves vão para o node do contêiner do Mineirão pela entrada padrão (não aparecem em `ps` nem na tela).
set -euo pipefail
MODO="${1:-ver}"
cd /opt/mineirao
ler() { sed -n "s/^$1=//p" .env | tail -1; }
TOK="$(ler IA_WEBHOOK_TOKEN)"
[[ -n "$(ler EVOLUTION_KEY)" && -n "$(ler EVOLUTION_INSTANCE)" ]] || { echo "Falta EVOLUTION_KEY/EVOLUTION_INSTANCE no .env (deploy/prod-2/evolution.sh)" >&2; exit 1; }
if [[ "$MODO" == ligar ]]; then
  [[ -n "$TOK" ]] || { echo "Falta IA_WEBHOOK_TOKEN no .env: rode deploy/prod-2/ia-n8n.sh antes." >&2; exit 1; }
  ativo="$(docker exec -i infra-postgres psql -U postgres -d n8n -At <<'SQL' | grep -v '^SET$' || true
SET default_transaction_read_only = on;
SELECT active FROM workflow_entity WHERE id = 'mineiraoIAwf0001';
SQL
)"
  [[ "$ativo" == t ]] || { echo "O fluxo \"mineirao - 01 - entrada do whatsapp\" não está ativo no n8n: ative os fluxos antes (ia-n8n.sh --ativar ou pela tela do n8n)." >&2; exit 1; }
fi
printf '%s\n%s\n%s\n' "$(ler EVOLUTION_KEY)" "$(ler EVOLUTION_INSTANCE)" "$TOK" | docker exec -i -e MODO="$MODO" mineirao-web node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", async () => {
    const [chave, inst, tok] = s.split("\n");
    const U = "http://infra-evolution:8080", H = { apikey: chave, "content-type": "application/json" };
    const modo = process.env.MODO;
    if (modo !== "ver") {
      const url = "http://infra-n8n:5678/webhook/mineirao-whatsapp/" + tok;
      const corpo = { webhook: { enabled: modo === "ligar", url, webhookByEvents: false, webhookBase64: false, events: ["MESSAGES_UPSERT"] } };
      const r = await fetch(`${U}/webhook/set/${encodeURIComponent(inst)}`, { method: "POST", headers: H, body: JSON.stringify(corpo) });
      console.log(`webhook/set (${modo}):`, r.status);
      if (!r.ok) process.exitCode = 1;
    }
    const f = await fetch(`${U}/webhook/find/${encodeURIComponent(inst)}`, { headers: H });
    const j = await f.json().catch(() => ({}));
    const w = j && (j.webhook || j);
    // o endereço tem o token: só mostra para onde aponta, sem o token
    const destino = String(w?.url || "").replace(/(mineirao-whatsapp\/)[^/?#]+/, "$1<token>");
    console.log("webhook da instância:", JSON.stringify({ ligado: Boolean(w?.enabled), destino: destino || null, eventos: w?.events || [] }));
  });'
