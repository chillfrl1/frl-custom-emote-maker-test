# `frl-emote` v1 file format

This is the file the web app downloads. It is plain JSON, so the Android importer can
read it with any JSON parser and verify it before touching the game.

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

## Rig

`rig` is a placeholder. The real identifier must come from the game's own rig list —
see the README section on the APK. Until the APK is inspected, `STIG_NO1` is written
but **not confirmed** to exist in FR Legends.
