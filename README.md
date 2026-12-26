# FRL Emote Maker

Turn a video of one person into an emote file for FR Legends.

You pick a clip, the app tracks the body pose frame by frame in the browser, shows a
3D preview, and downloads a `.frlemote.json` file. Nothing is uploaded — the video is
processed entirely on your device.

## Run it

```bash
npm install
npm run dev      # local dev server
npm run build    # production build into dist/
npm test         # sanity-check the tracking maths
```

## Deploy to Vercel

The repo already has a `vercel.json` (Vite framework, `dist` output). Either:

- import the repo in the Vercel dashboard, or
- `npx vercel --prod` after `vercel login`.

MediaPipe is loaded from the jsDelivr CDN at runtime, so no model files are bundled.

### Current deployment

A Vercel project **`frl-custom-emote-maker`** exists in the `FRL` team
(`prj_bCVA9N7qzCzJAANZ63FdAY0mfLVz`), with a preview deployment at:

```
https://frl-custom-emote-maker-brm74wfnc-frl8.vercel.app/
```

Preview deployments in this team are behind Vercel SSO, so you need to be logged
into Vercel to open it. To share it publicly, either turn off SSO protection for
previews in the team's Vercel settings or deploy to production.

The project is **not** linked to GitHub. Linking it needs a GitHub login connection
on the Vercel account (Project Settings → Git → Connect Repository), after which
every push to this branch can build automatically. Until then, redeploy the built
`dist/` folder, or run `npx vercel --prod` locally.

## How it works

1. `src/track.js` loads MediaPipe Pose Landmarker (`tasks-vision@0.10.14`) and walks the
   chosen time range at 30 fps, seeking the video to each frame.
2. Frames where nobody is found repeat the last good pose instead of jerking.
3. `src/emote.js` scales the clip into "leg lengths" using the torso (metres per pixel)
   and the leg length, takes the floor from the lowest visible point, and writes one
   frame array per video frame.
4. `src/preview.js` draws the result as an orbitable stick figure on a 2D canvas.

The output format is documented in [`docs/emote-format.md`](docs/emote-format.md).

## Status

**Web app: working.** Tracking, preview, loop/smoothing/mirroring and export are all
implemented and the maths is covered by `npm test` with synthetic landmarks.

**APK importer: not started — blocked on information.** See below.

## What the APK side needs from you

The importer cannot be written from guesswork. `STIG_NO1` in the current format is a
placeholder, not a confirmed rig name. To build it, one of these is required:

1. **The APK itself**, dropped into this repo (or its `assets/` tree). With it the rig
   name, animation classes and file loading path can be read directly.
2. **A file the game already loads as an animation** (any custom emote/animation someone
   has already installed), plus where it sits on disk.
3. **The package name and version** of the APK you want to mod, if you would rather
   start from a decompiled dump.

Also useful, but not required: whether the game is IL2CPP or Mono, and whether a
MelonLoader/BepInEx toolchain is expected.

### Notes before you mod

- A modded APK has a different signing certificate than the store version, so it will
  not install over it. Back up `assets/` and any save data first.
- If the game keeps its data on a server or binds it to a signing identity, a modded
  build may lose access to it. Check that before uninstalling anything.
- Only side-load APKs you obtained from a source you trust.

## Known limits

- A still camera is assumed. If the camera moves, the hips drift.
- Depth is not tracked. The "estimate depth" option infers it from apparent body size
  and is rough — off by default.
- The whole body should stay in frame; a cropped hand or foot makes that bone's
  direction carry forward from the previous frame.
- Long clips are capped at 30 s of tracking.
