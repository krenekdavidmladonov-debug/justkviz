"""Render the JustKvíz tutorials from the local demo screencasts and audio masters."""

import bisect
import json
import math
import sys
import wave
from functools import lru_cache
from pathlib import Path

import av
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

cv2.setNumThreads(3)
fps = 25
root = Path("seven")
videos = json.loads((root / "videos.json").read_text("utf8"))
keys = "1234567"
title = [
    "Příprava otázek",
    "Akce a registrace",
    "Verze kvízu",
    "Před večerem",
    "Moderování",
    "Body a finále",
    "Bez internetu",
]
navy = "#081423"
gold = "#ffc136"
white = "#f6fafc"
mint = "#5ce3ca"


def font(size, bold=False):
    return ImageFont.truetype("C:/Windows/Fonts/segoeui" + ("b" if bold else "") + ".ttf", size)


def tx(d, x, y, s, c=white, sz=44, b=True):
    d.text((x, y), s, font=font(sz, b), fill=c, anchor="lm")


def image():
    return Image.new("RGB", (1920, 1080), navy)


def array(im):
    return cv2.cvtColor(np.array(im), cv2.COLOR_RGB2BGR)


@lru_cache(2)
def head(i, note):
    im = image()
    d = ImageDraw.Draw(im)
    tx(d, 72, 41, "JustKvíz", gold, 34)
    tx(d, 268, 42, keys[i] + "    /    " + title[i], white, 33)
    tx(d, 805, 42, note, mint, 26, False)
    for j in range(7):
        x = 1560 + j * 38
        d.rounded_rectangle((x, 25, x + 32, 59), 6, fill=gold if j == i else "#1a3045")
        tx(d, x + 8, 41, keys[j], navy if j == i else white, 21)
    return array(im)


def smooth(t):
    return 0.5 - 0.5 * math.cos(math.pi * max(0, min(1, t)))


@lru_cache(None)
def clip(id):
    d = json.loads(Path("clips/" + id + ".json").read_text("utf8"))
    return {
        k: [(t / 1000, *args) for t, name, *args in d if name == k]
        for k in ["frame", "move", "focus", "click", "end"]
    }


@lru_cache(4)
def jpg(f):
    return cv2.imread(f)


def idx(seq, t):
    return max(0, bisect.bisect_right(seq, t, key=lambda e: e[0]) - 1)


def position(seq, t):
    i = idx(seq, t)
    u = seq[i]
    v = seq[min(len(seq) - 1, i + 1)]
    a = (t - u[0]) / max(0.001, v[0] - u[0])
    return np.array(u[1:3]) * (1 - a) + np.array(v[1:3]) * a


def screen(frame, id, t):
    d = clip(id)
    s = jpg(d["frame"][idx(d["frame"], t)][1])
    z = 1.0
    x, y = 680, 382.5
    for a, u, v, k, name in d["focus"]:
        if a > t + 0.1:
            break
        q = smooth((t - a + 0.1) / 0.64)
        z += (k - z) * q
        x += (u - x) * q
        y += (v - y) * q
    w, h = 1360 / z, 765 / z
    x = np.clip(x - w * 0.5, 0, 1360 - w)
    y = np.clip(y - h * 0.5, 0, 765 - h)
    scale = 1760 / w
    dst = frame[80:1070, 80:1840]
    cv2.warpAffine(
        s,
        np.array([[scale, 0, -x * scale], [0, scale, -y * scale]]),
        (1760, 990),
        dst=dst,
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_REPLICATE,
    )
    if id in ["e5", "g5", "g7", "f3"]:
        return
    for a, xx, yy in d["click"]:
        if 0 <= t - a < 0.50:
            at = (int((xx - x) * scale), int((yy - y) * scale))
            cv2.circle(dst, at, int(12 + (t - a) * 62), (58, 206, 255), 4, cv2.LINE_AA)
    pos = np.int32((position(d["move"], t) - [x, y]) * scale)
    poly = np.int32([[0, 0], [2, 39], [11, 29], [20, 46], [28, 42], [19, 25], [34, 24]]) + pos
    cv2.polylines(dst, [poly], True, (12, 18, 30), 7, cv2.LINE_AA)
    cv2.fillPoly(dst, [poly], (45, 201, 255), cv2.LINE_AA)


