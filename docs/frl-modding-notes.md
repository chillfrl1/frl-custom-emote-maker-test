# FR Legends modding notes

Research notes toward the custom emote importer. Nothing here is confirmed against
the APK yet — it is all from public community sources.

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
- This is almost certainly what the `rig: "STIG_NO1"` field in the emote format is
  reaching for. It is still a guess until the APK is opened.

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
- Exact transform paths in the Stig rig, e.g. `Stig/...`.
- Which asset file holds the walk / get-out `AnimationClip`, and its name.
- Is the character driven by an `Animator` controller or played directly?

All four need the APK.

## Sources

- <https://www.reddit.com/r/FRlegends/comments/1jfvyq7/how_to_make_mods_for_frl/>
- <https://www.mikemartin.co/mods/frlegends/faq>
- <https://frlmods.com/modpacks>
