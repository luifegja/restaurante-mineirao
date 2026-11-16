"""
Os workflows da IA do WhatsApp do Mineirão (specs em n8n/specs/). Cada função monta um Workflow.
Caminho de uma mensagem: Evolution → 01 → 10 (trava, espera, lote, mídia, contexto) → 03 (agente) → 10 (turno,
conferência) → 11 (envio uma a uma) → 10 (concluir; mensagem nova → 10 de novo). 13 a cada minuto; ERR em erro.
"""
from n8nlib import (Workflow, api, code, if_node, cond_true, cond_gt, switch, cond_eq, wait_seconds, noop,
                    execute_workflow, trigger_subworkflow, webhook, corpo, TOKEN_PLACEHOLDER, CRED_API, CRED_LLM, API)

T10 = "Quando chamado"


def wf01():
    # Recebe TODA mensagem do número (Evolution, MESSAGES_UPSERT) e o "Testar IA" do painel. O corpo da
    # Evolution traz a apikey da instância: esta execução NÃO é salva, nem com erro (o que importa fica na API).
    wf = Workflow("01", save_success="none", save_error="none")
    wf.sticky("## Entrada do WhatsApp\nA Evolution manda cada mensagem (MESSAGES_UPSERT) para o webhook com o token no caminho.\n"
              "A API decide tudo (cliente, eco da IA, equipe respondendo pelo celular, IA desligada, modo de teste) e devolve\n"
              "as conversas que a IA deve responder. **Execuções não são salvas**: o corpo da Evolution traz a apikey da instância.",
              (-60, -260), width=640, height=200)
    webhook(wf, "Webhook WhatsApp", "mineirao-whatsapp/" + TOKEN_PLACEHOLDER, (0, 0))
    api(wf, "Registrar na API", "/v1/ia/entrada", "={{ JSON.stringify($json.body || {}) }}", (240, 0))
    code(wf, "Conversas a responder", "const r = $input.first().json || {};\n"
         "return (Array.isArray(r.processar) ? r.processar : []).map((id) => ({ json: { conversa_id: String(id) } }));", (480, 0))
    execute_workflow(wf, "Pipeline (WF-10)", "10", [("conversa_id", "={{ $json.conversa_id }}", "string")], (720, 0), wait=False, each=True)
    wf.chain("Webhook WhatsApp", "Registrar na API", "Conversas a responder", "Pipeline (WF-10)")

    webhook(wf, "Webhook Testar IA", "mineirao-teste/" + TOKEN_PLACEHOLDER, (0, 260))
    code(wf, "Conversa de teste", "const b = $input.first().json.body || {};\n"
         "const id = String(b.conversa_id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40);\n"
         "return id ? [{ json: { conversa_id: id } }] : [];", (240, 260))
    execute_workflow(wf, "Pipeline teste (WF-10)", "10", [("conversa_id", "={{ $json.conversa_id }}", "string")], (480, 260), wait=False, each=True)
    wf.chain("Webhook Testar IA", "Conversa de teste", "Pipeline teste (WF-10)")
    return wf


