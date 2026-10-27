"""Motion principal: corte do reel + headline no topo + legenda dinâmica (Whisper ou texto cinético).

Adaptado de EliteTopTeam/anuncios/videos/editar.py, agora com o visual Trem Bão.
Uso: python videos/editar.py M1 [M2 ...]   (configs em videos/videos.json)
- Vertical 1080x1920 a 30fps. Zonas seguras de Reels/Stories: topo ≈ 270px e base ≈ 670px.
- "legendas": "whisper" transcreve com faster-whisper (cache em midia/analise/); uma lista
  [{start,end,text}] vira texto cinético. *palavra* é destacada em milho.
Saída: videos/tmp/<id>/base.mp4 (entrada do endcard.py)
"""
import html, json, re, subprocess, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BASE = ROOT / "videos"
BRUTOS = ROOT / "midia" / "brutos"
ANALISE = ROOT / "midia" / "analise"
DS = (ROOT / "public" / "assets" / "ds.css").as_uri()
BRASAO = (ROOT / "public" / "assets" / "logo" / "brasao.svg").read_text(encoding="utf-8")
CSS = "*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;width:1080px}.hl{background:none;color:var(--milho)}"


def hl(s):
    return re.sub(r"\*(.+?)\*", r'<span class="hl">\1</span>', html.escape(s))


def page(body, h):
    return f'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="{DS}"><style>{CSS}body{{height:{h}px;position:relative}}</style></head><body>{body}</body></html>'


def headline_html(t, kicker):
    size = 92 if len(t) <= 24 else 80 if len(t) <= 36 else 68
    return page(f"""
<div style="position:absolute;left:0;right:0;top:0;height:760px;background:linear-gradient(180deg,rgba(11,32,25,.85),rgba(11,32,25,.5) 55%,rgba(11,32,25,0))"></div>
<div style="position:absolute;left:50%;top:262px;transform:translateX(-50%);width:200px;filter:drop-shadow(0 6px 16px rgba(0,0,0,.7))">{BRASAO}</div>
<div style="position:absolute;left:70px;right:70px;top:430px;text-align:center">
<div style="display:inline-block;background:var(--brasa);color:#fff;font:700 26px var(--f-marca);letter-spacing:.2em;text-transform:uppercase;
 padding:12px 26px;border-radius:999px;outline:2px dashed rgba(255,255,255,.5);outline-offset:-7px;margin-bottom:22px">{html.escape(kicker)}</div>
<h1 style="text-wrap:balance;font:400 {size}px/1.04 var(--f-display);color:var(--pano);text-shadow:0 5px 0 rgba(0,0,0,.45),0 0 36px rgba(0,0,0,.7)">{hl(t)}</h1></div>""", 1920)


def caption_html(inner):
    return page(f"""<div style="height:340px;display:flex;align-items:center;justify-content:center">
<p style="text-wrap:balance;max-width:960px;text-align:center;font:400 76px/1.12 var(--f-display);color:var(--pano);background:rgba(20,16,12,.84);
 padding:16px 34px 22px;border-radius:22px;box-decoration-break:clone;-webkit-box-decoration-break:clone">{inner}</p></div>""", 340)


def transcrever(arquivo):
    cache = ANALISE / (Path(arquivo).stem + ".json")
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    from faster_whisper import WhisperModel
    m = WhisperModel("small", device="cpu", compute_type="int8")
    segs, _ = m.transcribe(str(BRUTOS / arquivo), language="pt", word_timestamps=True, vad_filter=True)
    words = [{"word": w.word, "start": w.start, "end": w.end} for s in segs for w in s.words]
    ANALISE.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(words, ensure_ascii=False, indent=0), encoding="utf-8")
    return words


def chunks(words, max_chars=20, max_words=4):
    """Agrupa palavras em blocos curtos (≤2 linhas)."""
    out, cur = [], []
    for w in words:
        if not w["word"].strip():
            continue
        cand = " ".join(x["word"].strip() for x in cur + [w])
        if cur and (len(cand) > max_chars or len(cur) >= max_words or (w["start"] - cur[-1]["end"]) > 0.6):
            out.append(cur)
            cur = []
        cur.append(w)
        if w["word"].strip()[-1] in ".?!":
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    res = [{"start": c[0]["start"], "end": max(c[-1]["end"], c[0]["start"] + 0.7),
            "text": " ".join(x["word"].strip() for x in c)} for c in out]
    for a, b in zip(res, res[1:]):
        if b["start"] - a["end"] < 0.35:
            a["end"] = b["start"]
    return res


