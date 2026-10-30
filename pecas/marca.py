"""Gera os arquivos da marca a partir de public/assets/logo/brasao.svg (fonte única do brasão).

Uso: python pecas/marca.py
Saída (public/assets/logo/):
  brasao.js        injeta o SVG em qualquer elemento [data-brasao] (site, cardápio, vitrine, deck)
  brasao.png       brasão em fundo transparente, 1200px (peças e Open Graph)
  avatar.png       avatar redondo 320px (moldura do Instagram)
  favicon.png      64px
  og.jpg           1200x630 para compartilhamento
"""
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / "public" / "assets" / "logo"
DS = (ROOT / "public" / "assets" / "ds.css").as_uri()
SVG = (LOGO / "brasao.svg").read_text(encoding="utf-8")
# selo (coroa + medalhão RM) para favicon: mesmo SVG com o viewBox recortado
# selo (coroa + medalhão RM) para favicon: mesmo SVG, viewBox recortado e máscara que tira as volutas
# (coordenadas no espaço 3x do brasao.svg; coroa x 540–1000 / y 150–380 e anel com centro 768,500 no original)
SELO = re.sub(r'viewBox="[^"]+"', 'viewBox="1590 420 1440 1560"', SVG, count=1)
SELO = SELO.replace("</defs>", '<clipPath id="cSelo"><path d="M1620 420H3000L2830 1150H1790Z"/>'
                    '<circle cx="2304" cy="1500" r="470"/></clipPath></defs><g clip-path="url(#cSelo)">', 1)
SELO = SELO.replace("</svg>", "</g></svg>")


def page_html(body: str, w: int, h: int, bg: str = "transparent") -> str:
    return f"""<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="{DS}">
<style>html,body{{margin:0;width:{w}px;height:{h}px;background:{bg};overflow:hidden}}</style></head>
<body>{body}</body></html>"""


def shot(page, html_str: str, w: int, h: int, out: Path, transparent=False):
    tmp = out.with_suffix(".tmp.html")
    tmp.write_text(html_str, encoding="utf-8")
    page.set_viewport_size({"width": w, "height": h})
    page.goto(tmp.as_uri(), wait_until="networkidle")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(300)
    kw = {"omit_background": True} if transparent else {"type": "jpeg", "quality": 90} if out.suffix == ".jpg" else {}
    page.screenshot(path=str(out), **kw)
    tmp.unlink()


def main():
    (LOGO / "brasao.js").write_text(
        "// gerado por pecas/marca.py — não editar à mão\n"
        f"(function(){{var s={json.dumps(SVG.strip())};"
        "/* id do gradiente único por cópia: com ids repetidos o Chrome usa o da 1ª cópia e, se ela estiver oculta, o dourado some */"
        "document.querySelectorAll('[data-brasao]').forEach(function(el,i){el.innerHTML=s.replace(/bOuro/g,'bOuro'+i);"
        "var v=el.querySelector('svg');v.removeAttribute('width');v.style.width='100%';v.style.height='auto';"
        "if(el.dataset.brasao==='claro')v.classList.add('brasao-claro');});})();\n",
        encoding="utf-8")

    avatar = f"""<div style="width:320px;height:320px;border-radius:50%;background:radial-gradient(circle at 50% 40%,#1B4a3c,var(--mata-2));
display:grid;place-items:center;box-shadow:inset 0 0 0 10px var(--madeira),inset 0 0 0 13px var(--ouro)">
<div style="width:216px">{SVG}</div></div>"""
    og = f"""<div style="position:relative;width:1200px;height:630px;background:var(--mata);display:flex;align-items:center;gap:60px;padding:0 80px;box-sizing:border-box">
<div class="grao" style="opacity:.12"></div>
<div style="width:400px;flex:none">{SVG}</div>
<div style="color:var(--pano)"><p class="mao" style="font-size:54px;margin:0 0 10px;color:var(--milho)">Aqui é só trem bão!</p>
<h1 class="t-display" style="font-size:66px;margin:0 0 22px">Comida mineira de verdade na Enseada</h1>
<p style="font:600 26px var(--f-texto);margin:0;opacity:.85">Self-service · Churrasco todo dia · Marmitex</p></div>
<div class="xadrez" style="position:absolute;left:0;right:0;bottom:0;height:22px"></div></div>"""
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        shot(pg, page_html(f'<div style="width:1200px">{SVG}</div>', 1200, 1108), 1200, 1108, LOGO / "brasao.png", True)
        shot(pg, page_html(avatar, 320, 320), 320, 320, LOGO / "avatar.png", True)
        shot(pg, page_html(f'<div style="width:64px;height:64px;border-radius:14px;background:var(--mata);display:grid;place-items:center"><div style="width:50px">{SELO}</div></div>', 64, 64), 64, 64, LOGO / "favicon.png", True)
        shot(pg, page_html(og, 1200, 630), 1200, 630, LOGO / "og.jpg")
        b.close()
    print("ok marca")


if __name__ == "__main__":
    main()
