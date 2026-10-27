"""Renderiza estáticos e carrosséis contínuos do Mineirão a partir de copy.json.

Adaptado do pipeline do Elite Top Team (anuncios/pecas/render.py): tokens vêm de public/assets/ds.css,
fotos de public/assets/fotos, brasão de public/assets/logo/brasao.svg.

Uso: python pecas/render.py [IDS...]   (sem IDs = todos; E* = estáticos, C* = carrosséis)
Saída: pecas/out/E1/estatico.png, estatico-9x16.png · pecas/out/C1/q1..q5.png (+ master.png)
Técnica do carrossel: uma tela de 5400x1350 renderizada de uma vez e fatiada em 5 (elementos cruzam os cortes).
"""
import html, json, os, re, sys
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BASE = ROOT / "pecas"
OUT = BASE / "out"
ASSETS = ROOT / "public" / "assets"
DS = (ASSETS / "ds.css").as_uri()
FOTOS = (ASSETS / "fotos").as_uri()
BRASAO = (ASSETS / "logo" / "brasao.svg").read_text(encoding="utf-8")

ICONES = {
    "zap": '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18'
           'a8 8 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8 8 0 1 1 12 20zm4.4-6c-.2-.1-1.4-.7-1.7-.8-.2-.1-.4-.1-.5.1l-.8.9'
           'c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.5-.4h-.5a.9.9 0 0 0-.7.3'
           ' 2.8 2.8 0 0 0-.9 2.1 4.9 4.9 0 0 0 1 2.6 11.2 11.2 0 0 0 4.3 3.8c1.6.7 2.2.7 3 .6a2.6 2.6 0 0 0 1.7-1.2 2.1 2.1 0 0 0 .1-1.2'
           'c0-.1-.2-.2-.4-.3z"/></svg>',
    "pin": '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>',
}
SETA = ('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">'
        '<path d="M5 12h14M13 6l6 6-6 6"/></svg>')

CSS = """
*{margin:0;padding:0;box-sizing:border-box}
body{background:var(--ferro);color:var(--pano);font-family:var(--f-texto);position:relative;overflow:hidden}
.grao{z-index:60;opacity:.1}
.foto{position:absolute;background-size:cover;background-position:center}
.t-display{text-shadow:0 6px 30px rgba(0,0,0,.55)}
.hl{background:none;color:var(--milho)}
.kicker{font:700 25px var(--f-marca);letter-spacing:.24em;text-transform:uppercase;color:var(--ouro);display:flex;align-items:center;gap:16px}
.kicker::before{content:"";width:54px;height:3px;background:var(--ouro)}
.sub{font:500 34px/1.4 var(--f-texto);color:#EFE6D6}
.btn{font-size:30px;padding:26px 44px 26px 36px;gap:16px}
.btn::after{inset:7px;border-width:2px}
.btn svg{width:40px;height:40px}
.brasao-wrap{position:absolute;z-index:20;filter:drop-shadow(0 6px 18px rgba(0,0,0,.7))}
.local{position:absolute;z-index:20;font:700 21px var(--f-marca);letter-spacing:.22em;text-transform:uppercase;color:var(--pano);opacity:.9;text-align:right;line-height:1.6}
.xad{position:absolute;left:0;right:0;bottom:0;height:26px;background:var(--xadrez),var(--pano);z-index:30}
.selo{z-index:25}
.selo b{font-size:52px}
.selo small{font-size:15px;letter-spacing:.14em}
"""


def hl(s: str) -> str:
    return re.sub(r"\*(.+?)\*", r'<span class="hl">\1</span>', html.escape(s or ""))


def foto(key: str) -> str:
    return f"{FOTOS}/{key}.webp"


def head(w: int, h: int, extra: str) -> str:
    return (f'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="{DS}">'
            f'<style>{CSS}html,body{{width:{w}px;height:{h}px}}{extra}</style></head><body>')


