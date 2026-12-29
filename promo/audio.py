"""BGMと効果音を合成する（外部素材なし・権利処理不要）。120BPM、60秒。  python audio.py out.wav"""
import sys, wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

SR, DUR = 48000, 60.0
N = int(SR * DUR)
rng = np.random.default_rng(7)
mtof = lambda m: 440 * 2 ** ((m - 69) / 12)
T = lambda d: np.arange(int(SR * d)) / SR
def filt(x, f, kind='low', order=2): return sosfilt(butter(order, np.array(f) / (SR / 2), kind, output='sos'), x)
def noise(d): return rng.standard_normal(int(SR * d))

class Bus:
    def __init__(s): s.b = np.zeros((2, N + SR * 6))
    def add(s, t, x, g=1.0, pan=0.0):
        i = int(t * SR); x = np.atleast_2d(x)
        if x.shape[0] == 1: x = np.vstack([x * np.cos((pan + 1) * np.pi / 4), x * np.sin((pan + 1) * np.pi / 4)]) * 1.2
        n = min(x.shape[1], s.b.shape[1] - i); s.b[:, i:i + n] += g * x[:, :n]

drums, bass, music, fx, wet = Bus(), Bus(), Bus(), Bus(), Bus()

# ---- 音色 ----
def kick():
    t = T(.34); f = 47 + 115 * np.exp(-t * 34)
    return np.tanh(1.7 * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9.5)) + filt(noise(.34), 3500, 'high') * np.exp(-t * 320) * .22
def clap():
    t = T(.26); e = sum(np.where(t >= d, np.exp(-(t - d) * 75), 0) for d in (0, .011, .022)) * .5 + np.where(t > .022, np.exp(-(t - .022) * 21), 0)
    return filt(noise(.26), [900, 7500], 'band') * e
def hat(d=.05): t = T(d * 3); return filt(noise(d * 3), 8200, 'high') * np.exp(-t / d * 2.4)
def saw(f, d, voices=5, det=.0065):
    t = T(d); o = np.zeros((2, len(t)))
    for k in range(voices):
        r = 1 + det * (k - (voices - 1) / 2) / max(1, (voices - 1) / 2)
        p = (f * r * t + rng.random()) % 1; dt = f * r / SR
        w = 2 * p - 1
        m = p < dt; x = p[m] / dt; w[m] -= x + x - x * x - 1
        m = p > 1 - dt; x = (p[m] - 1) / dt; w[m] -= x * x + x + x + 1
        pn = (k / max(1, voices - 1)) if voices > 1 else .5
        o[0] += w * np.sqrt(1 - pn); o[1] += w * np.sqrt(pn)
    return o / voices
def pluck(m, d=.42, bright=1.0):
    t = T(d); f = mtof(m)
    x = sum(np.sin(2 * np.pi * f * h * t) * np.exp(-t * (7 + 5.5 * h / bright)) / h ** 1.15 for h in range(1, 9))
    return x * np.minimum(1, t * 900) * .55
def pad(ms, d, cut=1500, att=.35):
    x = sum(saw(mtof(m), d, 5, .009) for m in ms) / len(ms) * 1.5
    t = T(d); e = np.minimum(1, t / att) * np.minimum(1, (d - t) / .3)
    return filt(x, cut) * e
def bassn(m, d):
    t = T(d); f = mtof(m)
    x = filt(saw(f, d, 1)[0], 520, order=4) * .75 + np.sin(2 * np.pi * f * t) * .85
    return np.tanh(1.3 * x) * np.minimum(1, t * 300) * np.minimum(1, (d - t) / .03) * np.exp(-t * 2.2)
def boom(g=1.0, d=2.2):
    t = T(d); f = 33 + 60 * np.exp(-t * 7)
    return (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 2.4) + filt(noise(d), 900) * np.exp(-t * 11) * .6) * g
def metal(base=310, d=.8, bright=1.0):
    t = T(d); r = [1, 1.48, 2.09, 2.76, 3.61, 4.43, 5.9]
    return sum(np.sin(2 * np.pi * base * q * t + q) * np.exp(-t * (6 + 4.5 * i / bright)) / (i + 1.4) for i, q in enumerate(r))
def thock(m):
    t = T(.22); f = mtof(m)
    return np.sin(2 * np.pi * f * t + 1.8 * np.exp(-t * 60)) * np.exp(-t * 24) + filt(noise(.22), [600, 4200], 'band') * np.exp(-t * 130) * .8