def wf10():
    wf = Workflow("10", callers=["01", "10", "13"])
    C = "$('" + T10 + "').first().json.conversa_id"
    wf.sticky("## Pipeline de uma resposta\nTrava da conversa (id desta execução) → espera o cliente terminar de digitar → reivindica o lote →\n"
              "lê áudio/foto → monta o contexto (a API recusa se a conversa foi pausada) → agente (WF-03) → turno com as\n"
              "guardas (API) → confere antes de enviar (mensagem nova = reprocessa, no máx. 2×) → envio (WF-11) → concluir.\n"
              "Erro em qualquer passo: o workflow ERR solta a trava e passa a conversa para a equipe.",
              (-60, -300), width=900, height=220)
    trigger_subworkflow(wf, T10, {"conversa_id": "abc123"}, (0, 0))
    api(wf, "Travar", "/v1/ia/travar", corpo(C), (220, 0))
    if_node(wf, "Conseguiu a trava?", [cond_true("c1", "$json.conseguiu === true")], (440, 0))
    noop(wf, "Outra execução cuida", (660, 160))
    api(wf, "Esperar o cliente", "/v1/ia/espera", corpo(C, "iteracao: $runIndex"), (660, 0))
    if_node(wf, "Ainda digitando?", [cond_gt("c1", "Number($json.esperar) || 0", 0)], (880, 0))
    wait_seconds(wf, "Aguardar", "={{ Math.min(60, Math.max(1, Number($json.esperar) || 1)) }}", (880, -180))
    if_node(wf, "Tem mensagem?", [cond_gt("c1", "Number($json.pendentes) || 0", 0)], (1100, 0))
    api(wf, "Nada a fazer", "/v1/ia/concluir", corpo(C), (1320, 160))
    api(wf, "Reivindicar lote", "/v1/ia/lote", corpo(C), (1320, 0))
    if_node(wf, "Lote tem mensagem?", [cond_gt("c1", "Number($json.mensagens) || 0", 0)], (1540, 0))
    if_node(wf, "Tem mídia?", [cond_gt("c1", "($json.midias || []).length", 0)], (1760, 0))
    code(wf, "Separar mídias", "return ($input.first().json.midias || []).map((id) => ({ json: { mensagem_id: String(id) } }));", (1980, -180))
    api(wf, "Ler mídia", "/v1/ia/midia", "={{ JSON.stringify({ mensagem_id: $json.mensagem_id }) }}", (2200, -180), retry=2)
    code(wf, "Mídias lidas", "return [{ json: { lidas: $input.all().length } }];", (2420, -180))
    api(wf, "Montar contexto", "/v1/ia/contexto", corpo(C), (2640, 0))
    if_node(wf, "Contexto ok?", [cond_true("c1", "$json.ok === true")], (2860, 0))
    execute_workflow(wf, "Atendente (WF-03)", "03", [
        ("conversa_id", "={{ " + C + " }}", "string"),
        ("execucao", "={{ String($execution.id) }}", "string"),
        ("system", "={{ $json.system }}", "string"),
        ("entrada", "={{ $json.entrada }}", "string"),
        ("modelo", "={{ $json.modelo }}", "string"),
        ("max_tokens", "={{ $json.max_tokens }}", "number"),
    ], (3080, 0))
    api(wf, "Fechar o turno", "/v1/ia/turno",
        corpo(C, "saida: $json.saida ?? null, erro: $json.erro ?? null, ferramentas: $json.ferramentas || []"), (3300, 0))
    switch(wf, "Tipo de turno", [
        ("enviar", [cond_eq("s1", "$json.acao === 'enviar' || $json.acao === 'humano' ? 'sim' : 'nao'", "sim")]),
        ("silencio", [cond_eq("s2", "$json.acao", "silencio")]),
    ], (3520, 0), fallback="abortar")
    api(wf, "Conferir antes de enviar", "/v1/ia/pre-envio", corpo(C), (3740, -100))
    switch(wf, "Pode enviar?", [
        ("enviar", [cond_eq("s1", "$json.acao", "enviar")]),
        ("reprocessar", [cond_eq("s2", "$json.acao", "reprocessar")]),
    ], (3960, -100), fallback="abortar")
    if_node(wf, "Ainda pode reprocessar?", [cond_true("c1", "$runIndex < 2")], (4180, 60))
    api(wf, "Devolver o lote", "/v1/ia/devolver", corpo(C), (4400, 160))
    execute_workflow(wf, "Envio picotado (WF-11)", "11", [
        ("conversa_id", "={{ " + C + " }}", "string"),
        ("execucao", "={{ String($execution.id) }}", "string"),
        ("mensagens", "={{ $('Fechar o turno').last().json.mensagens }}", "array"),
        ("ritmo", "={{ $('Montar contexto').last().json.ritmo }}", "number"),
    ], (4400, -100))
    api(wf, "Concluir", "/v1/ia/concluir", corpo(C), (4620, 0))
    if_node(wf, "Chegou mensagem nova?", [cond_gt("c1", "Number($json.pendentes) || 0", 0)], (4840, 0))
    execute_workflow(wf, "De novo (WF-10)", "10", [("conversa_id", "={{ " + C + " }}", "string")], (5060, 0), wait=False)
    noop(wf, "Fim", (3740, 220))

    wf.chain(T10, "Travar", "Conseguiu a trava?")
    wf.link("Conseguiu a trava?", "Esperar o cliente", out=0)
    wf.link("Conseguiu a trava?", "Outra execução cuida", out=1)
    wf.link("Esperar o cliente", "Ainda digitando?")
    wf.link("Ainda digitando?", "Aguardar", out=0)
    wf.link("Aguardar", "Esperar o cliente")
    wf.link("Ainda digitando?", "Tem mensagem?", out=1)
    wf.link("Tem mensagem?", "Reivindicar lote", out=0)
    wf.link("Tem mensagem?", "Nada a fazer", out=1)
    wf.link("Reivindicar lote", "Lote tem mensagem?")
    wf.link("Lote tem mensagem?", "Tem mídia?", out=0)
    wf.link("Lote tem mensagem?", "Fim", out=1)
    wf.link("Tem mídia?", "Separar mídias", out=0)
    wf.link("Tem mídia?", "Montar contexto", out=1)
    wf.chain("Separar mídias", "Ler mídia", "Mídias lidas", "Montar contexto")
    wf.link("Montar contexto", "Contexto ok?")
    wf.link("Contexto ok?", "Atendente (WF-03)", out=0)
    wf.link("Contexto ok?", "Fim", out=1)
    wf.chain("Atendente (WF-03)", "Fechar o turno", "Tipo de turno")
    wf.link("Tipo de turno", "Conferir antes de enviar", out=0)
    wf.link("Tipo de turno", "Concluir", out=1)
    wf.link("Tipo de turno", "Fim", out=2)
    wf.link("Conferir antes de enviar", "Pode enviar?")
    wf.link("Pode enviar?", "Envio picotado (WF-11)", out=0)
    wf.link("Pode enviar?", "Ainda pode reprocessar?", out=1)
    wf.link("Pode enviar?", "Fim", out=2)
    wf.link("Ainda pode reprocessar?", "Devolver o lote", out=0)
    wf.link("Ainda pode reprocessar?", "Envio picotado (WF-11)", out=1)
    wf.link("Devolver o lote", "Esperar o cliente")
    wf.chain("Envio picotado (WF-11)", "Concluir", "Chegou mensagem nova?")
    wf.link("Chegou mensagem nova?", "De novo (WF-10)", out=0)
    return wf


