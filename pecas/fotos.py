"""Prepara o banco de fotos: recorta legendas/stickers queimados nos frames dos reels e exporta WebP.

Uso: python pecas/fotos.py
Entrada: midia/fotos/*.jpg (frames extraídos dos reels do @restaurantemineirao833)
Saída:   public/assets/fotos/<nome>.webp (máx. 1080px de largura)
"""
from pathlib import Path
from PIL import Image, ImageEnhance

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "midia" / "fotos"
DST = ROOT / "public" / "assets" / "fotos"

# nome -> (x0, y0, x1, y1) em px do frame original; None = frame inteiro
CROPS = {
    "buffet-novo": (0, 230, 720, 1050),     # tira o "A PARTIR DE R$30" e a legenda
    "fachada": (0, 0, 720, 1040),           # tira a legenda "MINEIRÃO"
    "salao": (0, 330, 720, 990),            # tira legenda do topo e o selo do canto
    "sorvete": (0, 0, 720, 1060),
    "grelha": (0, 60, 576, 1024),           # tira marca d'água do CapCut
    "picanha": (0, 60, 576, 1024),
    "picanha-corte": (0, 60, 576, 1024),
}
SKIP = {"logo-escuro", "selo-verde"}        # viram referência, não foto


def main():
    DST.mkdir(parents=True, exist_ok=True)
    for f in sorted(SRC.glob("*.jpg")):
        if f.stem in SKIP:
            continue
        im = Image.open(f).convert("RGB")
        box = CROPS.get(f.stem)
        if box:
            im = im.crop(box)
        if im.width > 1080:
            im = im.resize((1080, round(im.height * 1080 / im.width)), Image.LANCZOS)
        im = ImageEnhance.Color(im).enhance(1.08)      # frames de reel saem lavados
        im = ImageEnhance.Contrast(im).enhance(1.04)
        im.save(DST / f"{f.stem}.webp", quality=84, method=6)
        print("ok", f.stem, im.size)


if __name__ == "__main__":
    main()
