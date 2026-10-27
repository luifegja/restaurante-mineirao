"""Exporta as peças para a web (vitrine /social-media/) e gera o manifest.json.

Uso: python pecas/exportar_web.py
Entradas: pecas/out/<ID>/*.png, videos/final/<ID>.mp4, pecas/copy.json, videos/videos.json
Saída:    public/assets/social/<ID>/... + public/assets/social/manifest.json
"""
import json, subprocess
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "pecas" / "out"
FINAL = ROOT / "videos" / "final"
DST = ROOT / "public" / "assets" / "social"


def jpg(src: Path, dst: Path, w=1080):
    im = Image.open(src).convert("RGB")
    if im.width > w:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    dst.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst, quality=84, optimize=True, progressive=True)
    return dst.relative_to(DST).as_posix()


def main():
    copy = json.loads((ROOT / "pecas" / "copy.json").read_text(encoding="utf-8"))
    videos = json.loads((ROOT / "videos" / "videos.json").read_text(encoding="utf-8"))
    itens = []
    for pid, e in copy["estaticos"].items():
        itens.append({"id": pid, "tipo": "estatico", "titulo": e["titulo"].replace("*", ""), "legenda": e["legenda"],
                      "midia": [jpg(OUT / pid / "estatico.png", DST / pid / "estatico.jpg")],
                      "story": jpg(OUT / pid / "estatico-9x16.png", DST / pid / "story.jpg")})
    for pid, c in copy["carrosseis"].items():
        itens.append({"id": pid, "tipo": "carrossel", "titulo": c["slides"][0]["titulo"].replace("*", ""), "legenda": c["legenda"],
                      "midia": [jpg(OUT / pid / f"q{i}.png", DST / pid / f"c{i}.jpg") for i in range(1, 6)]})
    for vid, v in videos.items():
        d = DST / vid
        d.mkdir(parents=True, exist_ok=True)
        # 720p leve para a vitrine (Cloudflare Pages aceita até 25MB por arquivo)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(FINAL / f"{vid}.mp4"), "-vf", "scale=720:1280",
                        "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-maxrate", "1500k", "-bufsize", "3000k",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(d / "reel.mp4")], check=True)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "2.5", "-i", str(FINAL / f"{vid}.mp4"), "-frames:v", "1",
                        "-vf", "scale=720:1280", "-q:v", "4", str(d / "poster.jpg")], check=True)
        itens.append({"id": vid, "tipo": "reel", "titulo": v["titulo"], "legenda": v["legenda"],
                      "midia": [f"{vid}/reel.mp4"], "poster": f"{vid}/poster.jpg"})
    (DST / "manifest.json").write_text(json.dumps({"conta": "restaurantemineirao833", "itens": itens}, ensure_ascii=False, indent=1), encoding="utf-8")
    for f in sorted(DST.rglob("*.mp4")):
        print(f.relative_to(DST), round(f.stat().st_size / 1e6, 1), "MB")
    print("ok", len(itens), "itens")


if __name__ == "__main__":
    main()