def click(): t = T(.045); return filt(noise(.045), [1800, 8000], 'band') * np.exp(-t * 190) + np.sin(2 * np.pi * 2100 * t) * np.exp(-t * 170) * .35
def whoosh(d, lo=300, hi=5000, peak=.6):
    n = noise(d); t = np.linspace(0, 1, len(n)); out = np.zeros_like(n); K = 14
    for k in range(K):
        c = lo * (hi / lo) ** (k / (K - 1)); pos = k / (K - 1) * peak
        out += filt(n, [c * .75, min(c * 1.35, 20000)], 'band') * np.exp(-((t - pos) / .16) ** 2)
    return out * np.sin(np.pi * np.clip(t, 0, 1)) ** .7 * 1.3
def riser(d):
    t = T(d); k = t / d
    x = filt(noise(d), 1600, 'high') * k ** 2.4 * .5
    f = 220 * 2 ** (k * 2); x += np.sin(2 * np.pi * np.cumsum(f) / SR) * k ** 2 * .14
    return x
def servo(d, f0=170, f1=420):
    t = T(d); k = np.sin(np.pi * t / d); f = f0 + (f1 - f0) * k
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) + .5 * np.sin(3 * ph) + .25 * np.sin(7 * ph)) * k * .4 + filt(noise(d), [1500, 5000], 'band') * k * .12
def air(d=.3): t = T(d); return filt(noise(d), 3200, 'high') * np.minimum(1, t * 120) * np.exp(-t * 15)

# ---- 曲（4.5秒から2秒＝1小節） ----
CH = {'Am': (45, [57, 60, 64, 67]), 'F': (41, [57, 60, 65, 67]), 'C': (48, [55, 60, 64, 67]), 'G': (43, [55, 59, 62, 69])}
SEQ = ['Am', 'F', 'C', 'G',                  # 登場・組立（4.5〜12.5）
       'Am', 'F', 'C', 'G', 'Am',            # 動作を付ける（12.5〜22.5）
       'F', 'C', 'G',                        # サイクルタイム（22.5〜28.5）
       'Am', 'F', 'C', 'G',                  # 指摘・指示のコピー（28.5〜36.5）
       'F', 'G', 'Am', 'G',                  # AIの画面・回答の確認（36.5〜44.5）
       'F', 'G', 'Am', 'C',                  # 柵が付く・CADへ（44.5〜52.5）
       'G', 'C']                             # 完成機（52.5〜）
PROG = [(4.5 + 2 * i, c) for i, c in enumerate(SEQ)]
END = PROG[-1][0]  # 最後の和音（54.5秒）
kicks = []
HIT = 4.85  # サイクルタイムが目標を下回る時刻（motion の先頭から。撮影結果に合わせる）
LEVELS = [(6.5, 2), (9.5, 1), (12.5, 2), (19.5, 1), (28.5, 2), (36.5, 1), (40.5, 0), (43.5, 2), (44.5, 1), (52.5, 3), (END, 2)]
def sect(t):  # 盛り上がりの段階
    return next((lv for end, lv in LEVELS if t < end), 0)
# 盛り上がる区間だけに出る旋律：(拍, 音, 長さ)
TUNE = {'F': [(0, 81, .5), (1.5, 79, .3), (2, 77, .5), (3, 76, .4)], 'G': [(0, 74, .5), (1.5, 76, .3), (2, 79, .7)], 'Am': [(0, 76, .5), (1.5, 74, .3), (2, 72, .5), (3, 74, .4)], 'C': [(0, 79, .5), (1.5, 76, .3), (2, 72, .7)]}
for t0, c in PROG:
    root, notes = CH[c]
    last = t0 >= END
    L = 5.4 if last else 2.0
    lv = sect(t0)
    music.add(t0, pad(notes, L + (.0 if last else .25), {0: 1300, 1: 1700, 2: 2300, 3: 3400}[lv] if not last else 2300, .05 if last or t0 in (4.5, 44.5) else .2), .20 if not last else .34)
    wet.add(t0, pad([n + 12 for n in notes], L, 2600, .3), .06 if not last else .16)
    if last:
        bass.add(t0, bassn(36, 2.6), .55); break
    arp = [notes[i] + 12 for i in (0, 2, 1, 3, 2, 1, 3, 2)]
    for i in range(16):
        t = t0 + i * .125; lv = sect(t)
        m = arp[i % 8] + (12 if i % 8 in (3, 6) else 0)
        g = {0: .10, 1: .12, 2: .15, 3: .18}[lv] * (1 if i % 2 == 0 else .62)
        p = pluck(m, .4, .8 + lv * .35); music.add(t, p, g, .45 * (-1) ** i); wet.add(t, p, g * .55)
        if lv >= 1 and i % 2 == 1: drums.add(t, hat(.03), .10 + .03 * lv, .25)
        if lv >= 2 and i % 2 == 0 and i % 4 == 2: drums.add(t, hat(.09), .17, -.2)
        if lv >= 1 and i % 4 in ((0, 3) if lv == 1 else (0, 2, 3)): bass.add(t, bassn(root - (0 if root < 44 else 12), .2 if i % 4 else .23), .5 if lv > 1 else .36)
    if sect(t0) == 3:
        for b, m, d in TUNE[c]: p = pluck(m, d + .5, 1.8); music.add(t0 + b * .5, p, .2, .1); wet.add(t0 + b * .5, p, .16)
    for b in range(4):
        t = t0 + b * .5; lv = sect(t)
        if lv >= 2 or (lv == 1 and b % 2 == 0): drums.add(t, kick(), .85 if lv > 1 else .62); kicks.append(t)
        if lv >= 2 and b % 2 == 1: drums.add(t, clap(), .34); wet.add(t, clap(), .1)
