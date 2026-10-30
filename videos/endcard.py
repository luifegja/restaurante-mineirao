"""Endcard (≈4,8s) com CTA para o WhatsApp e seta apontando pro botão da Meta (base da tela).

Adaptado de EliteTopTeam/anuncios/videos/endcard.py, agora com o visual Trem Bão.
Uso: python videos/endcard.py M1 [...]
Entrada: videos/tmp/<id>/base.mp4  ->  Saída: videos/final/<id>.mp4 (1080x1920, 30fps)
Camadas em PNG (Playwright) animadas no ffmpeg (fade/slide/quique) sobre o último frame com zoom lento,
escurecido e tingido de verde-mata.
"""
import html, json, re, subprocess, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BASE = ROOT / "videos"
BRUTOS = ROOT / "midia" / "brutos"
DS = (ROOT / "public" / "assets" / "ds.css").as_uri()
BRASAO = (ROOT / "public" / "assets" / "logo" / "brasao.svg").read_text(encoding="utf-8")
DUR = 4.8
CSS = "*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;width:1080px}.hl{background:none;color:var(--milho)}"
WPP = ('<svg viewBox="0 0 24 24" fill="currentColor" width="54" height="54"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18'
       'a8 8 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8 8 0 1 1 12 20zm4.4-6c-.2-.1-1.4-.7-1.7-.8-.2-.1-.4-.1-.5.1l-.8.9'
       'c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.5-.4h-.5a.9.9 0 0 0-.7.3'
       ' 2.8 2.8 0 0 0-.9 2.1 4.9 4.9 0 0 0 1 2.6 11.2 11.2 0 0 0 4.3 3.8c1.6.7 2.2.7 3 .6a2.6 2.6 0 0 0 1.7-1.2 2.1 2.1 0 0 0 .1-1.2'
       'c0-.1-.2-.2-.4-.3z"/></svg>')


def hl(s):
    return re.sub(r"\*(.+?)\*", r'<span class="hl">\1</span>', html.escape(s))


def layer(body, h):
    return (f'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="{DS}"><style>{CSS}body{{height:{h}px;position:relative}}</style></head><body>{body}</body></html>', h)


