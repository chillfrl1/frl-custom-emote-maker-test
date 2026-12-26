# `frl-emote` v1 file format

This is the file the web app downloads. It is plain JSON and is intended as an
interchange format for the planned converter. It is **not yet a verified native
FR Legends animation file**; an importer/converter must define how it maps to the
game's Unity clips.

```jsonc
{
  "format": "frl-emote",      // must match exactly
  "version": 1,
  "name": "MY EMOTE",         // <= 14 chars, uppercased
  "fps": 30,
  "loop": true,
  "rig": "STIG_NO1",          // rig identifier; see "Rig" below
  "space": "x right, y up, z forward; first 3 numbers = hips position in leg lengths",
  "bones": ["spine", "neck", "upper_arm_L", "..."],   // 14 names, in order
  "axes":  ["hips_right", "chest_right", "head_right"], // 3 names, in order
  "frames": [
    [54 numbers],  // one frame
    [54 numbers]
  ]
}
```

## Frame layout

Each frame is a flat array of `3 + 14*3 + 3*3 = 54` numbers.

| Offset | Count | Meaning |
| --- | --- | --- |
| 0 | 3 | Hips position: `x` right, `y` up, `z` forward, in **leg lengths** |
| 3 | 42 | 14 bone directions, each a **unit** vector (x, y, z) |
| 45 | 9 | 3 axis directions, each a unit vector |

Positions are relative to where the hips were on the first frame, and `y` is height
above the floor. Directions are normalised, so bone length is always 1 and the game
supplies the length from its own rig.

## Bones, in order

`spine`, `neck`, `upper_arm_L`, `forearm_L`, `hand_L`, `upper_arm_R`, `forearm_R`,
`hand_R`, `thigh_L`, `shin_L`, `foot_L`, `thigh_R`, `shin_R`, `foot_R`

## Axes, in order

`hips_right`, `chest_right`, `head_right` — these orient the preview and are not
required by the game if it derives orientation itself.

## Validation rules for an importer

Reject the file if any of these fail:

- `format !== "frl-emote"`
- `version !== 1`
- `bones.length !== 14` or `axes.length !== 3`
- any `frames[i].length !== 54`
- any value is `NaN`, `Infinity`, or not a number
- any bone/axis direction has length outside `0.98 .. 1.02`

## Import and playback

Use the page’s JSON file picker to import a `.frlemote.json` file. The importer
checks the format/version, bone and axis order, frame count, finite values, and
unit direction vectors. It is limited to 10 MB and 3,600 frames. Safe imports can
be played, paused, scrubbed, viewed as the Stig character or skeleton, and downloaded
again. Native `.frlw` files are not accepted by this importer because no verified
native serialization mapping has been established.

## Graphic-pose protection

The safety check is a conservative pose heuristic, not an image classifier or a
definitive NSFW label. It looks for a sustained combination of a folded or
horizontal posture, a wide stance, and both hands close to the pelvis. A high
confidence result blocks import, playback, and download. Ordinary upright dance
motion, including twerk-like hip movement by itself, is allowed. A review result is
shown when the evidence is less clear. The same check runs on newly tracked clips
and on approximate joints reconstructed from imported emote frames.

## Rig

The inspected APK confirms `STIG_NO1` as a GameObject/transform root, but it also
contains a separate `Armature/Root/...` rig used by `WALK` and other movement
clips. The `rig` field must therefore be selected explicitly by a converter; it is
not a universal identifier for every FRL animation. See
[`frl-modding-notes.md`](frl-modding-notes.md) and [`apk-clips.json`](apk-clips.json).
The `frl-emote` v1 envelope itself remains app-defined until a game-native mapping
is implemented.