# 冒頭：低い持続音と機械の打音
music.add(0, pad([33, 45, 52], 4.7, 520, .02), .34)
for i in range(24): drums.add(i * .125, hat(.02), .035 + .055 * i / 24, .3 * (-1) ** i)
for i in range(6): fx.add(i * .5, thock(33), .30)
fx.add(4.0 - 1.0, riser(1.5), .26); fx.add(42.5, riser(2.0), .24)
for t, g in [(0, .75), (1.5, .7), (3.0, .8), (4.5, 1.0), (44.5, 1.0), (52.5, .7), (END, 1.0)]: fx.add(t, boom(g), .62); wet.add(t, metal(150, 1.1, .7), .10 * g)

# ---- 効果音（画面の動きに合わせる） ----
fx.add(0.0, servo(.52), .13, .2)
fx.add(.60, whoosh(.65, 200, 1500, .8), .10)
fx.add(1.26, metal(210, .9), .22); fx.add(1.26, thock(38), .5); wet.add(1.26, metal(210, .9), .12)
fx.add(1.5, servo(.55, 230, 610), .10, -.3); fx.add(2.3, air(), .16, .3); fx.add(2.62, servo(.4, 230, 520), .07, -.2)
fx.add(3.0, servo(.6, 150, 330), .12)
fx.add(4.05, whoosh(.6, 400, 7000), .15)
for i, t in enumerate((4.15, 4.27, 4.35)): fx.add(t + .25, click(), .22, (-.3, 0, .3)[i])
ding = lambda ms: sum(np.pad(pluck(m, 1.1, 2.2), (int(SR * .07 * i), int(SR * .07 * (len(ms) - 1 - i)))) for i, m in enumerate(ms))
def tap(t, g=.5): fx.add(t, click(), g)
def swish(t): fx.add(t, whoosh(.3, 500, 4500), .08)
def chime(t, ms, g=.24): fx.add(t, ding(ms), g); wet.add(t, ding(ms), g * .8)
def typing(t, n, step):
    for i in range(n): fx.add(t + i * step, click(), .14 + .05 * rng.random(), .3)
