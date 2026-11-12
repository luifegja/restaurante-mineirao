"""
Biblioteca para gerar os exports do n8n (n8n/exports/*.json) a partir de código. Mesmo método do
imobtrack/advotrack (n8n/build/n8nlib.py de lá), enxuto para o Mineirão: aqui a regra de negócio está na
API (/api/v1/ia/*), então os nós são quase só HTTP para a API, ifs, esperas e o agente.

Regras que este arquivo faz valer por construção:
- toda chamada à API usa a credencial `mineirao-api` (Bearer API_TOKEN) e o endereço interno do contêiner
  (`http://mineirao-web:8788`, rede docker `infra` do prod-2); nenhum token no JSON;
- o modelo passa pela credencial `mineirao-llm` (proxy OpenAI-compatível da API: a chave da OpenAI fica no
  servidor, nunca no n8n);
- ids fixos de workflow e de credencial (a importação pela CLI do n8n mantém o id do arquivo), então os nós
  Execute Workflow e o Error Workflow já apontam certo no export;
- o token do caminho dos webhooks sai como placeholder (MINEIRAO_WEBHOOK_TOKEN) e o importador troca pelo
  IA_WEBHOOK_TOKEN do .env do servidor;
- `\\n` em JS gerado: escrever com chr(92)+"n" ou em string crua; o gerador passa todo Code node por `node --check`.
"""
import hashlib
import json
import uuid

API = "http://mineirao-web:8788/api"
TOKEN_PLACEHOLDER = "MINEIRAO_WEBHOOK_TOKEN"

CRED_API = {"httpHeaderAuth": {"id": "mineiraoIAcred01", "name": "mineirao-api"}}
CRED_LLM = {"openAiApi": {"id": "mineiraoIAcred02", "name": "mineirao-llm"}}

WF_IDS = {
    "01": "mineiraoIAwf0001",
    "03": "mineiraoIAwf0003",
    "10": "mineiraoIAwf0010",
    "11": "mineiraoIAwf0011",
    "13": "mineiraoIAwf0013",
    "ERR": "mineiraoIAwfERR0",
}
WF_NAMES = {
    "01": "mineirao - 01 - entrada do whatsapp",
    "03": "mineirao - 03 - atendente",
    "10": "mineirao - 10 - pipeline IA",
    "11": "mineirao - 11 - envio picotado",
    "13": "mineirao - 13 - vigia",
    "ERR": "mineirao - ERR - erro do n8n",
}
FILES = {
    "01": "01-entrada-do-whatsapp.json",
    "03": "03-atendente.json",
    "10": "10-pipeline-ia.json",
    "11": "11-envio-picotado.json",
    "13": "13-vigia.json",
    "ERR": "ERR-erro-do-n8n.json",
}

# corpo JSON com conversa_id + id desta execução (a trava da conversa é o id da execução)
def corpo(conversa_expr, extra=""):
    return "={{ JSON.stringify({ conversa_id: " + conversa_expr + ", execucao: String($execution.id)" + (", " + extra if extra else "") + " }) }}"


def _id(name):
    h = hashlib.sha1(name.encode("utf-8")).hexdigest()
    return str(uuid.UUID(h[:32]))


class Workflow:
    def __init__(self, key, save_success="all", save_error="all", callers=None):
        self.key = key
        self.nodes = []
        self.conns = {}
        self.names = set()
        self.settings = {
            "executionOrder": "v1",
            "saveDataErrorExecution": save_error,
            "saveDataSuccessExecution": save_success,
            "saveManualExecutions": True,
            "timezone": "America/Sao_Paulo",
        }
        if key != "ERR":
            self.settings["errorWorkflow"] = WF_IDS["ERR"]
        if callers is not None:
            # só quem de fato chama este sub-workflow (o n8n é compartilhado com outros projetos)
            self.settings["callerPolicy"] = "workflowsFromAList"
            self.settings["callerIds"] = ",".join(WF_IDS[c] for c in callers)

    def node(self, name, ntype, version, params=None, pos=(0, 0), creds=None, on_error=None, retry=None,
             wait_between=None, execute_once=None, always_output=None, notes=None, webhook_id=None):
        assert name not in self.names, "nó duplicado: " + name
        self.names.add(name)
        n = {"parameters": params or {}, "id": _id(self.key + ":" + name), "name": name, "type": ntype,
             "typeVersion": version, "position": [int(pos[0]), int(pos[1])]}
        if creds:
            n["credentials"] = creds
        if on_error:
            n["onError"] = on_error
        if retry:
            n["retryOnFail"] = True
            n["maxTries"] = retry
            if wait_between:
                n["waitBetweenTries"] = wait_between
        if execute_once:
            n["executeOnce"] = True
        if always_output:
            n["alwaysOutputData"] = True
        if notes:
            n["notes"] = notes
            n["notesInFlow"] = True
        if webhook_id:
            n["webhookId"] = webhook_id
        self.nodes.append(n)
        return name

    def sticky(self, content, pos, width=420, height=220):
        self.nodes.append({"parameters": {"content": content, "width": width, "height": height},
                           "id": _id(self.key + ":sticky:" + content[:40]),
                           "name": "Nota " + hashlib.sha1(content.encode()).hexdigest()[:6],
                           "type": "n8n-nodes-base.stickyNote", "typeVersion": 1, "position": [int(pos[0]), int(pos[1])]})

    def link(self, src, dst, out=0, inp=0, kind="main"):
        assert src in self.names, "origem inexistente: " + src
        assert dst in self.names, "destino inexistente: " + dst
        outs = self.conns.setdefault(src, {}).setdefault(kind, [])
        while len(outs) <= out:
            outs.append([])
        outs[out].append({"node": dst, "type": kind, "index": inp})

    def chain(self, *names):
        for a, b in zip(names, names[1:]):
            self.link(a, b)

    def to_json(self):
        return {"name": WF_NAMES[self.key], "id": WF_IDS[self.key], "active": False, "nodes": self.nodes,
                "connections": self.conns, "settings": self.settings, "pinData": {},
                "meta": {"templateCredsSetupCompleted": True}, "tags": []}