# H altura · TOP topo do brasão · BOX distância do texto ao rodapé (9:16 respeita a zona do botão do Reels/Stories)
FMT = {"4x5": dict(H=1350, TOP=64, BOX=110, FS=1.0), "9x16": dict(H=1920, TOP=280, BOX=560, FS=1.0)}


def estatico_html(e: dict, fmt: str = "4x5") -> str:
    F = FMT[fmt]
    H, FS = F["H"], F["FS"]
    t = e["titulo"]
    size = int((112 if len(t) <= 26 else 98 if len(t) <= 40 else 86) * FS)
    selo_top = 470 if fmt == "4x5" else 540
    shade = ("rgba(20,16,12,.75) 0%,rgba(20,16,12,0) 20%,rgba(20,16,12,0) 34%,rgba(20,16,12,.82) 58%,var(--ferro) 80%" if fmt == "4x5"
             else "rgba(20,16,12,.8) 0%,rgba(20,16,12,0) 18%,rgba(20,16,12,0) 30%,rgba(20,16,12,.85) 44%,var(--ferro) 56%")
    hint = ('<p class="hint">↓ toque no botão aí embaixo</p>' if fmt == "9x16" else "")
    selo = ""
    if e.get("selo"):
        selo = f'<div class="selo selo-brasa" style="position:absolute;right:70px;top:{selo_top}px;width:210px;height:210px"><div><b>{e["selo"][0]}</b><small>{e["selo"][1]}</small></div></div>'
    return head(1080, H, f"""
.bg{{inset:0;background-image:url('{foto(e["foto"])}');background-position:{e.get("pos", "center")}}}
.shade{{position:absolute;inset:0;background:linear-gradient(180deg,{shade})}}
.box{{position:absolute;left:76px;right:76px;bottom:{F["BOX"]}px;z-index:20}}
.mao{{font-size:62px;color:var(--milho);transform:rotate(-3deg);transform-origin:left;margin-bottom:10px}}
h1{{font-size:{size}px;margin:22px 0 22px}}
.sub{{max-width:880px;margin-bottom:40px}}
.frame{{position:absolute;inset:30px 30px 52px;border:2px solid rgba(212,164,58,.4);border-radius:26px;pointer-events:none;z-index:22}}
.hint{{margin-top:22px;font:700 24px var(--f-texto);letter-spacing:.12em;text-transform:uppercase;color:#cfc4b2}}
""") + f"""
<div class="foto bg"></div><div class="shade"></div>
<div class="brasao-wrap" style="left:70px;top:{F["TOP"]}px;width:250px">{BRASAO}</div>
<div class="local" style="right:76px;top:{F["TOP"] + 40}px">Enseada<br>Guarujá · SP</div>
{selo}
<div class="box"><p class="mao">{html.escape(e.get("bilhete", ""))}</p><div class="kicker">{html.escape(e["kicker"])}</div>
<h1 class="t-display">{hl(t)}</h1><p class="sub">{hl(e["sub"])}</p>
<div class="btn">{ICONES[e.get("icone", "zap")]}{html.escape(e["cta"])}</div>{hint}</div>
<div class="frame"></div><div class="xad"></div><div class="grao"></div></body></html>"""


