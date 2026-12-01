#!/usr/bin/env python3
"""Synthesised sound design for The Wall: python3 build-sfx.py <voice.wav> <out.wav>
Everything is generated here (no samples): a quiet pad, sub thuds on the hits, whooshes into scenes, soft ticks for the ledger.
The voice is levelled to about -15 LUFS and the sound sits under it."""
import json, subprocess, sys, numpy as np
voice, outp = sys.argv[1], sys.argv[2]
SR = 48000; here = __import__('os').path.dirname(__import__('os').path.abspath(__file__))
TL = json.load(open(here + '/timeline.json')); D = TL['duration']
def N(old):
    for c in TL['clips']:
        if c['old_start'] - .001 <= old <= c['old_end'] + .001: return c['new_start'] + old - c['old_start']
    raise ValueError(old)
n = int(D * SR); rng = np.random.default_rng(7); t = np.arange(n) / SR; y = np.zeros(n)
def add(at, s, g=1.0):
    i = int(at * SR)
    if i < 0: s = s[-i:]; i = 0
    j = min(n, i + len(s))
    if j > i: y[i:j] += s[:j - i] * g
def lp(x, fc):  # one-pole lowpass
    a = np.exp(-2 * np.pi * fc / SR); o = np.empty_like(x); s = 0.0
    for k in range(len(x)): s = (1 - a) * x[k] + a * s; o[k] = s
    return o
# pad: two detuned low tones, slow swell
pad = (np.sin(2 * np.pi * 55 * t) + .6 * np.sin(2 * np.pi * 82.5 * t + 1) + .35 * np.sin(2 * np.pi * 110.3 * t)) * (.6 + .4 * np.sin(2 * np.pi * .07 * t))
pad *= np.minimum(1, t / 3) * np.minimum(1, (D - t) / 3); y += pad * .035
def thud(at, amp):
    d = np.arange(int(.9 * SR)) / SR; f = 38 + 70 * np.exp(-d * 18); ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) * np.exp(-d * 5.5); nz = lp(rng.standard_normal(len(d)), 900) * np.exp(-d * 28)
    add(at, (s * 1.0 + nz * .5) * (amp / 8) * .55)
def whoosh(end, length=.7, g=.07):
    k = int(length * SR); d = np.arange(k) / k; nz = rng.standard_normal(k)
    lo = lp(nz, 400); hi = lp(nz, 5000) - lp(nz, 900); s = (lo * .6 + hi * 1.2) * (d ** 2.2) * (1 - d) ** .6 * 3
    add(end - length, s, g)
def tick(at, g=.05):
    k = int(.03 * SR); d = np.arange(k) / SR; add(at, np.sin(2 * np.pi * 1800 * d) * np.exp(-d * 180), g)
imp = [('moves', 21.52, 7), ('answers', 44.96 + .15, 9), ('inj', 52.14, 8), ('over', 52.92, 8), ('wrong', 55.2, 8), ('exp', 57.36, 8), ('rep', 59.52, 9), ('code', 72.3 + .08, 6), ('built', 5.3 + .15, 6)]
for _, o, a in imp: thud(N(o), a)
for o in [6.38, 9.0, 17.04, 29.08, 42.28, 46.8, 69.18, 74.58, 85.84]: whoosh(N(o) + .05)
for k in range(32): tick(N(74.58) + 1.0 + k * .07, .035 + .01 * (k % 2))
thud(N(93.98), 7)  # final line, "the contract decides"
y = np.tanh(y * 1.4) * .9
raw = (y * 32767).astype('<i2').tobytes()
tmp = outp + '.sfx.wav'
import wave
with wave.open(tmp, 'wb') as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(raw)
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', voice, '-i', tmp, '-filter_complex',
  '[0:a]aresample=48000,loudnorm=I=-15:TP=-1.5:LRA=7,aformat=channel_layouts=mono[v];[1:a]volume=1.0[s];[v][s]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.92,apad=whole_dur=' + str(D) + ',atrim=0:' + str(D) + ',aformat=channel_layouts=stereo[o]',
  '-map', '[o]', '-ar', '48000', outp], check=True)
print('wrote', outp)