# --- fábricas ---------------------------------------------------------------------------------------
def api(wf, name, path, body_expr, pos, method="POST", **kw):
    """POST JSON para a API do Mineirão. Falha (depois das tentativas) derruba a execução: o workflow ERR
    solta a trava e passa a conversa para a equipe (regra de negócio nunca vira erro: a API devolve
    {ok:false, motivo})."""
    p = {"method": method, "url": API + path, "authentication": "predefinedCredentialType",
         "nodeCredentialType": "httpHeaderAuth", "options": {"timeout": 90000}}
    if body_expr is not None:
        p.update({"sendBody": True, "specifyBody": "json", "jsonBody": body_expr})
    kw.setdefault("retry", 3)
    kw.setdefault("wait_between", 2000)
    return wf.node(name, "n8n-nodes-base.httpRequest", 4.3, p, pos, creds=CRED_API, **kw)


def code(wf, name, js, pos, **kw):
    return wf.node(name, "n8n-nodes-base.code", 2, {"jsCode": js}, pos, **kw)


def if_node(wf, name, conditions, pos, combinator="and", **kw):
    return wf.node(name, "n8n-nodes-base.if", 2.2, {
        "conditions": {"options": {"version": 2, "leftValue": "", "caseSensitive": True, "typeValidation": "loose"},
                       "conditions": conditions, "combinator": combinator},
        "options": {}}, pos, **kw)


def cond_true(cid, expr):
    return {"id": cid, "leftValue": "={{ " + expr + " }}", "rightValue": True,
            "operator": {"type": "boolean", "operation": "true", "singleValue": True}}


def cond_eq(cid, expr, value):
    return {"id": cid, "leftValue": "={{ " + expr + " }}", "rightValue": value,
            "operator": {"type": "string", "operation": "equals"}}


def cond_gt(cid, expr, value):
    return {"id": cid, "leftValue": "={{ " + expr + " }}", "rightValue": value,
            "operator": {"type": "number", "operation": "gt"}}


def switch(wf, name, rules, pos, fallback=None, **kw):
    values = []
    for key, conds in rules:
        values.append({"conditions": {"options": {"version": 2, "leftValue": "", "caseSensitive": True, "typeValidation": "loose"},
                                      "conditions": conds, "combinator": "and"},
                       "renameOutput": True, "outputKey": key})
    opts = {"fallbackOutput": "extra", "renameFallbackOutput": fallback} if fallback else {}
    return wf.node(name, "n8n-nodes-base.switch", 3.2, {"rules": {"values": values}, "options": opts}, pos, **kw)


def wait_seconds(wf, name, amount_expr, pos, **kw):
    return wf.node(name, "n8n-nodes-base.wait", 1.1, {"resume": "timeInterval", "amount": amount_expr, "unit": "seconds"},
                   pos, webhook_id=_id(wf.key + ":wait:" + name), **kw)


def noop(wf, name, pos, **kw):
    return wf.node(name, "n8n-nodes-base.noOp", 1, {}, pos, **kw)


def execute_workflow(wf, name, target, inputs, pos, wait=True, each=False, **kw):
    """inputs: lista de (nome, expressão, tipo)."""
    opts = {} if wait else {"waitForSubWorkflow": False}
    p = {"workflowId": {"__rl": True, "value": WF_IDS[target], "mode": "list", "cachedResultName": WF_NAMES[target]},
         "workflowInputs": {"mappingMode": "defineBelow", "value": {n: v for n, v, _ in inputs}, "matchingColumns": [],
                            "schema": [{"id": n, "displayName": n, "type": t, "required": False, "display": True,
                                        "canBeUsedToMatch": True, "removed": False} for n, _, t in inputs],
                            "attemptToConvertTypes": False, "convertFieldsToString": True},
         "options": opts}
    if each:
        p["mode"] = "each"
    return wf.node(name, "n8n-nodes-base.executeWorkflow", 1.2, p, pos, **kw)


def trigger_subworkflow(wf, name, example, pos):
    return wf.node(name, "n8n-nodes-base.executeWorkflowTrigger", 1.1,
                   {"inputSource": "jsonExample", "jsonExample": json.dumps(example, ensure_ascii=False, indent=2)}, pos)


def webhook(wf, name, path, pos):
    return wf.node(name, "n8n-nodes-base.webhook", 2.1,
                   {"httpMethod": "POST", "path": path, "responseMode": "onReceived", "options": {}},
                   pos, webhook_id=_id(wf.key + ":webhook:" + name))


def dump(path, obj):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")