def drop(t, m, g=.6, pan=0): fx.add(t, thock(m), g, pan); wet.add(t, thock(m + 12), .12)
# 架台の寸法を決めて組む（6.5〜）
B = 6.5
tap(B + .7, .5); drop(B + .76, 48); tap(B + 1.62, .4); typing(B + 1.8, 4, .07); drop(B + 2.2, 50, .5)
drop(B + 3.1, 52, .55)
for i in range(6): fx.add(B + 3.3 + i * .0667, thock(60 + [0, 2, 4, 7, 9, 12][i]), .3, -.5 + i * .2)
for i in range(5): drop(B + 3.75 + i * .25, [48, 52, 55, 57, 60][i], .55, [-.1, .3, .1, -.1, -.35][i])
# 動作を付ける（12.5〜）
B = 12.5
tap(B + 1.0, .5); chime(B + 1.05, [76], .14); tap(B + 2.4); swish(B + 2.46); drop(B + 2.5, 55, .45)
tap(B + 3.5, .4); typing(B + 3.7, 2, .14); drop(B + 4.1, 52, .45); tap(B + 4.8, .4); typing(B + 5.0, 2, .14); drop(B + 5.4, 55, .45)
tap(B + 6.85, .5); fx.add(B + 6.95, servo(.7, 150, 330), .09); fx.add(B + 7.65, servo(1.3, 110, 170), .08, .2)
# サイクルタイム（21.5〜）
B = 21.5
for i in range(16): fx.add(B + .1 + i * .0417, pluck([69, 72, 76, 79][i % 4] + 12 * (i // 8), .16, 1.4), .09, -.4 + i * .05)
fx.add(B + .8, servo(.7, 150, 330), .08); tap(B + 3.1); tap(B + 4.4, .4)
for i in range(9): fx.add(B + 4.7 + i * .04, click(), .16 + .01 * i)
chime(B + HIT, [84, 88, 91])
# 指摘 → 指示をコピー（28.5〜）
B = 28.5
tap(B + .75); fx.add(B + .81, whoosh(.25, 600, 4000), .07); typing(B + 1.05, 12, .07)
tap(B + 2.55); chime(B + 2.61, [76, 83]); drop(B + 2.61, 64, .4); tap(B + 4.2); swish(B + 4.26); tap(B + 5.25); swish(B + 5.31); tap(B + 6.7); chime(B + 6.77, [79, 86], .18)
# AIの画面（36.5〜）
B = 36.5
fx.add(B, whoosh(.4, 400, 6000), .10); drop(B + .1, 55, .5); drop(B + .7, 60, .3)
for i in range(22): p = pluck([72, 76, 79, 84, 79, 76][i % 6] + 12, .12, 1.2); fx.add(B + 1.2 + i * .05, p, .06, .5 * (-1) ** i); wet.add(B + 1.2 + i * .05, p, .04)
tap(B + 3.1, .45); chime(B + 3.15, [79, 86], .14)
# 回答を貼る → 反映（40.5〜）
B = 40.5
tap(B + .55, .4); drop(B + .85, 52, .55); tap(B + 1.75); swish(B + 1.83); tap(B + 3.9, .5)
fx.add(B + 4.0, whoosh(.7, 250, 5000, .5), .14)
for i in range(4): fx.add(B + 4.1 + i * .125, thock([48, 52, 55, 60][i]), .5, [-.4, .4, -.2, .2][i]); wet.add(B + 4.1 + i * .125, metal(260, .5), .06)
chime(B + 4.7, [81, 84, 88], .22)
# CADへ（47.5〜）
fx.add(48.4, whoosh(1.3, 250, 9000, .85), .2); fx.add(49.6, servo(.5, 170, 420), .06)
# 完成機（52.5〜）
for i, t in enumerate((53.25, 53.5, 53.75, 54.0, 54.25, 54.5)): fx.add(t, thock([43, 45, 47, 48, 50, 52][i]), .5, [-.3, .3, -.2, .2, 0, 0][i]); wet.add(t, metal(260, .5), .05)
fx.add(53.85, whoosh(.7, 300, 6000, .9), .2)
chime(55.4, [72, 79, 84, 88], .22)

# ---- ミックス ----
def verb(x, d=2.3):
    t = T(d); ir = np.vstack([filt(noise(d), [220, 6500], 'band') * np.exp(-t * 3.1) * np.minimum(1, t * 90) for _ in range(2)]); ir /= np.sqrt((ir ** 2).sum(1, keepdims=True))
    return np.vstack([fftconvolve(x[i], ir[i])[:x.shape[1]] for i in range(2)])
duck = np.ones(N + SR * 6)
for k in kicks:
    i = int(k * SR); t = T(.34); duck[i:i + len(t)] = np.minimum(duck[i:i + len(t)], 1 - .62 * np.exp(-t * 11))
drums.b[:, int(28.5 * SR):int(29.5 * SR)] *= .35  # 指摘の場面の入りは静かに
mixd = drums.b * .72 + bass.b * duck * .5 + music.b * duck * 1.9 + fx.b * 1.25 + verb(wet.b * 1.5 + music.b * .2 + fx.b * .12) * (.4 + .6 * duck)
mixd = mixd[:, :N]
mixd = np.vstack([filt(c, 28, 'high') + .65 * filt(c, 2600, 'high') + .22 * filt(c, [220, 2600], 'band') for c in mixd])
t = np.arange(N) / SR
mixd *= np.minimum(1, t / .004) * np.clip((DUR - t) / 1.6, 0, 1) ** 1.3
mixd /= np.abs(mixd).max(); mixd = np.tanh(mixd * 1.75) / np.tanh(1.75) * .9
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mixd.T * 32767).astype('<i2').tobytes())
