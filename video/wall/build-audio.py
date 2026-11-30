#!/usr/bin/env python3
"""Cut the owner's cleaned final take into sentence clips and join them with designed gaps.
Usage: python3 build-audio.py <cleaned_take.m4a> <out_dir>
Writes voice.wav and timeline.json (old->new time mapping used by the film)."""
import json, subprocess, sys, os
src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
# (old_start, old_end, gap_after_seconds) in seconds of the cleaned take; word times from Groq Whisper (29 Nov run)
CLIPS = [(0.15,2.75,.45),(3.65,6.70,.80),(7.70,15.50,.50),(16.95,21.80,.45),(22.85,26.20,.55),
         (28.25,33.65,.45),(36.05,39.20,.45),(39.95,46.15,.65),(46.70,51.10,.55),(52.00,67.35,.80),
         (69.05,72.95,.55),(74.45,82.85,.80),(85.55,94.95,1.80)]
LEAD = 0.5
rate = 44100
def run(*a): subprocess.run(a, check=True)
parts, t, tl = [], LEAD, []
run('ffmpeg','-y','-loglevel','error','-f','lavfi','-i',f'anullsrc=r={rate}:cl=mono','-t',str(LEAD),f'{out}/lead.wav')
parts.append(f'{out}/lead.wav')
for i,(a,b,g) in enumerate(CLIPS):
    f = f'{out}/c{i}.wav'
    d = b-a
    run('ffmpeg','-y','-loglevel','error','-i',src,'-ss',str(a),'-t',str(d),'-ac','1','-ar',str(rate),
        '-af',f'afade=t=in:d=0.04,afade=t=out:st={d-0.06:.3f}:d=0.06',f)
    parts.append(f)
    tl.append({'old_start':a,'old_end':b,'new_start':round(t,3)})
    t += d
    gf = f'{out}/g{i}.wav'
    run('ffmpeg','-y','-loglevel','error','-f','lavfi','-i',f'anullsrc=r={rate}:cl=mono','-t',str(g),gf)
    parts.append(gf); t += g
open(f'{out}/list.txt','w').write(''.join(f"file '{os.path.abspath(p)}'\n" for p in parts))
run('ffmpeg','-y','-loglevel','error','-f','concat','-safe','0','-i',f'{out}/list.txt','-c:a','pcm_s16le',f'{out}/voice.wav')
json.dump({'duration':round(t,3),'clips':tl}, open(f'{out}/timeline.json','w'), indent=1)
print('duration', round(t,2))
