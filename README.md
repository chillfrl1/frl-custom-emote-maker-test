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
(`prj_bCVA9N7qzCzJAANZ63FdAY0mfLVz`). Latest preview deployment
(`dpl_ARZA1GTDh1XfF6woUXxntLZ6D15t`, READY):

```
https://frl-custom-emote-maker-hu5a3vi2n-frl8.vercel.app/
```

Preview deployments in this team are behind Vercel SSO, so you need to be logged
into Vercel to open it. To share it publicly, either turn off SSO protection for
previews in the team's Vercel settings or deploy to production.

### How deploys work here

The project is **not** linked to GitHub — linking needs a GitHub login connection on
the Vercel account (Project Settings → Git → Connect Repository), after which every
push to this branch can build automatically.

Until then, a deployment uploads only [`scripts/vercel-build.sh`](scripts/vercel-build.sh)
as `build.sh`, with these project settings:

| Setting | Value |
| --- | --- |
| framework | `vite` |
| buildCommand | `sh build.sh` |
| installCommand | `true` (no-op; there is no `package.json` in the upload) |
| outputDirectory | `dist` |

The script downloads this branch's tarball from `codeload.github.com`, runs
`npm install` and `npm run build` in a temp directory, and copies `dist/` back for
Vercel to serve. Building from the repo instead of uploading a hand-copied bundle
matters: an earlier upload of the minified bundle produced a file whose SHA-1 did not
match the local build, so what was deployed was not quite what was tested.

To redeploy after a push, create another deployment the same way, or link the repo as
described above.

## How it works

1. `src/track.js` loads MediaPipe Pose Landmarker (`tasks-vision@0.10.14`) and walks the
   chosen time range at 30 fps. Where the browser supports it, the clip plays in real
   time and each presented frame is detected once (`requestVideoFrameCallback`), which
   keeps the tracker's temporal smoothing intact. Seeking frame by frame is only the
   fallback — it is slower and makes the tracking jumpier.
2. Frames where nobody is found are **blended** between the nearest good frames
   (`fillGaps`) instead of freezing the pose. A frozen pose reads as a stutter.
3. A live skeleton is drawn over the video while tracking, so a lost body is obvious
   immediately instead of after the download.
4. `src/emote.js` scales the clip into "leg lengths" using the torso (metres per pixel)
   and the leg length, takes the floor from the lowest visible point, and writes one
   frame array per video frame. Bone directions go through a 3-frame median filter and
   are renormalised: single-frame detection spikes are removed, but fast real motion
   (an arm swinging 180° in a few frames) survives. A fixed angle threshold was tried
   first and rejected, because it froze exactly the fast motion that looks janky.
5. `src/preview.js` draws the result as an orbitable stick figure on a 2D canvas, using
   the bone lengths and body widths measured from your clip rather than fixed ones.

`npm test` now covers the jank cases too: a one-frame wrist spike, a fast arm swing, a
degenerate joint, and the gap blending.

The output format is documented in [`docs/emote-format.md`](docs/emote-format.md).

## Status

**Web app: working.** Tracking, preview, loop/smoothing/mirroring and export are all
implemented and the maths is covered by `npm test` with synthetic landmarks.

**APK importer: not started — blocked on information.** See below.

## What the APK side needs from you

**There is a way to read it.** Release assets cannot be downloaded from here, but a git
repository tarball from `codeload.github.com` can. Split the APK into parts under
100 MB, push them as a branch, and the APK can be reassembled here. Exact steps and the
splitting script: [`docs/apk-access.md`](docs/apk-access.md), `scripts/split_apk.py`.
Attaching the 186 MB APK directly to a chat message also works and skips that.

The importer still cannot be written from guesswork. `STIG_NO1` in the current format is
a placeholder, not a confirmed rig name. To build it, one of these is required:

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
- The whole body should stay in frame. If a hand or foot leaves the frame, that bone's
  direction is filled in from the neighbouring frames, which can look stiff.
- Long clips are capped at 30 s of tracking.
