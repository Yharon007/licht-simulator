"""Rendert die Übungsfigur: 8 Fotos mit Lampe und 1 ohne nach public/uebung/.

Die Figur besteht aus einfachen Formen (Abstandsfunktionen). Damit die Fotos
sich wie echte verhalten, gibt es Schlagschatten, Umgebungslicht, Rauschen,
leichtes Wackeln und eine nicht ganz gleich helle Lampe.

Aufruf:  python3 scripts/uebungsfigur.py [Datei für echte Normalen (.npz)]
Braucht: numpy, pillow
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

W, H = 750, 1000
SCALE = 2.75 / H  # Bildhöhe in Figur-Einheiten
BALL = np.array([-0.74, -0.98, 0.1])
BALL_R = 0.12
BACK_Z = -1.0

BLUE, GOLD, RED, BONE, STEEL, EARTH, DARK = range(7)
COLORS = np.array([
    [0.045, 0.11, 0.36], [0.50, 0.33, 0.09], [0.36, 0.035, 0.03], [0.62, 0.54, 0.40],
    [0.36, 0.38, 0.41], [0.17, 0.11, 0.065], [0.035, 0.035, 0.04],
])


def ellipsoid(p, c, r):
    q = p - c
    k0 = np.linalg.norm(q / r, axis=1)
    k1 = np.linalg.norm(q / np.square(r), axis=1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def capsule(p, a, b, r):
    a, b = np.array(a), np.array(b)
    t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * (b - a), axis=1) - r


def box(p, c, h, r):
    q = np.abs(p - c) - np.array(h) + r
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(axis=1), 0) - r


def cylinder(p, c, radius, half, r):
    q = p - c
    d = np.stack([np.hypot(q[:, 0], q[:, 2]) - radius + r, np.abs(q[:, 1]) - half + r], 1)
    return np.linalg.norm(np.maximum(d, 0), axis=1) + np.minimum(d.max(axis=1), 0) - r


def cape(p):
    x, y, z = p.T
    width = 0.30 + 0.22 * np.clip((0.3 - y) / 1.2, 0, 1)
    fold = 0.05 * np.sin(x * 19 + 1.5 * np.sin(y * 3)) * np.clip((0.35 - y) / 0.8, 0, 1)
    q = np.stack([np.abs(x) - width, np.abs(y + 0.3) - 0.62, np.abs(z + 0.24 - fold) - 0.03], 1) + 0.02
    return (np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(axis=1), 0) - 0.02) * 0.65


def parts(p):
    yield cylinder(p, [0, -1.10, 0], 0.50, 0.06, 0.02), DARK
    yield ellipsoid(p, [0.05, -1.05, 0], [0.42, 0.06, 0.40]), EARTH
    for s in (-1, 1):
        yield capsule(p, [s * 0.15, -0.90, 0.02], [s * 0.13, -0.50, 0], 0.105), BLUE
        yield ellipsoid(p, [s * 0.16, -0.95, 0.08], [0.115, 0.09, 0.18]), BLUE
        yield ellipsoid(p, [s * 0.145, -0.68, 0.10], [0.075, 0.09, 0.05]), GOLD
        yield ellipsoid(p, [s * 0.37, 0.20, 0], [0.20, 0.19, 0.20]), BLUE
        yield ellipsoid(p, [s * 0.375, 0.17, 0], [0.215, 0.05, 0.215]), GOLD
        yield capsule(p, [s * 0.40, 0.08, 0], [s * 0.45, -0.18, 0.08], 0.085), BLUE
    yield box(p, [0, -0.02, 0], [0.25, 0.29, 0.17], 0.12), BLUE
    yield box(p, [0, -0.34, 0], [0.22, 0.05, 0.17], 0.04), GOLD
    yield box(p, [0, -0.55, 0.13], [0.085, 0.20, 0.03], 0.02), BONE
    yield ellipsoid(p, [0, 0.07, 0.165], [0.055, 0.07, 0.035]), GOLD
    for s in (-1, 1):
        yield ellipsoid(p, [s * 0.105, 0.09, 0.155], [0.085, 0.035, 0.03]), GOLD
    yield ellipsoid(p, [0, 0.44, 0.02], [0.135, 0.16, 0.15]), BONE
    yield box(p, [0, 0.36, 0.13], [0.06, 0.05, 0.05], 0.025), DARK
    yield box(p, [0, 0.56, -0.01], [0.022, 0.09, 0.14], 0.02), RED
    yield capsule(p, [-0.45, -0.18, 0.08], [-0.42, -0.36, 0.20], 0.08), BLUE
    yield capsule(p, [0.45, -0.18, 0.08], [0.54, -0.10, 0.26], 0.08), BLUE
    yield box(p, [0.56, 0.38, 0.28], [0.045, 0.44, 0.018], 0.012), STEEL
    yield box(p, [0.56, -0.05, 0.28], [0.12, 0.025, 0.035], 0.02), GOLD
    yield capsule(p, [0.56, -0.24, 0.28], [0.56, -0.05, 0.28], 0.028), DARK
    yield cape(p), RED


def distance(p, material=False):
    best = np.full(len(p), 1e9)
    mat = np.zeros(len(p), int)
    for d, m in parts(p):
        closer = d < best
        best = np.where(closer, d, best)
        if material:
            mat[closer] = m
    return (best, mat) if material else best


def march(origin, direction, limit, start=0.0):
    """Strahl verfolgen; liefert Strecke bis zum Treffer oder unendlich"""
    t = np.full(len(origin), start)
    hit = np.full(len(origin), np.inf)
    active = np.arange(len(origin))
    for _ in range(90):
        d = distance(origin[active] + t[active, None] * direction)
        done = d < 0.0015
        hit[active[done]] = t[active[done]]
        t[active] += np.maximum(d, 0.002)
        active = active[~done & (t[active] < limit)]
        if not len(active):
            break
    return hit


def ball_hit(origin, direction):
    q = origin - BALL
    b = q @ direction
    disc = b * b - (np.einsum('ij,ij->i', q, q) - BALL_R ** 2)
    t = -b - np.sqrt(np.maximum(disc, 0))
    return np.where((disc > 0) & (t > 0.01), t, np.inf)


def light_from_clock(hour, elevation):
    a, e = hour / 12 * 2 * np.pi, np.radians(elevation)
    return np.array([np.sin(a) * np.cos(e), np.cos(a) * np.cos(e), np.sin(e)])


LIGHTS = [light_from_clock(h, e) for h, e in
          [(0, 40), (1.4, 58), (3.1, 38), (4.4, 55), (6, 42), (7.6, 60), (9, 36), (10.5, 56)]]
GAINS = [1, 0.93, 1.05, 0.97, 1.08, 0.9, 1.02, 0.96]
SHIFTS = [(0, 0), (1, 0), (2, -1), (0, 1), (-1, 2), (0, -2), (1, 1), (-2, 0)]


def srgb(v):
    v = np.clip(v, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055)


def geometry():
    col, row = np.meshgrid(np.arange(W), np.arange(H))
    x = (col.ravel() + 0.5 - W / 2) * SCALE
    y = (H / 2 - row.ravel() - 0.5) * SCALE - 0.12
    eye = np.stack([x, y, np.full_like(x, 1.0)], 1)
    view = np.array([0, 0, -1.0])
    t = march(eye, view, 1.0 - BACK_Z)
    t_ball = ball_hit(eye, view)
    kind = np.where(t_ball < t, 2, np.where(np.isfinite(t), 1, 0))
    t = np.where(kind == 0, 1.0 - BACK_Z, np.minimum(t, t_ball))
    pos = eye + t[:, None] * view
    normal = np.tile([0, 0, 1.0], (len(pos), 1))
    fig = kind == 1
    e = 0.002
    grad = np.stack([distance(pos[fig] + d) - distance(pos[fig] - d) for d in np.eye(3) * e], 1)
    normal[fig] = grad / np.linalg.norm(grad, axis=1, keepdims=True)
    normal[kind == 2] = (pos[kind == 2] - BALL) / BALL_R
    grain = 0.01 * np.sin(x * 60 + 3 * np.sin(y * 17)) * np.sin(y * 53)
    albedo = np.repeat((0.17 + grain)[:, None], 3, 1) * [0.95, 1, 1.06]
    albedo[fig] = COLORS[distance(pos[fig], True)[1]]
    # Feine Pinselspuren, damit es für das Ausrichten Struktur gibt
    albedo[fig] *= (1 + 0.10 * np.sin(x * 140) * np.sin(y * 120))[fig, None]
    albedo[kind == 2] = 0.006
    return pos, normal, albedo, kind


def photo(index):
    pos, normal, albedo, kind = geometry()
    ambient = 0.035 * (0.75 + 0.25 * normal[:, 1:2])
    light = albedo * ambient
    if index < len(LIGHTS):
        lamp = LIGHTS[index]
        shade = np.maximum(normal @ lamp, 0)
        lit = np.flatnonzero(shade > 0)
        start = pos[lit] + normal[lit] * 0.01
        blocked = np.isfinite(march(start, lamp, 2.5)) | np.isfinite(ball_hit(start, lamp))
        shade[lit[blocked]] = 0
        light = light + albedo * shade[:, None]
        mirror = 2 * (normal @ lamp) * normal[:, 2] - lamp[2]
        light[kind == 2] += 1.5 * (np.maximum(mirror, 0) ** 700)[kind == 2, None]
        light = light * GAINS[index]
    image = srgb(light * 1.35).reshape(H, W, 3) * 255
    image += np.random.default_rng(index).normal(0, 1.5, image.shape)
    if index < len(SHIFTS):
        image = np.roll(image, SHIFTS[index], (1, 0))
    out = Path(__file__).parent.parent / 'public' / 'uebung' / f'foto-{index + 1}.jpg'
    Image.fromarray(np.clip(image, 0, 255).astype(np.uint8)).save(out, quality=88)


if __name__ == '__main__':
    with ProcessPoolExecutor() as pool:
        list(pool.map(photo, range(len(LIGHTS) + 1)))
    if len(sys.argv) > 1:
        _, normals, _, kinds = geometry()
        np.savez(sys.argv[1], normals=normals.astype(np.float32), mask=(kinds == 1), lights=np.array(LIGHTS))
