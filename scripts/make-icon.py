from PIL import Image, ImageDraw, ImageFilter
import numpy as np
import math
import os

SIZE = 1024
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "build")

image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# Rounded deep-indigo tile.
y = np.linspace(0, 1, SIZE)[:, None]
r = (17 + 13 * y).astype(np.uint8)
g = (21 + 14 * y).astype(np.uint8)
b = (37 + 22 * y).astype(np.uint8)
tile = np.zeros((SIZE, SIZE, 4), dtype=np.uint8)
tile[:, :, 0] = np.broadcast_to(r, (SIZE, SIZE))
tile[:, :, 1] = np.broadcast_to(g, (SIZE, SIZE))
tile[:, :, 2] = np.broadcast_to(b, (SIZE, SIZE))
tile[:, :, 3] = 255
tile_img = Image.fromarray(tile, "RGBA")
mask = Image.new("L", (SIZE, SIZE), 0)
mask_draw = ImageDraw.Draw(mask)
mask_draw.rounded_rectangle((24, 24, SIZE - 24, SIZE - 24), radius=224, fill=255)
mask = mask.filter(ImageFilter.GaussianBlur(1.2))
image.paste(tile_img, (0, 0), mask)

# Subtle edge and blue atmosphere.
edge = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
edge_draw = ImageDraw.Draw(edge)
edge_draw.rounded_rectangle(
    (30, 30, SIZE - 30, SIZE - 30),
    radius=218,
    outline=(126, 166, 255, 42),
    width=3,
)
image.alpha_composite(edge)

glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
glow_draw = ImageDraw.Draw(glow)
for radius, alpha in ((410, 32), (360, 48), (320, 64)):
    glow_draw.ellipse(
        (512 - radius, 512 - radius, 512 + radius, 512 + radius),
        fill=(53, 93, 255, alpha),
    )
glow = glow.filter(ImageFilter.GaussianBlur(44))
image.alpha_composite(glow)

# Orb radial gradient.
orb = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
orb_pixels = np.zeros((SIZE, SIZE, 4), dtype=np.uint8)
cy, cx = 500, 512
radius = 304
yy, xx = np.mgrid[0:SIZE, 0:SIZE]
dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / radius
inside = dist <= 1.0
t = np.clip(dist, 0, 1)
# Pale moon: ivory center to soft lavender edge.
orb_pixels[:, :, 0] = np.clip(255 - 38 * t, 0, 255).astype(np.uint8)
orb_pixels[:, :, 1] = np.clip(253 - 40 * t, 0, 255).astype(np.uint8)
orb_pixels[:, :, 2] = np.clip(255 - 24 * t, 0, 255).astype(np.uint8)
orb_pixels[:, :, 3] = np.where(inside, 255, 0).astype(np.uint8)
orb = Image.fromarray(orb_pixels, "RGBA")

# Rim and lower shadow.
rim = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
rim_draw = ImageDraw.Draw(rim)
rim_draw.ellipse(
    (cx - radius, cy - radius, cx + radius, cy + radius),
    outline=(255, 255, 255, 150),
    width=4,
)
lower = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
lower_draw = ImageDraw.Draw(lower)
lower_draw.ellipse(
    (cx - radius + 10, cy - radius + 22, cx + radius - 10, cy + radius + 18),
    fill=(96, 82, 142, 42),
)
lower = lower.filter(ImageFilter.GaussianBlur(28))
image.alpha_composite(lower)
image.alpha_composite(orb)
image.alpha_composite(rim)

# Eyes: two vertical I bars.
eyes = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
eyes_draw = ImageDraw.Draw(eyes)
eye_top, eye_bottom = 398, 602
for x in (438, 574):
    eyes_draw.rounded_rectangle(
        (x, eye_top, x + 72, eye_bottom),
        radius=36,
        fill=(18, 23, 38, 255),
    )
    eyes_draw.rounded_rectangle(
        (x + 12, eye_top + 16, x + 24, eye_bottom - 28),
        radius=6,
        fill=(255, 255, 255, 28),
    )
image.alpha_composite(eyes)

# Orb highlight.
highlight = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
h_draw = ImageDraw.Draw(highlight)
h_draw.arc(
    (cx - 245, cy - 250, cx + 245, cy + 230),
    start=198,
    end=318,
    fill=(255, 255, 255, 118),
    width=10,
)
highlight = highlight.filter(ImageFilter.GaussianBlur(4))
image.alpha_composite(highlight)

# Sparse blue particles around the orb.
particles = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
p_draw = ImageDraw.Draw(particles)
for index in range(28):
    angle = (index / 28) * math.tau + 0.18
    orbit = 330 + (index % 4) * 15
    x = cx + math.cos(angle) * orbit
    y = cy + math.sin(angle) * orbit * 0.88
    size = 4 if index % 5 else 7
    color = (122, 208, 255, 145) if index % 3 else (97, 235, 176, 130)
    p_draw.ellipse((x - size, y - size, x + size, y + size), fill=color)
particles = particles.filter(ImageFilter.GaussianBlur(1.5))
image.alpha_composite(particles)

# Export.
os.makedirs(OUT, exist_ok=True)
image.save(
    os.path.join(OUT, "icon.ico"),
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print("icon generated")