cards = {
    "model": (
        "Odkud spustíte večer?",
        [
            ("01", "Kvíz", "Otázky, kola a média v knihovně"),
            ("02", "Akce", "Termín, místo, týmy a body"),
            ("03", "Připravená verze", "Zamčená kopie pro konkrétní večer"),
        ],
        [0, 4, 7],
    ),
    "repair": (
        "Po každé změně verze",
        [
            ("01", "Ověřte číslo verze", "Před začátkem hry zkontrolujte kvíz v detailu akce."),
            ("02", "Chraňte zapsané body", "Při neslučitelných kolech změnu zrušte."),
            ("03", "Obnovte podklady", "Připravte nový tisk a offline zálohu."),
        ],
        [0, 2, 4],
    ),
    "display": (
        "Rozšiřte plochu notebooku",
        [
            ("01", "Notebook", "Soukromé ovládání a správné odpovědi"),
            ("02", "Plátno", "Pouze okno projektoru pro hráče"),
        ],
        [0, 1.8],
    ),
    "off": (
        "Výpadek internetu",
        [
            ("01", "Rozbalte celý ZIP", "Soukromou zálohu najdete mezi staženými soubory."),
            ("02", "JustKviz-offline.html", "Otevřete v prohlížeči Chrome nebo Edge."),
            ("03", "media", "Složku s ukázkami nechte vedle souboru HTML."),
        ],
        [0, 2, 6],
    ),
    "import": (
        "Pouze po dohrání",
        [
            ("01", "Vraťte se k původní akci", "Přihlaste se účtem, který vytvořil ZIP."),
            ("02", "Vyberte poslední JSON", "Před potvrzením zkontrolujte všechny rozdíly."),
        ],
        [0, 3],
    ),
}


@lru_cache(None)
def cardpic(key, level):
    name, rows, _ = cards[key]
    im = image()
    d = ImageDraw.Draw(im)
    tx(d, 176, 213, name, white, 74)
    for n, (ix, main, hint) in enumerate(rows[:level]):
        y = 330 + 196 * n
        d.rounded_rectangle((172, y, 1748, y + 171), 24, fill="#11263c")
        tx(d, 226, y + 84, ix, gold, 48)
        tx(d, 345, y + 56, main, mint, 44)
        tx(d, 345, y + 119, hint, white, 34, False)
    return array(im)[90:1060]


def card(f, key, t):
    ts = cards[key][2]
    n = bisect.bisect_right(ts, t)
    if n == 0:
        f[90:1060] = cardpic(key, 0)
        return
    v = smooth((t - ts[n - 1]) / 0.44)
    if v >= 1:
        f[90:1060] = cardpic(key, n)
    else:
        cv2.addWeighted(cardpic(key, n - 1), 1 - v, cardpic(key, n), v, 0, dst=f[90:1060])