def wf03():
    wf = Workflow("03", callers=["10"])
    T = "Quando chamado pelo WF-10"
    TJ = "$('" + T + "').first().json"
    wf.sticky("## Atendente (agente com ferramentas)\nO prompt vem pronto da API (/v1/ia/contexto). O modelo passa pelo proxy da API (credencial\n"
              "mineirao-llm: o nome do modelo de verdade vem da tela Atendimento IA; o gasto vai para o painel).\n"
              "As ferramentas leem a API (só desta conversa). A saída é JSON e a API aplica as guardas no turno.",
              (-60, -320), width=760, height=200)
    trigger_subworkflow(wf, T, {"conversa_id": "abc123", "execucao": "1", "system": "…", "entrada": "…",
                                "modelo": "mineirao:atendente:abc123", "max_tokens": 900}, (0, 0))
    wf.node("Atendente", "@n8n/n8n-nodes-langchain.agent", 3, {
        "promptType": "define",
        "text": "={{ $json.entrada }}",
        "options": {"systemMessage": "={{ $json.system }}", "maxIterations": 6, "returnIntermediateSteps": True},
    }, (300, 0), retry=2, wait_between=3000, on_error="continueErrorOutput",
        notes="Agente com ferramentas. maxIterations 6: no máximo 5 consultas por turno. Erro (sem chave, teto de gasto, OpenAI fora) sai pela saída de erro e vira 'chamar a equipe' na API.")
    wf.node("Modelo (mineirao-llm)", "@n8n/n8n-nodes-langchain.lmChatOpenAi", 1.3, {
        "model": {"__rl": True, "mode": "id", "value": "={{ " + TJ + ".modelo }}"},
        "responsesApiEnabled": False,
        "options": {"maxTokens": "={{ Number(" + TJ + ".max_tokens) || 900 }}", "responseFormat": "json_object", "timeout": 60000, "maxRetries": 1},
    }, (220, 240), creds=CRED_LLM,
        notes="Proxy da API: 'mineirao:atendente:<conversa>' vira o modelo configurado no painel; teto diário conferido antes.")
    tools = [
        ("consultar_cardapio", "/v1/ia/ferramentas/cardapio", "busca",
         "Procura no cardápio do restaurante: nome do prato, ingrediente ou categoria (vazio = cardápio inteiro). "
         "Devolve descrição, tamanhos, acompanhamentos/opções e o que está esgotado hoje (e preços, só se estiverem liberados).",
         "o que procurar no cardápio: prato, ingrediente ou categoria; vazio para o cardápio inteiro"),
        ("consultar_pedidos", "/v1/ia/ferramentas/pedidos", "codigo",
         "Consulta os pedidos feitos por ESTE cliente (o número desta conversa): status, itens, previsão. "
         "Informe o código (ex.: MN-0123) se o cliente disser; vazio = os últimos pedidos dele.",
         "código do pedido, ex.: MN-0123; vazio para os últimos pedidos deste cliente"),
    ]
    for i, (nome, path, arg, desc, argdesc) in enumerate(tools):
        wf.node(nome, "n8n-nodes-base.httpRequestTool", 4.3, {
            "toolDescription": desc,
            "method": "GET",
            "url": API + path,
            "authentication": "predefinedCredentialType",
            "nodeCredentialType": "httpHeaderAuth",
            "sendQuery": True,
            "queryParameters": {"parameters": [
                {"name": "conversa_id", "value": "={{ " + TJ + ".conversa_id }}"},
                {"name": arg, "value": "={{ $fromAI('" + arg + "', '" + argdesc + "', 'string', '') }}"},
            ]},
            "options": {"timeout": 20000},
        }, (460 + i * 220, 240), creds=CRED_API, retry=2, wait_between=1000)
    code(wf, "Resumo do turno", "const r = $input.first().json || {};\n"
         "const passos = Array.isArray(r.intermediateSteps) ? r.intermediateSteps : [];\n"
         "const ferramentas = passos.map((p) => ({ nome: (p && p.action && p.action.tool) || '?', entrada: (p && p.action && p.action.toolInput) ?? null }));\n"
         "return [{ json: { saida: r.output ?? null, ferramentas } }];", (620, -60))
    code(wf, "Erro do agente", "const e = $input.first().json || {};\n"
         "const msg = (e.error && (e.error.message || e.error.description)) || e.error || e.message || 'o agente falhou';\n"
         "return [{ json: { saida: null, erro: String(msg).slice(0, 300), ferramentas: [] } }];", (620, 100))
    wf.link(T, "Atendente")
    wf.link("Modelo (mineirao-llm)", "Atendente", kind="ai_languageModel")
    for nome, *_ in tools:
        wf.link(nome, "Atendente", kind="ai_tool")
    wf.link("Atendente", "Resumo do turno", out=0)
    wf.link("Atendente", "Erro do agente", out=1)
    return wf


