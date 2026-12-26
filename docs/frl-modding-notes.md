# FR Legends modding notes

## Verified APK inspection

The requested Drive file was inspected on 2026-12-26 without executing any APK
code:

- Drive ID: `1hxnFtZbo22S7dZg3L7y71iLIogRJ1p-H`
- Name: `FRLegendsCHILLFRL1FBNLModpack+GetOut&WalkModbyFRLZ+CinemaFRLModbyIRUKANDJI.apk`
- Size: `186595026` bytes
- Drive MD5: `ece7813987cb37586c67e324d2283605`
- Drive link: <https://drive.google.com/file/d/1hxnFtZbo22S7dZg3L7y71iLIogRJ1p-H/view?usp=drivesdk>

The Drive connector's inline download limit is 100 MiB, so it transferred no APK
bytes. A temporary GitHub Actions hosted-runner inspection downloaded the
public release copy instead, reassembled Unity's `.splitN` files in temporary
storage, and parsed them with UnityPy 1.25.4. The inspected release copy has the
same size and MD5 as the Drive metadata; its SHA-256 is
`b1160ba0edca4784b29ef786d7f04877f210623a1c357a688937bdae69495fb4`.
Thus the inspection applies to the requested APK bytes by checksum match, not
merely by filename.

The APK and extracted assets were not committed. Raw reports are kept locally in
the Git-ignored `google_drive/inspection/` directory. The compact, tracked clip
index is [`apk-clips.json`](apk-clips.json), and the reusable inspector is
`scripts/inspect_apk_ci.py`.

## Engine and mod type

- **IL2CPP is confirmed for this APK.** It contains
  `assets/bin/Data/Managed/Metadata/global-metadata.dat` (9,432,920 bytes),
  `lib/arm64-v8a/libil2cpp.so` (48,124,080 bytes), and
  `lib/armeabi-v7a/libil2cpp.so` (41,491,076 bytes).
- No managed DLLs were found, including no `Assembly-CSharp.dll`. This is not a
  Mono inspection target.
- Unity version strings in the inspected asset headers report **2022.3.62f3**.
  This is the version evidence for this APK, not a claim about every FRL release.
- Many assets are split into `.split0`, `.split1`, … parts. The inspector
  reassembles those parts before reading them; looking only at unsplit
  `sharedassets*.assets` files misses the main animation library.

Public community guides describe asset-level modding with UABEA/UABE or APK
Editor. That remains the most relevant approach to investigate. A
MelonLoader/BepInEx-style runtime plugin would be new territory for this game,
especially with IL2CPP; no established FRL script-mod toolchain was found in the
earlier public research.

## Confirmed rigs and animation clips

`STIG_NO1` is now confirmed as a GameObject/transform root in the APK itself, not
just in the small Drive sample. The inspection found **two distinct rig
families**:

1. **`STIG_NO1/...`** — 25 transform paths and 75 curves in the readable clips.
   This family includes `SIT1`–`SIT6`, `STAND1`–`STAND7` (including
   `STAND3_001`), and the steering clips in
   `assets/bin/Data/56d0ec2630c4e4cd2a3c05fc9ba04fc8`.
   Representative paths are:
   `STIG_NO1/Controller_Body/spine/chest/neck/head`,
   `STIG_NO1/Controller_Body/spine/chest/shoulder_L/upper_arm_L/forearm_L/hand_L`,
   `STIG_NO1/Controller_Body/spine/thigh_L/shin_L/foot_L`, and the corresponding
   right-side and IK chains.
2. **`Armature/Root/...`** — 36 transform paths and 108 curves in the readable
   movement clips. This family includes `WALK`, `RUN`, `Default Take`, `_idle`,
   `byby`, `itch`, `lanyao`, `lie`, `lie2`, `lie3`, `shake`, `sit`, `sit2`,
   `sleep`, and `stand` in `assets/bin/Data/sharedassets1.assets`.

The most important exact clip is:

- **`WALK`**: `assets/bin/Data/sharedassets1.assets`, path ID `49`, 0.5 seconds,
  60 Hz sample rate, 108 curves, 737 keyframes, and 36 `Armature/Root/...`
  transform paths. `RUN` is path ID `40` (0.266667 seconds, 582 keyframes).
  The compact index has the full path list; the raw report has the curve data.

