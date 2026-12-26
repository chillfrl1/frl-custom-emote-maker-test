# FRL Emote Maker

Turn a video of one person into an emote file for FR Legends, or import an existing
`.frlemote.json` file and play it back.

You pick or drop a clip, the app tracks the body pose frame by frame in the browser,
shows an animated Stig-style character preview (with a skeleton view), and downloads
a `.frlemote.json` file. Nothing is uploaded — the video is processed entirely on
your device. Native `.frlw` import is not available yet; the importer reads the
app-defined JSON format documented below.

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
5. `src/preview.js` draws an animated, clothed Stig-style character on a 2D canvas,
   with a skeleton mode, play/pause, speed control, looping, and frame scrubbing.
   Bone lengths and body widths still come from your clip rather than fixed ones.
6. `src/import.js` validates and imports `.frlemote.json` files. Imported animations
   use the same preview and safety checks as newly tracked ones.
7. `src/safety.js` provides a conservative local graphic-pose check. It looks for a
   sustained combination of folded/horizontal posture, a wide stance, and both hands
   near the pelvis. Upright twerk-like hip movement is allowed by itself; this is a
   heuristic, not a definitive image-based NSFW classifier.

The video picker supports drag-and-drop, local file-size checks, object-URL cleanup,
and cancellation of an active tracking run. `npm test` covers the jank cases, import
validation, safe imports, twerk-like motion, and graphic-posture blocking.

The output format is documented in [`docs/emote-format.md`](docs/emote-format.md).

## Status

**Web app: working.** Tracking, cancellation, local drag-and-drop video selection,
JSON import/playback, Stig and skeleton previews, loop/smoothing/mirroring, safety
checks, and export are implemented and covered by `npm test` with synthetic landmarks.

**APK inspection: completed for the requested modpack.** The inspected copy matches
the Drive file's size and MD5. It is IL2CPP, its asset headers report Unity
2022.3.62f3, and it contains both `STIG_NO1/...` and `Armature/Root/...` animation
rigs. A real `WALK` clip was found in `assets/bin/Data/sharedassets1.assets`.

**APK importer: not started.** The exact get-out transition and the target rig/bone
mapping still need to be identified, and the user previously chose to decide the
architecture after seeing these findings. The `frl-emote` v1 JSON remains an
app-defined interchange format, not a verified native game file.

See [`docs/frl-modding-notes.md`](docs/frl-modding-notes.md) for the verified
findings, [`docs/apk-clips.json`](docs/apk-clips.json) for the compact clip index,
and [`docs/apk-access.md`](docs/apk-access.md) for the working inspection route.
The APK and extracted assets are not committed to Git.

### Notes before you mod

- A modded APK has a different signing certificate than the store version, so it will
  not install over it. Back up `assets/` and any save data first.
- If the game keeps its data on a server or binds it to a signing identity, a modded
  build may lose access to it. Check that before uninstalling anything.
- Only side-load APKs you obtained from a source you trust.

## Known limits

- JSON import is supported; native `.frlw` import and an in-game importer are not
  yet verified or implemented.
- Graphic-pose protection is a conservative pose heuristic, not a foolproof
  image classifier. It cannot guarantee detection of every explicit pose.
- A still camera is assumed. If the camera moves, the hips drift.
- Depth is not tracked. The "estimate depth" option infers it from apparent body size
  and is rough — off by default.
- The whole body should stay in frame. If a hand or foot leaves the frame, that bone's
  direction is filled in from the neighbouring frames, which can look stiff.
- Long clips are capped at 30 s of tracking.
