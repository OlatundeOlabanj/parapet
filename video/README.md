# Explainer video

`explainer.html` is a 56 second motion piece (7 scenes) drawn in the app's own design. `render.mjs` films it with Playwright and ffmpeg: one encoded file per scene, joined with `-c copy`.

```bash
cd web/tests && node ../../video/render.mjs /tmp/parapet-video   # writes parapet-explainer.mp4 (1920x1080, 30 fps)
```

Silent, with on-screen captions. All claims on screen match the repo: the 13 of 13 and 60 transactions are the recorded run on the FIRST vault; the hash lock is described with its honest limit. Test network, test tokens.

## The Wall (launch film, built around the owner's voice)
Source: `video/wall/` (canvas film as a function of time, `wall.js`). Voice: `python3 video/wall/build-audio.py <cleaned_take.m4a> <workdir>` cuts the owner's take into sentence clips and writes `voice.wav` and `timeline.json` (copy it next to `wall.js`). Render: `node video/wall/render.mjs <workdir>/voice.wav <out.mp4>` (1920x1080, 30 fps, one encode). Key frames: `node video/wall/preview.mjs <dir> <seconds...>`. Timings come from Groq Whisper word times via `web/transcribe.html`. The mp4 is not committed.