def carrossel_html(c: dict) -> str:
    H = 1350
    s = c["slides"]
    capa, pontos, cta = s[0], s[1:4], s[4]
    tcap = capa["titulo"]
    capsize = 92 if len(tcap) <= 30 else 80 if len(tcap) <= 46 else 70
    pontos_html = ""
    for i, p in enumerate(pontos):
        x = 1080 * (i + 1)
        tsize = 92 if len(p["titulo"]) <= 26 else 80 if len(p["titulo"]) <= 40 else 70
        pontos_html += f"""
<div class="q" style="left:{x}px">
  <div class="circ foto" style="background-image:url('{foto(p["foto"])}')"></div>
  <div class="ponto"><div class="kicker">{html.escape(p["label"])}</div>
  <h2 class="t-display" style="font-size:{tsize}px">{hl(p["titulo"])}</h2>
  <div class="bar"></div><p class="txt">{hl(p["texto"])}</p></div>
  <div class="pag">0{i + 2} / 05</div>
</div>
<div class="deslize" style="left:{x + 790}px">Arrasta {SETA}</div>"""
    nums = "".join(f'<div class="num" style="left:{1080 * (i + 1) + 600}px;top:{60 if i % 2 == 0 else 760}px">0{i + 1}</div>' for i in range(3))
    # linha de costura contínua (tracejada) atravessando os 5 slides
    costura = "M0 1080 C 500 960, 800 1180, 1300 1040 S 2300 900, 2800 1080 S 3800 1200, 4300 1020 S 5100 980, 5400 1060"
    return head(5400, H, f"""
body{{background:var(--mata)}}
.q{{position:absolute;top:0;width:1080px;height:{H}px;z-index:10}}
.wm{{position:absolute;left:120px;top:540px;font:800 300px var(--f-marca);letter-spacing:.06em;color:#fff;opacity:.035;white-space:nowrap;z-index:1}}
.num{{position:absolute;font:400 460px/1 var(--f-display);color:transparent;-webkit-text-stroke:3px rgba(212,164,58,.28);z-index:2}}
.cos{{position:absolute;left:0;top:0;z-index:3}}
.fcapa{{left:560px;top:0;width:720px;height:{H}px;background-image:url('{foto(c["foto_capa"])}');background-position:{c.get("pos_capa", "center")};z-index:4;clip-path:polygon(24% 0,100% 0,76% 100%,0 100%)}}
.fcapa-shade{{position:absolute;left:560px;top:0;width:720px;height:{H}px;z-index:5;clip-path:polygon(24% 0,100% 0,76% 100%,0 100%);
  background:linear-gradient(90deg,rgba(18,51,42,.7) 0%,rgba(18,51,42,0) 40%,rgba(18,51,42,0) 70%,rgba(18,51,42,.8) 100%)}}
.edge{{position:absolute;top:0;height:{H}px;z-index:6;background:var(--ouro)}}
.capa{{position:absolute;left:76px;top:330px;width:500px;z-index:12}}
.capa h1{{font-size:{capsize}px;margin:26px 0 26px}}
.capa .sub{{font-size:32px;max-width:500px}}
.circ{{position:absolute;left:170px;top:170px;width:300px;height:300px;border-radius:50%;box-shadow:0 0 0 8px var(--madeira),0 0 0 11px var(--ouro),0 24px 60px rgba(0,0,0,.45);z-index:12}}
.ponto{{position:absolute;left:170px;top:520px;width:820px;z-index:12}}
.ponto h2{{margin:24px 0 28px}}
.bar{{width:120px;height:6px;background:var(--brasa);border-radius:3px}}
.txt{{font:500 38px/1.45 var(--f-texto);color:#E6DDCC;margin-top:28px;max-width:780px}}
.pag{{position:absolute;right:76px;top:80px;font:700 22px var(--f-marca);letter-spacing:.2em;color:var(--ouro)}}
.deslize{{position:absolute;bottom:70px;z-index:15;text-shadow:0 2px 10px rgba(0,0,0,.9);display:flex;align-items:center;gap:12px;font:700 22px var(--f-texto);letter-spacing:.2em;text-transform:uppercase;color:var(--milho)}}
.deslize svg{{width:30px;height:30px}}
.fcta{{left:4860px;top:0;width:540px;height:{H}px;background-image:url('{foto(c["foto_cta"])}');z-index:4;clip-path:polygon(30% 0,100% 0,100% 100%,0 100%)}}
.fcta-shade{{position:absolute;left:4860px;top:0;width:540px;height:{H}px;z-index:5;clip-path:polygon(30% 0,100% 0,100% 100%,0 100%);background:linear-gradient(90deg,rgba(18,51,42,.85),rgba(18,51,42,0) 60%)}}
.cta{{position:absolute;left:76px;top:290px;width:470px;z-index:12}}
.cta h2{{font-size:{74 if len(cta["titulo"]) <= 28 else 62}px;margin:24px 0 24px}}
.cta .sub{{margin-bottom:44px;font-size:31px}}
.cta .kicker{{font-size:20px}}
.rod{{position:absolute;left:76px;bottom:72px;font:700 20px var(--f-marca);letter-spacing:.2em;text-transform:uppercase;color:var(--ouro);z-index:12}}
""") + f"""
<div class="wm">MINEIRÃO · TREM BÃO · MINEIRÃO</div>{nums}
<svg class="cos" width="5400" height="{H}" viewBox="0 0 5400 {H}" fill="none">
 <path d="{costura}" stroke="#D4A43A" stroke-opacity=".55" stroke-width="4" stroke-dasharray="22 16" stroke-linecap="round"/>
 <path d="{costura}" transform="translate(0 26)" stroke="#C62B3A" stroke-opacity=".5" stroke-width="2.5" stroke-dasharray="10 14"/></svg>
<div class="foto fcapa"></div><div class="fcapa-shade"></div>
<div class="edge" style="left:560px;width:720px;clip-path:polygon(76% 100%,77.4% 100%,25.4% 0,24% 0)"></div>
<div class="brasao-wrap" style="left:70px;top:70px;width:230px">{BRASAO}</div>
<div class="q" style="left:0"><div class="capa"><div class="kicker">{html.escape(capa["kicker"])}</div>
<h1 class="t-display">{hl(tcap)}</h1><p class="sub">{hl(capa["sub"])}</p></div></div>
<div class="deslize" style="left:790px">Arrasta {SETA}</div>
{pontos_html}
<div class="foto fcta"></div><div class="fcta-shade"></div>
<div class="edge" style="left:4860px;width:540px;clip-path:polygon(0 100%,1.8% 100%,31.8% 0,30% 0)"></div>
<div class="q" style="left:4320px"><div class="brasao-wrap" style="left:70px;top:70px;width:230px">{BRASAO}</div>
<div class="cta"><p class="mao" style="font-size:58px;color:var(--milho);transform:rotate(-3deg);margin-bottom:22px">é trem bão!</p>
<div class="kicker">Restaurante Mineirão</div><h2 class="t-display">{hl(cta["titulo"])}</h2>
<p class="sub">{hl(cta["texto"])}</p><div class="btn">{ICONES[cta.get("icone", "zap")]}{html.escape(cta["botao"])}</div></div>
<div class="rod">Rua Bolívia, 833 · Enseada</div></div>
<div class="xad"></div><div class="grao"></div></body></html>"""