def wf11():
    wf = Workflow("11", callers=["10"])
    T = "Quando chamado pelo WF-10"
    wf.sticky("## Envio picotado\nUma mensagem por vez, com pausa proporcional ao tamanho (ritmo 0,2 no Testar IA) e o 'digitando…'\n"
              "da Evolution. A API grava antes de enviar (o eco não pausa a IA) e recusa se a equipe assumiu no meio:\n"
              "aí o laço para.", (-60, -280), width=700, height=180)
    trigger_subworkflow(wf, T, {"conversa_id": "abc123", "execucao": "1", "mensagens": ["primeira", "segunda"], "ritmo": 1}, (0, 0))
    code(wf, "Bolhas", "const t = $input.first().json || {};\n"
         "const r = Number(t.ritmo); const ritmo = r > 0 && r <= 1 ? r : 1;\n"
         "const msgs = (Array.isArray(t.mensagens) ? t.mensagens : []).map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6);\n"
         "return msgs.map((texto, i) => {\n"
         "  const ms = Math.min(6000, Math.max(i === 0 ? 1500 : 2500, texto.length * 45)) * ritmo;\n"
         "  return { json: { conversa_id: t.conversa_id, execucao: String(t.execucao), texto, indice: i,\n"
         "    espera_s: Math.max(0.2, Math.round(ms / 2 / 100) / 10), digitando_ms: Math.round(ms / 2) } };\n"
         "});", (220, 0))
    wf.node("Uma por vez", "n8n-nodes-base.splitInBatches", 3, {"options": {}}, (440, 0))
    wait_seconds(wf, "Pausa entre mensagens", "={{ $json.espera_s }}", (660, 120))
    api(wf, "Enviar", "/v1/ia/enviar",
        "={{ JSON.stringify({ conversa_id: $json.conversa_id, execucao: $json.execucao, texto: $json.texto, indice: $json.indice, digitando_ms: $json.digitando_ms }) }}",
        (880, 120))
    if_node(wf, "Parar?", [cond_true("c1", "$json.ok === false && ['pausada', 'desligada', 'trava_perdida'].includes($json.motivo)")], (1100, 120))
    noop(wf, "Interrompido", (1320, 260))
    code(wf, "Resultado", "let enviadas = 0, falhas = 0;\n"
         "for (let r = 0; r < 10; r++) {\n"
         "  let itens; try { itens = $('Enviar').all(0, r); } catch (e) { break; }\n"
         "  if (!itens || !itens.length) break;\n"
         "  for (const i of itens) (i.json && i.json.ok ? enviadas++ : falhas++);\n"
         "}\n"
         "return [{ json: { enviadas, falhas } }];", (660, -120), execute_once=True)
    wf.chain(T, "Bolhas", "Uma por vez")
    wf.link("Uma por vez", "Resultado", out=0)
    wf.link("Uma por vez", "Pausa entre mensagens", out=1)
    wf.chain("Pausa entre mensagens", "Enviar", "Parar?")
    wf.link("Parar?", "Interrompido", out=0)
    wf.link("Parar?", "Uma por vez", out=1)
    return wf


