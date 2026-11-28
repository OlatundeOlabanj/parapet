# Explainer video

`explainer.html` is a 56 second motion piece (7 scenes) drawn in the app's own design. `render.mjs` films it with Playwright and ffmpeg: one encoded file per scene, joined with `-c copy`.

```bash
cd web/tests && node ../../video/render.mjs /tmp/parapet-video   # writes parapet-explainer.mp4 (1920x1080, 30 fps)
```

Silent, with on-screen captions. All claims on screen match the repo: the 13 of 13 and 60 transactions are the recorded run on the FIRST vault; the hash lock is described with its honest limit. Test network, test tokens.
