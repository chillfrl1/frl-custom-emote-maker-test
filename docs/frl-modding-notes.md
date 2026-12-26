# FR Legends modding notes

Research notes toward the custom emote importer. Public community sources are
mixed with one verified Drive-provided Unity asset sample; the sample is not the
full APK, so version and animation details still need to be checked against the
base game when it becomes available.

## The game

- Unity game. Community modding guides name **Unity 2020.3.43f1** for current
  versions (older guides use 2018.4.36f1).
- Modding is done at the **asset level**: extract the APK, open the Unity asset
  files with **UABEA / UABE**, replace meshes/textures/animations, repack.
  APK Editor is the common phone-side tool for the same job.
- There is **no established script-mod toolchain** for FR Legends that I can find.
  Community FAQs state there is no documentation for script modding and no known
  script mods. So a runtime plugin (MelonLoader/BepInEx style) would be new ground
  for this game, not a supported path.

## "Stig"

- **Stig is the default driver character model** in FR Legends — the white-helmet
  driver sitting in the car.
- Community mods revolve around him: **"No Stig"** removes the driver model,
  **"Stig walk"** changes his walk animation, and "get out & walk" mods change the
  getting-out-of-the-car animation.
- The Drive-provided **0.4.9 NO STIG + HARNESS FIX.zip** sample contains the literal
  transform root `STIG_NO1`, so that rig name is confirmed for this asset sample.
  It is still necessary to confirm the base APK's walk/get-out clips separately.

## Verified Drive asset sample

The full APK is 186,595,026 bytes and the Drive connector will not transfer files
over 100 MiB inline. A related 387,940-byte Drive archive was downloaded instead:

- `0.4.9 NO STIG + HARNESS FIX.zip` (Drive file ID
  `12mPUD68yG-x5HeniYUazz7oRdy14e9bq`), saved locally under `google_drive/` and
  ignored by Git.
- Its first raw Unity serialized file contains five legacy `AnimationClip` objects:
  `Default Take` (0.450 s), `STEERWHEEL` (5.983 s), `STEERWHEEL_LOOSE_L` (0.333 s),
  `STEERWHEEL_LOOSE_R` (0.333 s), and `STEERWHEEL_DRIFT` (3.000 s).
- Each clip has position, rotation, and scale curves at a 60 Hz sample rate, with
  25 transform paths. The paths include:
  `STIG_NO1/Controller_Body/spine/chest/neck/head`, the shoulder/arm/hand chain,
  `STIG_NO1/Controller_Body/spine/thigh_L/shin_L/foot_L`, the corresponding right
  leg chain, and the `ik_leg_L` / `ik_leg_R` chains.
- The second raw file contains 214 vehicle `Mesh` objects, not character animation.
- Both raw files contain the Unity version string `2022.3.62f3`. This identifies the
  sample assets, not necessarily every asset in the base APK.

This is a practical workaround for inspection: small Unity mod archives can be
downloaded through Drive and parsed without transferring the full APK. It does not
yet reveal the walk/get-out clip or the APK's Mono/IL2CPP layout.

## What an emote importer would have to do

Two possible architectures, very different in cost:

1. **Asset-level (matches how FRL is actually modded).** Produce a Unity
   `AnimationClip` and inject it into the APK with UABEA, replacing the Stig walk /
   get-out clip. Requires Unity binary asset serialization — not something a browser
   can do. A PC companion tool would be needed, or a server-side converter.
2. **Runtime plugin.** A mod that reads `.frlemote.json` from storage at launch and
   drives the character `Animator` with a generated `AnimationClip`. Needs a loader
   that works on Android Unity (IL2CPP or Mono), plus the exact transform paths and
   animator setup. No known precedent for FRL.

The website can produce the animation data either way; the difference is where the
Unity asset gets built.

## Open questions that block the design

- Mono or IL2CPP? (`assets/bin/Data/Managed/*.dll` present = Mono;
  `libil2cpp.so` + `global-metadata.dat` = IL2CPP.)
- The base APK's exact transform paths and whether they match the sample's
  `STIG_NO1/...` hierarchy.
- Which asset file holds the walk / get-out `AnimationClip`, and its name. The
  Drive sample's clips are steering-wheel animations, not those clips.
- Is the character driven by an `Animator` controller or played directly?

The sample resolves the rig-name question for that asset, but the remaining
questions still need the APK or another small asset archive containing those clips.

## Sources

- <https://www.reddit.com/r/FRlegends/comments/1jfvyq7/how_to_make_mods_for_frl/>
- <https://www.mikemartin.co/mods/frlegends/faq>
- <https://frlmods.com/modpacks>
