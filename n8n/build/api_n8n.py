"""
API pública do n8n (no próprio prod-2: http://127.0.0.1:5678/api/v1), para o que a CLI não faz com o n8n no ar:
ativar/desativar (a CLI só vale depois de reiniciar o n8n) e atualizar workflow ativo sem desativá-lo
(`n8n import:workflow` desativa tudo que importa). Chave: N8N_API_KEY no ambiente (vem do .env do Mineirão;
criada pelo Vítor em n8n → Settings → n8n API). Usado por deploy/prod-2/ia-n8n.sh.

    N8N_API_KEY=... python3 api_n8n.py ativar | desativar | atualizar <pasta-de-workflows> | listar
"""
import glob
import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("N8N_API_URL", "http://127.0.0.1:5678/api/v1").rstrip("/")
KEY = os.environ.get("N8N_API_KEY", "").strip()
# ordem de ativação: quem é chamado antes de quem chama; o 01 (porta de entrada) por último
ORDEM = ["mineiraoIAwfERR0", "mineiraoIAwf0011", "mineiraoIAwf0003", "mineiraoIAwf0010", "mineiraoIAwf0013", "mineiraoIAwf0001"]


def api(metodo, caminho, corpo=None):
    dados = json.dumps(corpo).encode() if corpo is not None else None
    req = urllib.request.Request(BASE + caminho, data=dados, method=metodo,
                                 headers={"X-N8N-API-KEY": KEY, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            t = r.read().decode()
            return r.status, (json.loads(t) if t else {})
    except urllib.error.HTTPError as e:
        return e.code, {"erro": e.read().decode("utf-8", "replace")[:300]}


def ativo(wid):
    st, r = api("GET", f"/workflows/{wid}")
    return st, bool(r.get("active")) if st == 200 else None


def ativar(ligar=True):
    for wid in (ORDEM if ligar else list(reversed(ORDEM))):
        st, r = api("POST", f"/workflows/{wid}/{'activate' if ligar else 'deactivate'}")
        _, agora = ativo(wid)
        ok = st == 200 and agora is ligar
        print(f"{'ativado' if ligar else 'desativado'} {wid}: {'ok' if ok else 'FALHOU ' + str(st) + ' ' + str(r.get('erro', ''))[:160]}")
        if not ok:
            sys.exit(1)


def atualizar(pasta):
    for caminho in sorted(glob.glob(os.path.join(pasta, "*.json"))):
        wf = json.load(open(caminho, encoding="utf-8"))
        wid = wf["id"]
        st, estava = ativo(wid)
        if st != 200:
            sys.exit(f"{wid} não existe no n8n: a primeira importação é pela CLI (ia-n8n.sh sem workflows ativos)")
        corpo = {k: wf[k] for k in ("name", "nodes", "connections", "settings")}
        st, r = api("PUT", f"/workflows/{wid}", corpo)
        if st != 200:
            sys.exit(f"{wid}: PUT respondeu {st} {r.get('erro', '')[:200]}")
        # armadilha herdada do imobtrack: o PUT pode devolver o workflow desativado
        if estava:
            api("POST", f"/workflows/{wid}/activate")
        _, agora = ativo(wid)
        print(f"atualizado {wf['name']}: {'ativo' if agora else 'inativo'}" + (" (ATENÇÃO: estava ativo)" if estava and not agora else ""))


def listar():
    for wid in ORDEM:
        st, r = api("GET", f"/workflows/{wid}")
        print(f"{wid}: " + (f"{r.get('name')} · {'ATIVO' if r.get('active') else 'inativo'}" if st == 200 else f"não encontrado ({st})"))


if __name__ == "__main__":
    if not KEY:
        sys.exit("N8N_API_KEY vazio")
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "ativar":
        ativar(True)
    elif cmd == "desativar":
        ativar(False)
    elif cmd == "atualizar" and len(sys.argv) > 2:
        atualizar(sys.argv[2])
    elif cmd == "listar":
        listar()
    else:
        sys.exit(__doc__)
