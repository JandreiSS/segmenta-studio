# Gera os ícones do app a partir da marca do cabeçalho (quadrado azul-marinho com anel branco).
# Uso: python scripts/gerar-icones.py  (na pasta apps/mobile)
from PIL import Image, ImageDraw

NAVY = (11, 31, 82, 255)  # colors.primary
WHITE = (255, 255, 255, 255)
OUT = 'assets/images'
SS = 4  # supersampling para bordas suaves

# Proporções do BrandMark: anel de raio 5 e traço 2 num desenho de 14, ocupando metade do quadrado.
RING_R = 5 / 14 * 0.5
RING_W = 2 / 14 * 0.5


def draw(size, *, bg=True, radius=0.0, ring_scale=1.0, ring_color=WHITE):
    s = size * SS
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if bg:
        d.rounded_rectangle((0, 0, s - 1, s - 1), radius=int(s * radius), fill=NAVY)
    r = s * RING_R * ring_scale
    w = s * RING_W * ring_scale
    c = s / 2
    # anel = disco externo menos disco interno (traço centrado no raio)
    d.ellipse((c - r - w / 2, c - r - w / 2, c + r + w / 2, c + r + w / 2), fill=ring_color)
    hole = Image.new('L', (s, s), 0)
    ImageDraw.Draw(hole).ellipse((c - r + w / 2, c - r + w / 2, c + r - w / 2, c + r - w / 2), fill=255)
    fill = Image.new('RGBA', (s, s), NAVY if bg else (0, 0, 0, 0))
    im.paste(fill, (0, 0), hole)
    return im.resize((size, size), Image.LANCZOS)


# Ícone principal (lojas e sistema arredondam sozinhos): quadrado cheio.
draw(1024).save(f'{OUT}/icon.png')
# Favicon e splash: já com os cantos do cabeçalho (8 px em 28 px).
draw(48, radius=8 / 28).save(f'{OUT}/favicon.png')
draw(228, radius=8 / 28).save(f'{OUT}/splash-icon.png')
# Android adaptativo: 108 dp, dos quais só os 72 dp centrais aparecem.
draw(512, bg=False, ring_scale=72 / 108).save(f'{OUT}/android-icon-foreground.png')
Image.new('RGBA', (512, 512), NAVY).save(f'{OUT}/android-icon-background.png')
draw(432, bg=False, ring_scale=72 / 108).save(f'{OUT}/android-icon-monochrome.png')
print('ícones gerados em', OUT)
