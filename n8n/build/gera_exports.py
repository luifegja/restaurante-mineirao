"""
Gera n8n/exports/*.json a partir de n8n/build/fluxos.py.

    python3 n8n/build/gera_exports.py          # todos
    python3 n8n/build/gera_exports.py 10 11    # só alguns

Os exports saem sem segredo: credenciais por id fixo + nome, token dos webhooks como placeholder
(MINEIRAO_WEBHOOK_TOKEN; o importador deploy/prod-2/ia-n8n.sh troca no servidor).

Todo Code node passa por `node --check` ANTES de o export ser escrito (armadilha do AdvoTrack: um `\\n` virou
quebra de linha dentro de string JS e foi para produção). Sem `node` no PATH (caso do advotrack-prod), a checagem
roda num contêiner descartável node:22, sem rede, em lote. Sem node e sem docker, ABORTA: não finge que checou.
"""
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from n8nlib import dump, FILES  # noqa: E402
from fluxos import TODOS  # noqa: E402

OUT = os.path.normpath(os.path.join(HERE, "..", "exports"))
IMAGEM = "node:22.23.4-alpine"


def code_nodes(wf):
    return [(n["name"], n["parameters"]["jsCode"]) for n in wf.to_json()["nodes"] if n["type"] == "n8n-nodes-base.code"]


def checa_js(lote):
    if not lote:
        return
    tmp = tempfile.mkdtemp(prefix="js-check-")
    try:
        arquivos = []
        for i, (key, nome, js) in enumerate(lote):
            fn = f"{key}__{i:03d}.js"
            with open(os.path.join(tmp, fn), "w", encoding="utf-8") as f:
                f.write("(async function(){" + chr(10) + js + chr(10) + "})")  # Code node = corpo de função async
            arquivos.append((key, nome, fn))
        quebrados = []
        if shutil.which("node"):
            modo = "node local"
            for key, nome, fn in arquivos:
                r = subprocess.run(["node", "--check", os.path.join(tmp, fn)], capture_output=True, text=True)
                if r.returncode:
                    quebrados.append((key, nome, (r.stderr.strip().splitlines() or ["?"])[-1]))
        elif shutil.which("docker"):
            modo = "docker " + IMAGEM
            os.chmod(tmp, 0o755)
            for _, _, fn in arquivos:
                os.chmod(os.path.join(tmp, fn), 0o644)
            script = 'cd /w; for f in *.js; do if out=$(node --check "$f" 2>&1); then echo "OK $f"; else echo "ERR $f $(printf %s "$out" | grep -m1 SyntaxError)"; fi; done'
            r = subprocess.run(["docker", "run", "--rm", "--network", "none", "-v", f"{tmp}:/w:ro", IMAGEM, "sh", "-c", script],
                               capture_output=True, text=True, timeout=300)
            vistos = {}
            for linha in r.stdout.splitlines():
                partes = linha.split(" ", 2)
                if len(partes) >= 2:
                    vistos[partes[1]] = partes
            for key, nome, fn in arquivos:
                p = vistos.get(fn)
                if not p:
                    sys.exit(f"node --check não respondeu por {fn}: {r.stderr.strip()[:300]}")
                if p[0] == "ERR":
                    quebrados.append((key, nome, p[2] if len(p) > 2 else "?"))
        else:
            sys.exit("nem node nem docker: impossível checar os Code nodes — export abortado")
        if quebrados:
            for key, nome, erro in quebrados:
                print(f"{key}: JS INVÁLIDO no nó '{nome}': {erro}", file=sys.stderr)
            sys.exit(f"export abortado — {len(quebrados)} Code node(s) com JS inválido")
        print(f"{len(lote)} Code node(s) ok ({modo})")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main(keys):
    keys = keys or list(TODOS)
    wfs = {k: TODOS[k]() for k in keys}
    checa_js([(k, nome, js) for k, wf in wfs.items() for nome, js in code_nodes(wf)])
    os.makedirs(OUT, exist_ok=True)
    for k, wf in wfs.items():
        caminho = os.path.join(OUT, FILES[k])
        dump(caminho, wf.to_json())
        print(f"{k}: {len(wf.nodes)} nós -> {os.path.relpath(caminho)}")


if __name__ == "__main__":
    main(sys.argv[1:])
