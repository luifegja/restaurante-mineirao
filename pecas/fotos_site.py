"""Fotos e vídeos do site por "slot" (troca sem mexer no HTML).

Uso: python pecas/fotos_site.py
Config: pecas/fotos_site.json
  - foto nova da sessão: midia/fotos-site/<slot>.jpg tem prioridade sobre o 'src' do JSON
  - 'proporcao' fixa o recorte, 'foco' [x,y] de 0 a 1 diz onde centralizar
Saída:
  public/assets/fotos/site/<slot>-600.webp e -1200.webp  (o HTML aponta para esses nomes fixos)
  public/assets/fotos/site/slots.json                    (cor dominante + placeholder, para o site.js)
  public/assets/video/site/<slot>.mp4 + <slot>.webp      (loop mudo H.264 + poster)
  public/checklist/fotos/index.html                      (lista da sessão de fotos, gerada do 'briefing')
"""
import base64
import html
import io
import json
import subprocess
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
CFG = json.loads((ROOT / "pecas" / "fotos_site.json").read_text(encoding="utf-8"))
NOVAS = ROOT / "midia" / "fotos-site"
FOT = ROOT / "public" / "assets" / "fotos" / "site"
VID = ROOT / "public" / "assets" / "video" / "site"
LARGURAS = (600, 1200)


def recorta(im, prop, foco):
    w, h = (int(v) for v in prop.split(":"))
    alvo = w / h
    if im.width / im.height > alvo:            # sobra largura
        nw = round(im.height * alvo)
        x = round((im.width - nw) * foco[0])
        return im.crop((x, 0, x + nw, im.height))
    nh = round(im.width / alvo)
    y = round((im.height - nh) * foco[1])
    return im.crop((0, y, im.width, y + nh))


def trata(im):
    # fotos de celular via WhatsApp chegam comprimidas e um pouco lavadas
    im = ImageEnhance.Color(im).enhance(1.07)
    im = ImageEnhance.Contrast(im).enhance(1.04)
    return im.filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))


def fotos():
    FOT.mkdir(parents=True, exist_ok=True)
    meta = {}
    for s in CFG["fotos"]:
        nova = NOVAS / f"{s['slot']}.jpg"
        src = nova if nova.exists() else ROOT / s["src"]
        im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
        im = trata(recorta(im, s["proporcao"], s.get("foco", [0.5, 0.5])))
        for lw in LARGURAS:
            out = im if im.width <= lw else im.resize((lw, round(im.height * lw / im.width)), Image.LANCZOS)
            out.save(FOT / f"{s['slot']}-{lw}.webp", quality=80, method=6)
        cor = im.resize((1, 1), Image.LANCZOS).getpixel((0, 0))
        mini = im.resize((16, round(16 * im.height / im.width)), Image.LANCZOS)
        buf = io.BytesIO()
        mini.save(buf, "WEBP", quality=40)
        meta[s["slot"]] = {
            "cor": "#%02x%02x%02x" % cor,
            "lqip": "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode(),
            "w": im.width, "h": im.height,
            "alt": s.get("alt", ""), "nome": s.get("nome", ""), "preco": s.get("preco", ""),
            "fonte": "sessão" if nova.exists() else Path(s["src"]).name,
        }
        print("foto", s["slot"], im.size, meta[s["slot"]]["fonte"])
    (FOT / "slots.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")


def videos():
    VID.mkdir(parents=True, exist_ok=True)
    for v in CFG["videos"]:
        nova = NOVAS / f"{v['slot']}.mp4"
        src = nova if nova.exists() else ROOT / v["src"]
        ini, dur = (0, v["duracao"]) if nova.exists() else (v["inicio"], v["duracao"])
        out = VID / f"{v['slot']}.mp4"
        vf = f"scale={v['largura']}:-2,eq=saturation=1.08:contrast=1.04,fade=in:st=0:d=0.4,fade=out:st={dur - 0.4}:d=0.4"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", str(ini), "-t", str(dur), "-i", str(src),
                        "-an", "-vf", vf, "-c:v", "libx264", "-preset", "slow", "-crf", str(v.get("crf", 28)),
                        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)], check=True)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", str(ini + 0.6), "-i", str(src), "-frames:v", "1",
                        "-vf", f"scale={v['largura']}:-2", str(VID / f"{v['slot']}.webp")], check=True)
        print("video", v["slot"], round(out.stat().st_size / 1024), "KB")


def lista_sessao():
    """Página com o que fotografar na sessão (slots ainda sem foto da sessão)."""
    linhas = []
    for s in CFG["fotos"] + [dict(v, proporcao="vídeo 9:16") for v in CFG["videos"]]:
        feito = (NOVAS / f"{s['slot']}.jpg").exists() or (NOVAS / f"{s['slot']}.mp4").exists()
        ext = "mp4" if "duracao" in s else "jpg"
        prev = f"../../assets/fotos/site/{s['slot']}-600.webp" if ext == "jpg" else f"../../assets/video/site/{s['slot']}.webp"
        linhas.append(
            f'<li class="{"ok" if feito else ""}"><img src="{prev}" alt="" loading="lazy">'
            f'<div><b>{s["slot"]}.{ext}</b> <span>{html.escape(s["proporcao"])}</span>'
            f'<p>{html.escape(s.get("briefing", ""))}</p></div></li>')
    pg = ROOT / "public" / "checklist" / "fotos"
    pg.mkdir(parents=True, exist_ok=True)
    (pg / "index.html").write_text(f"""<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Lista de fotos · Mineirão</title><link rel="stylesheet" href="../../assets/ds.css">
<style>body{{margin:0;background:var(--pano);color:var(--cafe);font-family:var(--f-texto)}}
header{{background:var(--mata);color:var(--pano);padding:32px 20px}}header h1{{font:400 clamp(28px,5vw,44px)/1 var(--f-display);margin:8px 0}}
main{{max-width:900px;margin:0 auto;padding:24px 16px 60px}}ol{{list-style:none;padding:0;display:grid;gap:12px}}
li{{display:flex;gap:14px;background:#fff;border-radius:16px;padding:10px;align-items:center}}li.ok{{opacity:.45}}
li img{{width:72px;height:72px;object-fit:cover;border-radius:10px;flex:none}}li b{{font-family:var(--f-marca)}}
li span{{font-size:.75rem;background:var(--pano-2);border-radius:99px;padding:2px 8px;margin-left:6px}}li p{{margin:4px 0 0;font-size:.92rem}}</style></head>
<body><header><span class="eyebrow" style="color:var(--ouro)">Sessão de fotos</span><h1>O que fotografar</h1>
<p>Salvar cada foto como <b>midia/fotos-site/&lt;slot&gt;.jpg</b> e rodar <code>python pecas/fotos_site.py</code>. Itens apagados já têm foto da sessão.</p></header>
<main><ol>{''.join(linhas)}</ol></main></body></html>""", encoding="utf-8")


if __name__ == "__main__":
    fotos()
    videos()
    lista_sessao()
