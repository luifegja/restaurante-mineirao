"""Vetoriza o logo padrão do cliente (midia/logo/padrao-cliente.jpg, arte 3D 1536px)
e gera public/assets/logo/brasao.svg (fonte única; depois rodar pecas/marca.py).

Uso: python pecas/vetorizar_logo.py
1. Máscaras de cor: dourado = coroa, volutas, medalhão RM e filetes; prata = MINEIRÃO/RESTAURANTE.
   Brilhos especulares do ouro (pouco saturados) são devolvidos à camada dourada.
2. Máscara ampliada 3x, desfocada e re-limiarizada para tirar o serrilhado do relevo 3D.
3. potrace → curvas Bézier. Dourado usa o gradiente #bOuro; letras usam a classe .nome do ds.css
   (creme no fundo escuro, verde-mata com data-brasao="claro").
Depuração (máscaras) em midia/logo/trace/.
"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
import potrace

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "midia" / "logo" / "padrao-cliente.jpg"
DBG = ROOT / "midia" / "logo" / "trace"
SVG = ROOT / "public" / "assets" / "logo" / "brasao.svg"
ESC = 3            # ampliação antes do traçado
TEXTO_Y = (650, 1040)  # faixa das letras prateadas no original


def sem_ruido(m, minimo):
    lab, n = ndi.label(m)
    if not n:
        return m
    tam = ndi.sum(m, lab, range(1, n + 1))
    return np.isin(lab, np.where(tam >= minimo)[0] + 1)


def tapa_furos(m, ate):
    furos = ndi.binary_fill_holes(m) & ~m
    lab, n = ndi.label(furos)
    if not n:
        return m
    tam = ndi.sum(furos, lab, range(1, n + 1))
    return m | np.isin(lab, np.where(tam <= ate)[0] + 1)


def mascaras():
    im = Image.open(SRC).convert("RGB")
    hsv = np.asarray(im.convert("HSV")).astype(float)
    h, s, v = hsv[..., 0] * 360 / 255, hsv[..., 1] / 255, hsv[..., 2] / 255
    ouro = (h > 18) & (h < 62) & (s > 0.33) & (v > 0.28)
    claro = (s < 0.24) & (v > 0.42)
    yy = np.arange(v.shape[0])[:, None]
    faixa = (yy >= TEXTO_Y[0]) & (yy <= TEXTO_Y[1])
    xx = np.arange(v.shape[1])[None, :]
    # na linha de RESTAURANTE os filetes dourados encostam no texto: prata só entre eles
    linha_sub = (yy >= 925) & ((xx < 330) | (xx > 1205))
    prata = claro & faixa & ~linha_sub
    claro = claro & ~(faixa & ~linha_sub)
    ouro = ouro | claro                     # brilhos especulares do ouro
    ouro = ndi.binary_closing(ouro, iterations=2)
    ouro = tapa_furos(sem_ruido(ouro, 80), 18)   # mantém as contas da coroa
    prata = ndi.binary_closing(prata, iterations=1)
    prata = tapa_furos(sem_ruido(prata, 60), 30)
    return ouro, prata


def suaviza(m, sigma, fecha=0):
    f = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).resize(
        (m.shape[1] * ESC, m.shape[0] * ESC), Image.BILINEAR)).astype(float) / 255
    g = ndi.gaussian_filter(f, sigma) > 0.5
    if fecha:  # fecha os entalhes deixados pela sombra do relevo
        g = ndi.binary_closing(g, structure=ndi.generate_binary_structure(2, 1), iterations=fecha)
        g = ndi.gaussian_filter(g.astype(float), sigma) > 0.5
    return g


def tracar(m, turd):
    bm = potrace.Bitmap(~m)  # potracer traça os pixels False
    plist = bm.trace(turdsize=turd, turnpolicy=potrace.POTRACE_TURNPOLICY_MINORITY,
                     alphamax=1.0, opticurve=True, opttolerance=0.45)
    # comandos relativos com inteiros no espaço ampliado (precisão de 1/ESC px): arquivo leve
    d = []
    n = lambda v: str(v)
    for curve in plist:
        cx, cy = round(curve.start_point.x), round(curve.start_point.y)
        d.append(f"M{cx} {cy}")
        for seg in curve.segments:
            if seg.is_corner:
                pts = [seg.c, seg.end_point]
                for p in pts:
                    x, y = round(p.x), round(p.y)
                    d.append(f"l{x - cx} {y - cy}")
                    cx, cy = x, y
            else:
                a = [(round(p.x), round(p.y)) for p in (seg.c1, seg.c2, seg.end_point)]
                d.append("c" + " ".join(f"{x - cx} {y - cy}" for x, y in a))
                cx, cy = a[2]
        d.append("z")
    return "".join(d).replace(" -", "-")


def coroa():
    """Faixa e contas da coroa, redesenhadas (no 3D eram relevo ouro sobre ouro e somem na máscara).
    Medidas tiradas do original: 9 contas a cada 33px em arco, centro x=771; faixa entre y≈283 e y≈360."""
    E = ESC
    contas = "".join(
        f'<circle cx="{(771 + k * 33) * E}" cy="{round((313 + 0.00055 * (k * 33) ** 2) * E)}" r="{6 * E}"/>'
        for k in range(-4, 5))
    faixa = (f'M{604 * E} {300 * E}Q{771 * E} {268 * E} {938 * E} {300 * E}')
    return (f'<g class="coroa-det" fill="#8A6418"><path d="{faixa}" fill="none" stroke="#8A6418" '
            f'stroke-width="{4 * E}" stroke-linecap="round"/>{contas}</g>')


def caixa(*ms, pad=14):
    m = np.logical_or.reduce(ms)
    ys, xs = np.where(m)
    return xs.min() - pad, ys.min() - pad, xs.max() - xs.min() + 2 * pad, ys.max() - ys.min() + 2 * pad


def main():
    DBG.mkdir(parents=True, exist_ok=True)
    ouro, prata = mascaras()
    for nome, m in (("ouro", ouro), ("prata", prata)):
        Image.fromarray((~m * 255).astype(np.uint8)).save(DBG / f"{nome}.png")
    d_ouro = tracar(suaviza(ouro, 3.4, 3), 80)
    d_prata = tracar(suaviza(prata, 3.0, 5), 40)
    x, y, w, h = (v * ESC for v in caixa(ouro, prata))
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {w} {h}" class="brasao" role="img" aria-label="Mineirão Restaurante">
  <!-- vetorizado de midia/logo/padrao-cliente.jpg por pecas/vetorizar_logo.py; não editar à mão -->
  <defs>
    <linearGradient id="bOuro" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F6DC8A"/><stop offset=".45" stop-color="#D4A43A"/><stop offset="1" stop-color="#9C7420"/>
    </linearGradient>
  </defs>
  <path class="ouro" fill="url(#bOuro)" fill-rule="evenodd" d="{d_ouro}"/>
  {coroa()}
  <path class="nome" fill-rule="evenodd" d="{d_prata}"/>
</svg>
'''
    SVG.write_text(svg, encoding="utf-8")
    print("viewBox", x, y, w, h, "| ouro", len(d_ouro), "prata", len(d_prata), "bytes", len(svg))


if __name__ == "__main__":
    main()