Other readable clips include `SIT1`–`SIT6`, the `STAND` variants, and
`STEERWHEEL`, `STEERWHEEL_DRIFT`, `STEERWHEEL_LOOSE_L`, and
`STEERWHEEL_LOOSE_R`. `sharedassets0.assets` also contains `rotary_loading`, and
`sharedassets10.assets` contains `T-POSE`; UnityPy reported zero readable curves
for those two objects.

Legacy Unity `Animation` components reference these clips. No clip literally
named `GetOut` was found. In particular, it is **not yet justified** to label
`Default Take`, a `STAND` clip, or `WALK` as the get-out transition without
further scene/script inspection. The exact get-out clip and the relationship
between the `Armature` and `STIG_NO1` hierarchies remain open questions.

The small Drive archive `0.4.9 NO STIG + HARNESS FIX.zip` remains useful as a
partial sample, but its five clips are steering-wheel animations, not a complete
walk/get-out library.

## Native library inspection (2026-12-26)

The hosted inspection also extracted `lib/arm64-v8a/libmain.so` (18,567,824
bytes) from the inspected APK and analysed it statically with Capstone and
PyELFTools. The library is a 64-bit little-endian ELF; `nm` reports no symbols.
The reusable analyzer is `scripts/analyze_native.py`, and the full report is
[`native-libmain-analysis.json`](native-libmain-analysis.json). These are static
findings, not execution of the APK or a verified game-native emote format.

- The strings report contains the path formats `%s/%s.frlw` and
  `%s/frl_replays`, plus `FRL EMOTE`, `FRL EMOTE WHEEL`, `FRL EMOTE SLOT`, and
  `FRL EMOTE LABEL`. Direct ARM64 references to these strings were recovered.
- A contiguous relocation run contains these 12 emote labels in this order:
  `TWERK`, `GANGNAM`, `RUNNING MAN`, `ARM WAVE`, `HEAD SPIN`, `FLAIR`,
  `HANDSTAND`, `FOOTWORK`, `BACKFLIP`, `WAVE`, `CLAP`, `LAUGH`.
  Their relocation locations are `0x11ad190` through `0x11ad1e8` in 8-byte
  steps. The following entries include `FALL`, `GETUP`, `KIPUP`, `LOWKICK`,
  `SPINKICK`, `SKATE`, and `SKATEPUSH`, followed by bone-path suffixes. This
  establishes labels and ordering evidence, not the meaning of every entry.
- `FRLCFG01`, `FRLCAM01`, and `FRLWLK01` occur in `.data` at file offsets
  `0x11a5d50`, `0x11a5d90`, and `0x11a6190` respectively. The corresponding
  virtual addresses are `0x11b1d50`, `0x11b1d90`, and `0x11b2190`. Code
  references to `FRLCFG01` index floats at offsets including `+0x10`, which is
  consistent with an in-memory settings structure; it does **not** establish
  that any of these markers is a native emote-file header. The bounded raw
  blobs and all relocation records are retained in the JSON report.

No native emote importer or verified native FRL emote serialization has been
implemented from these findings. The web app continues to emit the explicitly
app-defined `frl-emote` v1 JSON described in [`emote-format.md`](emote-format.md).

## Importer implications

- The website's `frl-emote` v1 JSON is an **app-defined interchange format**, not
  a verified native FRL animation file. A converter must map its 14 tracked bones
  and coordinate system to the actual Unity clip/rig being targeted.
- The current single `STIG_NO1` setting is not sufficient for the `WALK` clip:
  that clip uses the `Armature/Root/...` hierarchy. Rig selection and bone mapping
  must be explicit.
- A browser-only APK importer cannot serialize and repack Unity assets. The
  realistic asset-level route needs a PC companion tool or a server-side Unity
  asset writer/injector (for example, a UABEA-based workflow).
- A runtime-plugin route would need an IL2CPP-compatible loader and the exact
  animation/playback setup. It should not be assumed to be supported by FRL.

## Open questions before choosing an importer architecture

- Which scene/script transition is the get-out animation, and which of the
  `Armature` or `STIG_NO1` clips does it use?
- Which rig should a custom emote target: the driver `STIG_NO1`, the
  `Armature/Root` character, or a user-selected combination?
- Is the desired deliverable a Unity asset for UABEA/APK Editor, or a runtime
  plugin input? The earlier `decide_later` choice remains appropriate until the
  user reviews these findings.

## Sources

- <https://www.reddit.com/r/FRlegends/comments/1jfvyq7/how_to_make_mods_for_frl/>
- <https://www.mikemartin.co/mods/frlegends/faq>
- <https://frlmods.com/modpacks>
