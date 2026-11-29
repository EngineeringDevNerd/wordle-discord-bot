"""Draws the letter tiles in emoji/. You only need this to change how they look;
the finished images are already in the repo. Needs Python 3 and Pillow."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SIZE = 128
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
# state suffix: (tile color, letter color)
STATES = {
    "u": ("#818384", "#ffffff"),  # not tried yet
    "x": ("#3a3a3c", "#7c7c80"),  # not in the word (greyed out)
    "y": ("#b59f3b", "#ffffff"),  # in the word, wrong spot
    "g": ("#538d4e", "#ffffff"),  # right spot
}

out = Path(__file__).resolve().parent.parent / "emoji"
out.mkdir(exist_ok=True)
font = ImageFont.truetype(FONT, 84)
for letter in "abcdefghijklmnopqrstuvwxyz":
    for state, (bg, fg) in STATES.items():
        img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([4, 4, SIZE - 5, SIZE - 5], radius=18, fill=bg)
        d.text((SIZE / 2, SIZE / 2 + 2), letter.upper(), font=font, fill=fg, anchor="mm")
        img.save(out / f"{letter}_{state}.png", optimize=True)

# An empty slot on the board: just an outline.
img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
ImageDraw.Draw(img).rounded_rectangle([6, 6, SIZE - 7, SIZE - 7], radius=18, outline="#565758", width=8)
img.save(out / "blank.png", optimize=True)
print("Wrote", len(list(out.glob("*.png"))), "tiles to", out)
