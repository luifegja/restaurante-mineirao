"""
Monta a pasta que a CLI do n8n importa (`n8n import:credentials` e `n8n import:workflow --separate`):

    API_TOKEN=... IA_WEBHOOK_TOKEN=... python3 prepara_importacao.py --exports n8n/exports --saida /tmp/x

- credenciais.json: as duas credenciais com o API_TOKEN (texto puro; a CLI cifra com a chave do n8n ao importar)
    mineirao-api  (Header Auth: Authorization: Bearer <API_TOKEN>)  → rotas /api/v1/ia/* da API
    mineirao-llm  (OpenAI: chave = API_TOKEN, URL = proxy da API)   → a chave da OpenAI nunca entra no n8n
- workflows/*.json: os exports com o placeholder MINEIRAO_WEBHOOK_TOKEN trocado pelo IA_WEBHOOK_TOKEN.

Segredo só por variável de ambiente (argumento aparece no `ps`); a pasta de saída sai com permissão 700/600.
Usado por deploy/prod-2/ia-n8n.sh (no prod-2) e por testes/n8n/roda.sh (ensaio local).
"""
import argparse
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from n8nlib import API, CRED_API, CRED_LLM, TOKEN_PLACEHOLDER  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exports", required=True)
    ap.add_argument("--saida", required=True)
    ap.add_argument("--legivel", action="store_true", help="arquivos 644 (só no ensaio: a CLI roda como outro usuário)")
    a = ap.parse_args()
    api_token = os.environ.get("API_TOKEN", "").strip()
    wh = os.environ.get("IA_WEBHOOK_TOKEN", "").strip()
    if not api_token:
        sys.exit("API_TOKEN vazio")
    if not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", wh or ""):
        sys.exit("IA_WEBHOOK_TOKEN ausente ou com caractere fora de [A-Za-z0-9_-] (vai no caminho do webhook)")
    os.umask(0o022 if a.legivel else 0o077)
    os.makedirs(os.path.join(a.saida, "workflows"), exist_ok=True)
    (api_c,), (llm_c,) = CRED_API.values(), CRED_LLM.values()
    creds = [
        {"id": api_c["id"], "name": api_c["name"], "type": "httpHeaderAuth",
         "data": {"name": "Authorization", "value": "Bearer " + api_token}},
        {"id": llm_c["id"], "name": llm_c["name"], "type": "openAiApi",
         "data": {"apiKey": api_token, "url": API + "/v1/llm", "header": False}},
    ]
    with open(os.path.join(a.saida, "credenciais.json"), "w", encoding="utf-8") as f:
        json.dump(creds, f)
    n = 0
    for caminho in sorted(glob.glob(os.path.join(a.exports, "*.json"))):
        txt = open(caminho, encoding="utf-8").read().replace(TOKEN_PLACEHOLDER, wh)
        wf = json.loads(txt)
        wf["active"] = False
        with open(os.path.join(a.saida, "workflows", os.path.basename(caminho)), "w", encoding="utf-8") as f:
            json.dump(wf, f, ensure_ascii=False)
        n += 1
    print(f"{n} workflows e 2 credenciais prontos para importar")


if __name__ == "__main__":
    main()