def shot(page, html_str: str, w: int, h: int, path: Path):
    tmp = path.with_suffix(".html")
    tmp.write_text(html_str, encoding="utf-8")
    page.set_viewport_size({"width": w, "height": h})
    page.goto(tmp.as_uri(), wait_until="networkidle")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(300)
    page.screenshot(path=str(path), clip={"x": 0, "y": 0, "width": w, "height": h})


def main():
    data = json.loads(Path(os.environ.get("COPY", BASE / "copy.json")).read_text(encoding="utf-8"))
    todos = {**data["estaticos"], **data["carrosseis"]}
    ids = sys.argv[1:] or list(todos)
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(device_scale_factor=1)
        for pid in ids:
            od = OUT / pid
            od.mkdir(parents=True, exist_ok=True)
            if pid in data["estaticos"]:
                for fmt in ("4x5", "9x16"):
                    suf = "" if fmt == "4x5" else f"-{fmt}"
                    shot(page, estatico_html(todos[pid], fmt), 1080, FMT[fmt]["H"], od / f"estatico{suf}.png")
            else:
                master = od / "master.png"
                shot(page, carrossel_html(todos[pid]), 5400, 1350, master)
                im = Image.open(master)
                for i in range(5):
                    im.crop((1080 * i, 0, 1080 * (i + 1), 1350)).save(od / f"q{i + 1}.png")
            print("ok", pid)
        b.close()


if __name__ == "__main__":
    main()
