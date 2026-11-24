"""Teste ponta a ponta das telas (Playwright, Chromium em 375 px): cardápio -> pedido -> acompanhamento -> painel inteiro.

Uso:
    pip install playwright && python -m playwright install chromium
    python testes/e2e.py http://localhost:8788 email-da-dona senha pasta-para-prints [largura]

ATENÇÃO: o teste cria pedidos de verdade ("Teste Playwright", "Balcão Teste"), muda o preço do primeiro
produto para 12,50 e salva configurações. Rode em ambiente local ou de homologação. Em produção, limpe depois.
Sai com código 1 se houver erro de página/console.
"""
import sys, re, random
TEL = '1399' + str(random.randint(1000000, 9999999))
from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip('/'); EMAIL = sys.argv[2]; SENHA = sys.argv[3]; OUT = sys.argv[4]; W = int(sys.argv[5]) if len(sys.argv) > 5 else 375
erros = []
def ouvir(pg, nome):
    pg.on('pageerror', lambda e: erros.append(f'pageerror {nome}: {e}'))
    pg.on('console', lambda m: erros.append(f'console {nome}: {m.text}') if m.type == 'error' and '401' not in m.text and '400' not in m.text and '429' not in m.text else None)
def sem_overflow(pg, nome):
    sw = pg.evaluate('document.documentElement.scrollWidth')
    assert sw <= W + 1, f'rolagem lateral em {nome}: {sw}'

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': W, 'height': 740}, device_scale_factor=2, is_mobile=True, has_touch=True, bypass_csp=True)
    pg = ctx.new_page(); ouvir(pg, 'cardapio')

    # --- cardápio ---
    pg.goto(f'{BASE}/cardapio/?origem=ig', wait_until='domcontentloaded')
    pg.wait_for_selector('.item')
    print('itens:', pg.locator('.item').count(), '| status:', pg.locator('#status span').inner_text(), '| meta:', pg.locator('#meta').inner_text().replace('\n', ' '))
    sem_overflow(pg, 'cardapio')
    pg.screenshot(path=f'{OUT}/c-cardapio.png')
    # toque no card inteiro adiciona
    pg.locator('.item', has_text='Marmita M').first.click(position={'x': 40, 'y': 20})
    pg.locator('.item', has_text='Marmita M').locator('[data-a="+"]').click()
    pg.locator('.item', has_text='Suco natural').locator('.add').click()
    pg.wait_for_selector('#folha.on')
    pg.locator('#folha input[name="variacao"]').nth(1).check()
    pg.locator('#folha input[name^="g-"]').first.check()
    pg.screenshot(path=f'{OUT}/c-folha.png')
    # voltar do celular fecha a folha
    pg.go_back(); pg.wait_for_timeout(400)
    assert not pg.locator('#folha').evaluate('e=>e.classList.contains("on")'), 'voltar não fechou a folha'
    pg.locator('.item', has_text='Suco natural').locator('.add').click(); pg.wait_for_selector('#folha.on')
    pg.locator('#folha input[name="variacao"]').nth(1).check(); pg.locator('#folha input[name^="g-"]').first.check()
    pg.locator('#folha-form button[type="submit"]').click()
    pg.wait_for_selector('#barra:not([hidden])')
    print('barra:', pg.locator('#barra button').inner_text().replace('\n', ' '))
    pg.click('#abrir'); pg.wait_for_selector('#gav.on')
    pg.fill('input[name="nome"]', 'Teste Playwright')
    pg.fill('input[name="telefone"]', '+55 ' + TEL)
    print('tel mascarado:', pg.input_value('input[name="telefone"]'))
    assert pg.input_value('input[name="telefone"]').startswith('(13) 9'), 'DDI 55 não foi tirado'
    pg.select_option('select[name="bairro_id"]', index=2)
    pg.fill('input[name="rua"]', 'Rua Bolívia'); pg.fill('input[name="numero"]', '10'); pg.fill('input[name="complemento"]', 'ap 3')
    pg.check('input[name="pag"][value="Dinheiro"]')
    pg.fill('input[name="troco_para"]', '200')
    pg.fill('input[name="cupom"]', 'trembao')
    pg.press('input[name="cupom"]', 'Enter')   # Enter aplica, não envia
    pg.wait_for_function('document.querySelector("#cupom-msg").textContent.length > 0')
    assert not pg.locator('#ok').evaluate('e=>e.classList.contains("on")'), 'Enter no cupom enviou o pedido'
    print('cupom:', pg.locator('#cupom-msg').inner_text(), '| chip:', pg.locator('#cupom-chip').inner_text())
    print('rodapé:', pg.locator('#enviar').inner_text().replace('\n', ' '))
    pg.screenshot(path=f'{OUT}/c-checkout.png')
    pg.click('#enviar')
    try: pg.wait_for_selector('#ok.on', timeout=20000)
    except Exception: print('ERRO NO ENVIO:', pg.locator('#erro').inner_text()); raise
    pg.wait_for_timeout(400)
    print('ok:', pg.locator('#ok-t').inner_text(), pg.locator('#ok-corpo .cod').inner_text())
    pg.screenshot(path=f'{OUT}/c-ok.png')
    codigo = pg.locator('#ok-corpo .cod').inner_text()
    acompanhar = pg.locator('#ok-corpo a.btn-linha').get_attribute('href')
    pg.click('#ok .x'); pg.wait_for_timeout(300)
    assert not pg.locator('#faixa-pedido').is_hidden(), 'faixa de pedido em andamento não apareceu'
    pg.goto(f'{BASE}/cardapio/' + acompanhar, wait_until='domcontentloaded')
    pg.wait_for_selector('.passos')
    print('acompanhar:', pg.locator('#titulo').inner_text(), '| atual:', pg.locator('.passos li.atual b').inner_text())
    pg.screenshot(path=f'{OUT}/c-pedido.png')

    # --- painel ---
    adm = ctx.new_page(); ouvir(adm, 'admin')
    adm.goto(f'{BASE}/admin/', wait_until='domcontentloaded')
    adm.wait_for_selector('#login')
    adm.fill('#login input[name="email"]', EMAIL); adm.fill('#login input[name="senha"]', 'errada'); adm.click('#login button')
    adm.wait_for_function('document.querySelector("#login-erro").textContent.length > 0')
    print('login errado:', adm.locator('#login-erro').inner_text(), '| email mantido:', adm.input_value('#login input[name="email"]') == EMAIL)
    adm.fill('#login input[name="senha"]', SENHA); adm.click('#login button')
    adm.wait_for_selector('#quadro .card', timeout=20000)
    sem_overflow(adm, 'pedidos')
    print('novos:', adm.locator('.secao.novos .card').count(), '| banner som:', adm.locator('#bn-som').count())
    adm.screenshot(path=f'{OUT}/a-pedidos.png')
    card = adm.locator('#quadro .card', has_text=codigo)
    card.locator('[data-st="preparando"]').click()
    adm.wait_for_selector('[data-prev]'); adm.screenshot(path=f'{OUT}/a-previsao.png')
    adm.locator('[data-prev]').nth(1).click()
    adm.wait_for_selector('#toast.on'); print('toast:', adm.locator('#toast').inner_text().replace('\n', ' '))
    adm.wait_for_timeout(1200)
    assert adm.locator('.secao.preparo .card', has_text=codigo).count() == 1, 'não foi para em preparo'
    adm.locator('.secao.preparo .card', has_text=codigo).click(); adm.wait_for_selector('#mod.on'); adm.wait_for_timeout(300)
    adm.screenshot(path=f'{OUT}/a-detalhe.png')
    adm.click('#mod #cancelar'); adm.wait_for_selector('#fcancel .motivo-op'); adm.screenshot(path=f'{OUT}/a-cancelar.png')
    adm.locator('#fcancel .motivo-op').first.click(); adm.click('#fcancel button.perigo'); adm.wait_for_timeout(800)
    adm.locator('#toast button').click(); adm.wait_for_timeout(800)   # desfazer o cancelamento
    assert adm.locator('.secao.preparo .card', has_text=codigo).count() == 1, 'desfazer não voltou'
    # novo pedido manual
    adm.goto(f'{BASE}/admin/#/novo'); adm.wait_for_selector('#np-lista .row')
    adm.locator('#np-lista .row').first.click(); adm.wait_for_timeout(300)
    if adm.locator('#mod.on').count(): adm.click('#np-add'); adm.wait_for_timeout(300)
    adm.fill('#np input[name="nome"]', 'Balcão Teste')
    adm.screenshot(path=f'{OUT}/a-novo.png')
    adm.click('#np-enviar'); adm.wait_for_selector('#quadro .card', timeout=15000)
    print('pedido manual lançado; em preparo:', adm.locator('.secao.preparo .card').count())
    # produtos
    adm.goto(f'{BASE}/admin/#/produtos'); adm.wait_for_selector('.catbox .row')
    sem_overflow(adm, 'produtos')
    adm.locator('[data-esg]').first.check(); adm.wait_for_timeout(500); adm.locator('[data-esg]').first.uncheck(); adm.wait_for_timeout(500)
    adm.locator('.catbox .row.clk').first.click(); adm.wait_for_selector('#fp'); adm.wait_for_timeout(300)
    sem_overflow(adm, 'form produto')
    adm.screenshot(path=f'{OUT}/a-produto.png')
    adm.fill('#fp input[name="preco"]', '12,50'); adm.click('#mod button[form="fp"]'); adm.wait_for_selector('#toast.on')
    print('produto com vírgula:', adm.locator('#toast').inner_text())
    for rota, sel in [('relatorios', '.kpi b'), ('fechamento', '.kpi b'), ('clientes', '#lc .row'), ('cupons', '.lista .row'), ('config', 'details'), ('equipe', '.lista .row'), ('alertas', '#a-teste'), ('integracoes', '.kpi'), ('qr', '.qrgrid .q'), ('auditoria', 'table'), ('historico', '#cards .card'), ('cozinha', '#coz .card'), ('mais', '#sair')]:
        adm.goto(f'{BASE}/admin/#/{rota}'); adm.wait_for_selector(sel, timeout=20000); adm.wait_for_timeout(500)
        sem_overflow(adm, rota)
        adm.screenshot(path=f'{OUT}/a-{rota}.png', full_page=True)
        print('ok', rota)
    # salvar seções da config
    adm.goto(f'{BASE}/admin/#/config'); adm.wait_for_selector('form[data-sec="loja"]')
    adm.locator('form[data-sec="loja"] button.b').click(); adm.wait_for_selector('form[data-sec="loja"] .msg.bom', timeout=10000)
    adm.locator('#sec-horarios summary').click(); adm.locator('form[data-sec="horarios"] button.b.m').click(); adm.wait_for_selector('form[data-sec="horarios"] .msg.bom', timeout=10000)
    print('config:', adm.locator('form[data-sec="loja"] .msg').inner_text(), '/', adm.locator('form[data-sec="horarios"] .msg').inner_text())
    adm.goto(f'{BASE}/admin/#/config'); adm.wait_for_selector('details'); adm.locator('#sec-horarios summary').click(); adm.wait_for_timeout(300)
    adm.screenshot(path=f'{OUT}/a-config.png', full_page=True)
    b.close()

print('ERROS:' if erros else 'sem erros de console/página', *erros, sep='\n')
sys.exit(1 if erros else 0)