# Start in seconds, recording ID, source range and on-screen cue.
edits = [
    [
        (8.3, "model", 0, 0, "Od knihovny k živé hře"),
        (19.2, "a1", 1.8, 6.6, "Kvízy   /   + Nový kvíz"),
        (27.4, "a1", 9.4, 16.9, "Jedna otázka v prvním kole"),
        (34.4, "a2", 2.8, 8.4, "Osnova   /   přidání otázky a kola"),
        (40.3, "a3", 7, 12.1, "Uložit vše   →   Zkouška"),
    ],
    [
        (9.9, "b1x", 0, 15.7, "Založení večera"),
        (23.4, "b1", 15.65, 16.6, "Vytvořit akci"),
        (24.6, "b2", 0, 1.3, "Stav   /   Naplánováno"),
        (27.3, "b2", 1.3, 4.4, "Zveřejnění potvrďte podruhé"),
        (33.8, "b2", 5, 9.7, "Veřejný odkaz pro hráče"),
        (42.4, "b2", 9.8, 15.1, "Tým přidaný na místě"),
    ],
    [
        (9.3, "c1", 0.1, 2.6, "Dokončit přípravu   →   Kvíz"),
        (13, "c1", 2.6, 5.9, "3 kola    /    15 otázek"),
        (21.3, "c1", 5.9, 8.55, "Připravit ke hraní   →   Připraveno"),
        (28.3, "c2", 0, 7, "Oprava v knihovně"),
        (35.6, "c3", 0, 2.2, "Ověřit novější změny v knihovně"),
        (41.8, "c3", 2.2, 7.5, "Výběr a potvrzení nové verze"),
        (46.9, "repair", 0, 0, "Před první otázkou"),
    ],
    [
        (8.6, "d1", 0.4, 4.9, "Hrací arch pro hráče"),
        (15.7, "d1", 4.9, 10.8, "Klíč patří pouze rozhodčímu"),
        (21.9, "d2", 0, 3.8, "Zkontrolujte konec platnosti"),
        (30.2, "d2", 3.8, 8.5, "Soukromý odkaz   /   bez přihlášení"),
        (39.6, "d3", 0, 3.3, "Pojistka před večerem"),
        (45.7, "d3", 3.3, 5.8, "ZIP obsahuje odpovědi bez hesla"),
    ],
    [
        (8.4, "display", 0, 0, "Dvě samostatné plochy"),
        (13.7, "e1", 0, 3.25, "Volitelná kontrola služeb"),
        (18.9, "e1", 3.3, 5.35, "Moderátor   /   soukromé okno"),
        (22, "e1", 5.35, 7.9, "Otevřít projektor"),
        (24.5, "e2", 0, 3.35, "Projektor   /   obraz pro sál"),
        (28.6, "e3", 0, 1.65, "Návrat k otevřenému oknu"),
        (33.2, "e3", 1.65, 11.6, "Další →    /    ← Předchozí"),
        (43.6, "e4", 0.1, 3.4, "Odhalit odpověď"),
        (48.4, "e4", 3.4, 7.3, "Zvuk   /   Play a Stop"),
        (52.15, "e5", 0.1, 1.45, "Video na plátně"),
        (53.5, "e6b", 0, 4.42, "Rekapitulace kola"),
    ],
    [
        (8.6, "phone2", 0, 1.5, "Rozhodčí   /   soukromý odkaz"),
        (12.2, "phone2", 1.5, 3.9, "Rozhodčí   /   první kolo"),
        (16.6, "phone2", 3.9, 8.9, "Rozhodčí   /   půlbody a nuly"),
        (20, "phone2", 8.9, 12, "Rozhodčí   /   poslední týmy"),
        (23, "phone2", 12, 15.6, "Rozhodčí   /   kontrola zápisu"),
        (28.3, "f2", 0.5, 3.98, "Moderátor   /   odehraná kola"),
        (35.1, "f2", 4, 5.65, "Potvrzení publikace"),
        (36.8, "f3", 0, 3.5, "Projektor   /   pořadí po 1. kole"),
        (38.1, "f4", 0, 4.2, "Návrat do hry"),
        (41.5, "g2", 0, 3.9, "Další →    /    po posledním snímku"),
        (45.5, "g2", 3.9, 7, "Chybí jeden výsledek"),
        (48.4, "g3", 0.1, 5.85, "Poslední kolo   /   doplnění bodů"),
        (52.2, "g4", 0.1, 5.9, "Od posledního místa až k vítězi"),
        (56.9, "g5", 0, 10.5, "Projektor   /   vyhlášení"),
        (58.9, "g6", 0, 2.8, "Celá tabulka"),
        (60.5, "g7", 0, 2.7, "Projektor   /   konečné pořadí"),
        (61.6, "g8", 0.5, 3.1, "Přechod na závěr"),
        (64.2, "g8", 3.1, 5.65, "Ukončit kvíz zavře pouze moderování"),
        (67.4, "g8", 5.65, 8.2, "Dokončení celé akce"),
        (69.7, "g9", 0.1, 4, "Dokončeno   /   zveřejnění je volitelné"),
    ],
    [
        (7.9, "off", 0, 0, "Alternativa k online večeru"),
        (16.3, "h1", 0, 5.55, "Hra z rozbalené zálohy"),
        (19.2, "h2", 10.7, 17.92, "Po každém kole uložte nový JSON"),
        (26.6, "import", 0, 0, "Import uzavře celou akci"),
        (33.1, "h3", 0, 5.15, "Zpět v administraci   /   poslední JSON"),
        (39, "h3", 5.15, 9.2, "Rozhodněte o každém rozdílu"),
        (45.2, "h3", 9.2, 11.75, "Přepočítat náhled"),
        (47.7, "h4", 0, 2.26, "Poslední kontrola pořadí"),
        (51.5, "h4", 2.26, 5.3, "Potvrzení rovnou dokončí akci"),
    ],
]
outros = [46.3, 50.35, 53.35, 54, 56.75, 71.15, 56.75]


def wrap(d, x, y, s, width, size):
    line = ""
    for word in s.split():
        if font(size, True).getlength(line + " " + word) > width:
            tx(d, x, y, line, white, size)
            line = ""
            y += int(size * 1.22)
        line = (line + " " + word).strip()
    tx(d, x, y, line, white, size)