def main(vid):
    cfg = json.loads((BASE / "videos.json").read_text(encoding="utf-8"))[vid]
    ec = cfg["endcard"]
    work = BASE / "tmp" / vid / "endcard"
    work.mkdir(parents=True, exist_ok=True)
    src = BASE / "tmp" / vid / "base.mp4"
    (BASE / "final").mkdir(exist_ok=True)
    dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                         "-of", "csv=p=0", str(src)]).decode().strip())
    # último frame do bruto (sem legenda) como fundo
    fim = cfg["inicio"] + cfg["duracao"] - 0.2
    ct = float(cfg.get("corte_topo", 0))
    crop = f"crop=iw:ih*{1 - ct:.3f}:0:ih*{ct:.3f}," if ct else ""
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{fim:.2f}", "-i", str(BRUTOS / cfg["arquivo"]), "-frames:v", "1", "-update", "1",
                    "-vf", f"{crop}scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920", str(work / "last.png")], check=True)

    t1 = ec["pergunta"]
    size = 120 if len(t1) <= 20 else 100 if len(t1) <= 28 else 86
    layers = {
        "pergunta": layer(f'<div style="position:absolute;left:70px;right:70px;top:640px;text-align:center;text-wrap:balance;font:400 {size}px/1.02 var(--f-display);'
                          f'color:var(--pano);text-shadow:0 6px 0 rgba(0,0,0,.45),0 0 40px rgba(0,0,0,.7)">{hl(t1)}</div>', 1920),
        "acao": layer('<div style="position:absolute;left:70px;right:70px;top:950px;text-align:center;font:700 50px/1.2 var(--f-texto);color:#fff;'
                      f'text-shadow:0 3px 0 rgba(0,0,0,.5),0 0 30px rgba(0,0,0,.7)">{hl(ec["acao"])}</div>', 1920),
        "pill": layer('<div style="position:absolute;left:50%;top:1080px;transform:translateX(-50%);display:inline-flex;align-items:center;gap:16px;'
                      'background:var(--zap);color:#062b16;font:800 44px var(--f-texto);padding:20px 40px;border-radius:999px;white-space:nowrap;'
                      'outline:2.5px dashed rgba(6,43,22,.35);outline-offset:-9px;box-shadow:0 18px 50px rgba(0,0,0,.55)">' + WPP + 'Toque no botão abaixo</div>', 1920),
        "seta": layer("<div style='position:absolute;left:50%;top:0;transform:translateX(-50%)'><svg viewBox='0 0 24 24' width='120' height='120' fill='none' "
                      "stroke='#F5C542' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round' style='filter:drop-shadow(0 4px 10px rgba(0,0,0,.7))'>"
                      "<path d='M12 3v17M5 13l7 7 7-7'/></svg></div>", 130),
        "logo": layer(f'<div style="position:absolute;left:50%;top:290px;transform:translateX(-50%);width:240px;filter:drop-shadow(0 8px 24px rgba(0,0,0,.7))">{BRASAO}</div>'
                      '<div style="position:absolute;left:0;right:0;bottom:0;height:30px;background:var(--xadrez),var(--pano)"></div>', 1920),
        "bilhete": layer('<div style="position:absolute;left:0;right:0;top:560px;text-align:center"><span style="display:inline-block;transform:rotate(-4deg);'
                         'font:400 62px var(--f-mao);color:var(--milho);text-shadow:0 3px 14px rgba(0,0,0,.7)">é trem bão, sô!</span></div>', 1920),
    }
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        for name, (h_, hgt) in layers.items():
            f = work / f"{name}.html"
            f.write_text(h_, encoding="utf-8")
            pg.set_viewport_size({"width": 1080, "height": hgt})
            pg.goto(f.as_uri(), wait_until="networkidle")
            pg.evaluate("document.fonts.ready")
            pg.wait_for_timeout(150)
            pg.screenshot(path=str(work / f"{name}.png"), omit_background=True)
        b.close()

    n = int(DUR * 30)
    fc = (f"[1:v]scale=1080:1920,zoompan=z='1+0.08*on/{n}':d={n}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1080x1920:fps=30,"
          f"format=yuv420p,eq=brightness=-0.16:saturation=0.8,gblur=sigma=3,"
          f"drawbox=c=0x0B2019@0.55:t=fill,trim=duration={DUR},setpts=PTS-STARTPTS[bg];"
          f"[2:v]format=rgba,fade=t=in:st=0.15:d=0.35:alpha=1[pg];"
          f"[3:v]format=rgba,fade=t=in:st=0.75:d=0.35:alpha=1[ac];"
          f"[4:v]format=rgba,fade=t=in:st=1.25:d=0.3:alpha=1[pl];"
          f"[5:v]format=rgba,fade=t=in:st=1.6:d=0.25:alpha=1[st];"
          f"[6:v]format=rgba,fade=t=in:st=0.1:d=0.4:alpha=1[lg];"
          f"[7:v]format=rgba,fade=t=in:st=1.9:d=0.3:alpha=1[bl];"
          f"[bg][lg]overlay=0:0[v1];"
          f"[v1][pg]overlay=0:'-40+40*min(1,max(0,(t-0.15)/0.35))'[v2];"
          f"[v2][ac]overlay=0:'-40+40*min(1,max(0,(t-0.75)/0.35))'[v3];"
          f"[v3][pl]overlay=0:'-40+40*min(1,max(0,(t-1.25)/0.3))'[v4];"
          f"[v4][bl]overlay=0:0[v5];"
          f"[v5][st]overlay=0:'1210+30*(1-cos(2*PI*(t-1.6)*1.2))':enable='gte(t,1.6)',"
          f"fps=30,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[ec];"
          f"[0:v]fps=30,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[main];"
          f"[main][ec]xfade=transition=fade:duration=0.3:offset={dur - 0.3:.3f}[vout];"
          f"[0:a]aresample=48000,afade=t=out:st={dur - 0.4:.3f}:d=0.4[a0];"
          f"[8:a]adelay={int((dur - 0.3) * 1000)}:all=1,volume=0.9[sw];"
          f"[9:a]adelay={int((dur - 0.3 + 1.6) * 1000)}:all=1,volume=0.7[pp];"
          f"[a0][sw][pp]amix=inputs=3:duration=longest:normalize=0,alimiter=limit=0.95,"
          f"atrim=duration={dur - 0.3 + DUR:.3f}[aout]")
    (work / "fc.txt").write_text(fc, encoding="utf-8")
    out = BASE / "final" / f"{vid}.mp4"
    loop = lambda f: ["-loop", "1", "-t", str(DUR), "-i", str(work / f)]
    cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(src), *loop("last.png"), *loop("pergunta.png"), *loop("acao.png"),
           *loop("pill.png"), *loop("seta.png"), *loop("logo.png"), *loop("bilhete.png"),
           "-i", str(BASE / "sfx" / "entrada.wav"), "-i", str(BASE / "sfx" / "pop.wav"),
           "-filter_complex_script", str(work / "fc.txt"), "-map", "[vout]", "-map", "[aout]",
           "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-pix_fmt", "yuv420p", "-r", "30",
           "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(out)]
    subprocess.run(cmd, check=True)
    print("ok", out)


if __name__ == "__main__":
    for v in sys.argv[1:]:
        main(v)