def legendas(cfg):
    if cfg["legendas"] != "whisper":
        return [{**c, "html": hl(c["text"])} for c in cfg["legendas"]]
    ini, fim = cfg["inicio"], cfg["inicio"] + cfg["duracao"]
    words = [{**w, "start": w["start"] - ini, "end": w["end"] - ini}
             for w in transcrever(cfg["arquivo"]) if ini <= w["start"] < fim - 0.3]
    caps = chunks(words)
    keys = [k.lower() for k in cfg.get("destaques", [])]
    for c in caps:
        t = c["text"]
        for errado, certo in cfg.get("correcoes", {}).items():
            t = re.sub(re.escape(errado), certo, t, flags=re.I)
        c["text"] = t.strip(" ,")
        c["html"] = " ".join(f'<span class="hl">{html.escape(p)}</span>' if p.lower().strip(".,!?") in keys else html.escape(p)
                             for p in c["text"].split())
    return caps


def main(vid):
    cfg = json.loads((BASE / "videos.json").read_text(encoding="utf-8"))[vid]
    work = BASE / "tmp" / vid
    work.mkdir(parents=True, exist_ok=True)
    caps = legendas(cfg)
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()

        def shot(h, path, height):
            f = work / (path.stem + ".html")
            f.write_text(h, encoding="utf-8")
            pg.set_viewport_size({"width": 1080, "height": height})
            pg.goto(f.as_uri(), wait_until="networkidle")
            pg.evaluate("document.fonts.ready")
            pg.wait_for_timeout(150)
            pg.screenshot(path=str(path), omit_background=True)

        shot(headline_html(cfg["headline"], cfg["kicker"]), work / "headline.png", 1920)
        for i, c in enumerate(caps):
            shot(caption_html(c["html"]), work / f"cap{i:03d}.png", 340)
        b.close()

    HD = float(cfg.get("headline_seg", 5))
    ct = float(cfg.get("corte_topo", 0))
    crop = f"crop=iw:ih*{1 - ct:.3f}:0:ih*{ct:.3f}," if ct else ""
    inputs = ["-ss", str(cfg["inicio"]), "-t", str(cfg["duracao"]), "-i", str(BRUTOS / cfg["arquivo"]),
              "-loop", "1", "-t", str(HD), "-i", str(work / "headline.png")]
    for i in range(len(caps)):
        inputs += ["-i", str(work / f"cap{i:03d}.png")]
    # base: leve zoom-in contínuo (1.00 -> 1.04) e cor mais quente, como no design system
    fc = (f"[0:v]{crop}scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1,"
          f"eq=saturation=1.12:contrast=1.04,colorbalance=rm=.03:bm=-.03[v0];"
          f"[1:v]format=rgba,fade=t=in:st=0:d=0.35:alpha=1,fade=t=out:st={HD - 0.5}:d=0.5:alpha=1[hd];"
          "[v0][hd]overlay=0:'-30+30*min(1,t/0.35)':eof_action=pass[v1]")
    last = "v1"
    for i, c in enumerate(caps):
        nxt = f"v{i + 2}"
        # cada legenda "salta" 18px pra cima ao entrar
        fc += (f";[{last}][{i + 2}:v]overlay=0:'1000-18*min(1,(t-{c['start']:.2f})/0.12)':"
               f"enable='between(t,{c['start']:.2f},{c['end']:.2f})'[{nxt}]")
        last = nxt
    ni = len(caps) + 2
    inputs += ["-i", str(BASE / "sfx" / "entrada.wav"), "-i", str(BASE / "sfx" / "saida.wav")]
    fc += (f";[0:a]aresample=48000[a0];[{ni}:a]volume=0.8[se];[{ni + 1}:a]adelay={int((HD - 0.5) * 1000)}:all=1,volume=1.6[ss];"
           "[a0][se][ss]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.95[aout]")
    (work / "fc.txt").write_text(fc, encoding="utf-8")
    out = work / "base.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex_script", str(work / "fc.txt"),
                    "-map", f"[{last}]", "-map", "[aout]", "-c:v", "libx264", "-preset", "medium", "-crf", "20",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(out)], check=True)
    (work / "legendas.json").write_text(json.dumps(caps, ensure_ascii=False, indent=1), encoding="utf-8")
    print("ok", vid, f"{len(caps)} legendas")


if __name__ == "__main__":
    for v in sys.argv[1:]:
        main(v)