@lru_cache(2)
def cover(i, last):
    item = videos[i]
    target = next(v for v in videos if v["id"] == item["next"]) if last else item
    im = image()
    d = ImageDraw.Draw(im)
    tx(d, 144, 135, "JustKvíz", gold, 54)
    tx(d, 450, 139, "Česko všemi smysly", white, 39, False)
    d.line((144, 234, 1776, 234), fill="#264359", width=3)
    if last:
        tx(d, 144, 348, "Co dál?", mint, 55)
        tx(d, 144, 477, "VIDEO   " + target["id"][:2], gold, 38)
        wrap(d, 144, 580, target["title"], 1100, 76)
        tx(d, 144, 882, "justkviz.cz/admin/navody#" + target["id"], gold, 46)
        qr = (
            Image.open(root / (item["id"] + ".png"))
            .convert("RGB")
            .resize((456, 456), Image.Resampling.NEAREST)
        )
        im.paste(qr, (1318, 360))
    else:
        d.rounded_rectangle((144, 357, 460, 673), 50, fill=gold)
        d.text((302, 502), target["id"][:2], font=font(193, True), anchor="mm", fill=navy)
        wrap(d, 540, 448 if len(item["title"]) > 21 else 510, item["title"], 1260, 99)
        tx(d, 145, 819, "Než začnete", mint, 39)
        tx(d, 145, 898, item["prerequisite"], white, 43, False)
    return array(im)


@lru_cache(4)
def phonebg(n):
    im = image()
    d = ImageDraw.Draw(im)
    tx(d, 176, 262, "Soukromý odkaz", white, 76)
    tx(d, 176, 350, "rozhodčího", white, 76)
    for j, label in enumerate(
        ["Vyberte kolo.", "Zapište i půlbody a nuly.", "Uložte body celého kola.", "Ověřte počet týmů."]
    ):
        tx(d, 176, 525 + j * 101, str(j + 1).zfill(2), gold if n == j else "#82a6bd", 36)
        tx(d, 276, 525 + j * 101, label, mint if n == j else white, 44, n == j)
    d.rounded_rectangle((1200, 93, 1672, 1057), 42, fill="#304963")
    return array(im)[90:1062]


def phone(frame, t):
    frame[90:1062] = phonebg(bisect.bisect_right([2.6, 11.96, 12.98], t))
    data = clip("phone2")
    raw = jpg(data["frame"][idx(data["frame"], t)][1])
    dst = frame[111:1039, 1222:1651]
    cv2.resize(raw, (429, 928), dst=dst)
    for at, x, y in data["click"]:
        if abs(t - at) < 0.36:
            cv2.circle(
                dst,
                (round(x * 1.1), round(y * 1.1)),
                int(20 + 40 * abs(t - at)),
                (50, 191, 255),
                5,
                cv2.LINE_AA,
            )


def render(i, t, length):
    rows = edits[i]
    stop = outros[i]
    if t < rows[0][0] or t >= stop:
        f = cover(i, t >= stop).copy()
        if t < stop:
            x = round(1632 * smooth(t / rows[0][0]))
            cv2.line(f, (144, 234), (144 + x, 234), (54, 188, 255), 4)
        return f
    j = idx(rows, t)
    a, key, u, v, note = rows[j]
    end = rows[j + 1][0] if j + 1 < len(rows) else stop
    frame = head(i, note).copy()
    source = u + (v - u) * (t - a) / (end - a)
    if key in cards:
        card(frame, key, t - a)
    elif key == "phone2":
        phone(frame, source)
    else:
        screen(frame, key, source)
    cv2.rectangle(frame, (80, 1073), (80 + int(t / length * 1760), 1078), (54, 188, 255), -1)
    return frame


if __name__ == "__main__":
    if set(sys.argv[1:]) - {item["id"] for item in videos}:
        raise SystemExit("Neznámé ID videa")
    for i, item in enumerate(videos):
        name = item["id"]
        if sys.argv[1:] and name not in sys.argv[1:]:
            continue
        with wave.open(str(root / (name + ".wav"))) as audio:
            length = audio.getnframes() / audio.getframerate()
        if not outros[i] + 3 < length < outros[i] + 10:
            raise ValueError("Upravte časování střihu pro novou nahrávku " + name)
        print(name, length, flush=True)
        thumb = render(i, [33, 31, 24, 17, 42, 17, 48][i], length)
        cv2.imwrite(str(root / (name + ".jpg")), cv2.resize(thumb, (960, 540), interpolation=cv2.INTER_AREA))
        v = av.open(str(root / (name + "-silent.mp4")), "w", options={"movflags": "+faststart"})
        s = v.add_stream("libx264", rate=fps)
        s.width = 1920
        s.height = 1080
        s.pix_fmt = "yuv420p"
        s.options = {"preset": "veryfast", "crf": "17", "threads": "6", "g": "50"}
        for j in range(round(fps * length)):
            f = render(i, j / fps, length)
            for p in s.encode(av.VideoFrame.from_ndarray(f, format="bgr24")):
                v.mux(p)
        for p in s.encode():
            v.mux(p)
        v.close()