def wf13():
    # roda a cada minuto: sem salvar as execuções que deram certo (seriam 1.440 por dia)
    wf = Workflow("13", save_success="none")
    wf.sticky("## Vigia (a cada minuto)\nA API devolve pausas vencidas, travas esquecidas, o estado do WhatsApp (queda só na 2ª leitura)\n"
              "e as conversas com mensagem parada sem ninguém cuidando, que voltam para o pipeline. O 'último sinal do n8n'\n"
              "do painel é esta chamada. Não religa nem desconecta o WhatsApp (isso é com a tela Conectar WhatsApp).",
              (-60, -280), width=760, height=200)
    wf.node("A cada minuto", "n8n-nodes-base.scheduleTrigger", 1.2,
            {"rule": {"interval": [{"field": "minutes", "minutesInterval": 1}]}}, (0, 0))
    api(wf, "Vigiar", "/v1/ia/vigia", "={{ JSON.stringify({}) }}", (220, 0))
    code(wf, "Conversas paradas", "const r = $input.first().json || {};\n"
         "return (Array.isArray(r.presas) ? r.presas : []).map((id) => ({ json: { conversa_id: String(id) } }));", (440, 0))
    execute_workflow(wf, "Pipeline (WF-10)", "10", [("conversa_id", "={{ $json.conversa_id }}", "string")], (660, 0), wait=False, each=True)
    wf.chain("A cada minuto", "Vigiar", "Conversas paradas", "Pipeline (WF-10)")
    return wf


def wferr():
    wf = Workflow("ERR")
    wf.sticky("## Erro do n8n\nTodo workflow mineirao aponta para este. A API solta a trava da execução que morreu, marca o lote\n"
              "e passa a conversa para a equipe (aparece na fila do painel com o motivo 'falha técnica').",
              (-60, -240), width=640, height=160)
    wf.node("Em caso de erro", "n8n-nodes-base.errorTrigger", 1, {}, (0, 0))
    api(wf, "Registrar erro e soltar trava", "/v1/ia/erro",
        "={{ JSON.stringify({ execucao: String(($json.execution && $json.execution.id) || ''), workflow: ($json.workflow && $json.workflow.name) || '', "
        "no: ($json.execution && $json.execution.lastNodeExecuted) || '', mensagem: String(($json.execution && $json.execution.error && $json.execution.error.message) || '').slice(0, 500) }) }}",
        (240, 0))
    wf.chain("Em caso de erro", "Registrar erro e soltar trava")
    return wf


TODOS = {"01": wf01, "03": wf03, "10": wf10, "11": wf11, "13": wf13, "ERR": wferr}
