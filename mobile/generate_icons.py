import os
from PIL import Image, ImageDraw

BASE_DIR = r"d:\projects\nexus\mobile\res"
DENSITIES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

OBSIDIAN = (10, 10, 12, 255)       # #0A0A0C
SURFACE = (20, 20, 26, 255)        # #14141A
BORDER = (58, 50, 62, 255)         # subtle warm dark border
BLUSH = (242, 184, 198, 255)       # #F2B8C6
BLUSH_DEEP = (218, 152, 170, 255)  # subtle depth shade
BLUSH_CORE = (255, 224, 232, 255)  # crisp highlight

def draw_icon(size, is_round=False):
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(s * 0.04)
    if is_round:
        draw.ellipse([pad, pad, s - pad, s - pad], fill=OBSIDIAN, outline=BORDER, width=max(2, s // 56))
    else:
        radius = int(s * 0.22)
        draw.rounded_rectangle([pad, pad, s - pad, s - pad], radius=radius, fill=OBSIDIAN, outline=BORDER, width=max(2, s // 56))

    # Proper alpha-composited radial blush glow inside the icon
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    cx, cy = s // 2, s // 2
    for i in range(10, 0, -1):
        r = int(s * (0.08 + i * 0.032))
        alpha = int(10 * (11 - i) / 10)
        gdraw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(242, 184, 198, alpha))

    # Mask glow to icon silhouette
    mask = Image.new("L", (s, s), 0)
    mdraw = ImageDraw.Draw(mask)
    if is_round:
        mdraw.ellipse([pad, pad, s - pad, s - pad], fill=255)
    else:
        mdraw.rounded_rectangle([pad, pad, s - pad, s - pad], radius=int(s * 0.22), fill=255)
    glow.putalpha(Image.fromarray(
        __import__("numpy").minimum(
            __import__("numpy").array(glow.split()[3]),
            __import__("numpy").array(mask),
        )
    ) if False else Image.composite(glow.split()[3], Image.new("L", (s, s), 0), mask))
    img = Image.alpha_composite(img, glow)

    # Subtle inner glass frame
    overlay = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)
    card_pad = int(s * 0.17)
    odraw.rounded_rectangle(
        [card_pad, card_pad, s - card_pad, s - card_pad],
        radius=int(s * 0.15),
        fill=(18, 18, 24, 190),
        outline=(242, 184, 198, 52),
        width=max(2, s // 80),
    )

    # Minimal geometric "N" monogram
    left = int(s * 0.32)
    right = int(s * 0.68)
    top = int(s * 0.31)
    bottom = int(s * 0.69)
    stroke = max(4, int(s * 0.088))
    cap = stroke // 2

    # Vertical pillars
    odraw.line([(left, bottom), (left, top)], fill=BLUSH_DEEP, width=stroke)
    odraw.line([(right, bottom), (right, top)], fill=BLUSH_DEEP, width=stroke)
    # Crisp highlighted diagonal
    odraw.line([(left, top), (right, bottom)], fill=BLUSH, width=stroke)

    # Rounded caps
    for (x, y), col in [
        ((left, top), BLUSH_CORE),
        ((left, bottom), BLUSH_DEEP),
        ((right, top), BLUSH_DEEP),
        ((right, bottom), BLUSH),
    ]:
        odraw.ellipse([x - cap, y - cap, x + cap, y + cap], fill=col)

    # Tiny Blush status indicator dot
    dot_r = max(2, int(s * 0.025))
    dx = s - card_pad - int(s * 0.075)
    dy = card_pad + int(s * 0.075)
    odraw.ellipse([dx - dot_r, dy - dot_r, dx + dot_r, dy + dot_r], fill=BLUSH_CORE)

    img = Image.alpha_composite(img, overlay)
    return img.resize((size, size), Image.Resampling.LANCZOS)

for folder, size in DENSITIES.items():
    out_dir = os.path.join(BASE_DIR, folder)
    os.makedirs(out_dir, exist_ok=True)
    draw_icon(size, is_round=False).save(os.path.join(out_dir, "ic_launcher.png"), "PNG")
    draw_icon(size, is_round=True).save(os.path.join(out_dir, "ic_launcher_round.png"), "PNG")
    print(f"Generated {folder} ({size}x{size})")
