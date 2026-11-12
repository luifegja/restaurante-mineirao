#!/usr/bin/env bash
# deploy/prod-2/evolution.sh — prepara o WhatsApp do Mineirão na Evolution da infra (uma vez; rodar de novo
# não estraga nada). Depois disso, o gerente conecta o número pela tela "Conectar WhatsApp" do painel.
#
#   1. WHATSAPP_AUTOMATICO=0 no .env: conectar o número NÃO manda mensagem automática a cliente
#   2. instância "mineirao" (Baileys, ignora grupos, sem histórico, sem ponte com o Chatwoot), criada com a
#      chave GLOBAL da infra, lida no servidor e nunca impressa
#   3. a chave DA INSTÂNCIA vai para /opt/mineirao/.env (EVOLUTION_URL/INSTANCE/KEY); valor existente não é trocado
#   4. recria o mineirao-web para ler o .env novo
#
# Rode DEPOIS de publicar um código que tenha api/whatsapp.js (o anterior não respeitava WHATSAPP_AUTOMATICO).
# Quem roda é uma pessoa (Vítor ou Luiz): o modo automático do Claude não usa a chave global da Evolution.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
. "$AQUI/_alvo.sh"

no_servidor 'docker exec mineirao-web test -f /app/api/whatsapp.js' || { echo "O código no ar ainda não tem a tela WhatsApp: rode deploy/prod-2/publica.sh antes." >&2; exit 1; }

roda_script <<'NO_SERVIDOR'
set -euo pipefail
cd /opt/mineirao
tem() { grep -q "^$1=." .env; }
poe() { tem "$1" && return 0; if grep -q "^$1=\$" .env; then sed -i "s|^$1=\$|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }

# antes de tudo: o envio automático aos clientes fica DESLIGADO (o código novo respeita esta chave)
grep -q '^WHATSAPP_AUTOMATICO=' .env || printf '%s\n' '# 0 = conectar o número não manda mensagem automática a cliente (api/notificar.js). 1 quando a dona liberar.' 'WHATSAPP_AUTOMATICO=0' >> .env

if tem EVOLUTION_KEY; then echo "EVOLUTION_KEY já existe no .env: instância não recriada"; else
  TOKEN="$(sed -n 's/^EVOLUTION_API_KEY=//p' /opt/infra/.env | tr -d '\n' | docker exec -i mineirao-web node -e '
    let k = ""; process.stdin.on("data", (d) => (k += d)).on("end", async () => {
      const U = "http://infra-evolution:8080", H = { apikey: k, "content-type": "application/json" };
      const lista = await fetch(U + "/instance/fetchInstances?instanceName=mineirao", { headers: H }).then((r) => r.ok ? r.json() : []).catch(() => []);
      const existe = (Array.isArray(lista) ? lista : [lista]).find((i) => i && (i.name === "mineirao" || i.instanceName === "mineirao"));
      if (existe) { if (!existe.token) { console.error("instância mineirao existe sem token legível"); process.exit(1); } console.error("instância mineirao já existia: reaproveitada"); process.stdout.write(existe.token); return; }
      const r = await fetch(U + "/instance/create", { method: "POST", headers: H, body: JSON.stringify({
        instanceName: "mineirao", integration: "WHATSAPP-BAILEYS", qrcode: false,
        groupsIgnore: true, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false, rejectCall: false }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { console.error("create falhou:", r.status, JSON.stringify(j).replace(/[0-9A-F]{8}-[0-9A-F-]{27}|[0-9a-f]{20,}/gi, "<x>").slice(0, 300)); process.exit(1); }
      const tok = typeof j.hash === "string" ? j.hash : j.hash?.apikey;
      if (!tok) { console.error("create sem hash na resposta"); process.exit(1); }
      console.error("instância mineirao criada:", j.instance?.status || "");
      process.stdout.write(tok);
    });')"
  [ -n "$TOKEN" ] || { echo "sem token da instância" >&2; exit 1; }
  poe EVOLUTION_URL "http://infra-evolution:8080"
  poe EVOLUTION_INSTANCE "mineirao"
  poe EVOLUTION_KEY "$TOKEN"
  unset TOKEN
fi
chmod 600 .env

# conferência com a chave DA INSTÂNCIA (a mesma que o painel vai usar)
sed -n 's/^EVOLUTION_KEY=//p' .env | tr -d '\n' | docker exec -i mineirao-web node -e '
  let k = ""; process.stdin.on("data", (d) => (k += d)).on("end", async () => {
    const r = await fetch("http://infra-evolution:8080/instance/connectionState/mineirao", { headers: { apikey: k } });
    const j = await r.json().catch(() => ({}));
    console.log("connectionState com a chave da instância:", r.status, j?.instance?.state ?? j?.state);
    const f = await fetch("http://infra-evolution:8080/instance/fetchInstances?instanceName=mineirao", { headers: { apikey: k } });
    console.log("fetchInstances com a chave da instância:", f.status);
  });'
echo "variáveis no .env: $(grep -oE '^(EVOLUTION_[A-Z]+|WHATSAPP_AUTOMATICO)=.' .env | cut -d= -f1 | tr '\n' ' ') | WHATSAPP_AUTOMATICO=$(sed -n 's/^WHATSAPP_AUTOMATICO=//p' .env)"

# o contêiner só lê o .env ao ser criado
cd /opt/mineirao && docker compose up -d </dev/null 2>&1 | tail -2
for i in $(seq 1 30); do [ "$(docker inspect -f '{{.State.Health.Status}}' mineirao-web)" = healthy ] && break; sleep 2; done
echo "mineirao-web: $(docker inspect -f '{{.State.Health.Status}}' mineirao-web)"
docker logs mineirao-web 2>&1 | tail -1
NO_SERVIDOR
