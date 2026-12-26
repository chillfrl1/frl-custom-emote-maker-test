# Getting the FRL APK into this project

## What worked

The requested APK is 186,595,026 bytes. The Google Drive connector cannot transfer
it inline because its workspace limit is 100 MiB (104,857,600 bytes), and its text
extraction cap is smaller still. No APK bytes were transferred by those connector
calls.

A hosted GitHub Actions runner provided a workable inspection route. It downloaded
the public release copy into temporary runner storage, reassembled Unity `.splitN`
assets, and parsed them with UnityPy without executing APK code. The release copy's
size and MD5 match the requested Drive file's metadata; see
[`frl-modding-notes.md`](frl-modding-notes.md) for the hashes and Drive link.

The same APK is available as a public GitHub release asset:
<https://github.com/chillfrl1/FRLAPK/releases/tag/0.4.9>. On a normal computer with
the GitHub CLI, download it with:

```bash
gh release download 0.4.9 --repo chillfrl1/FRLAPK --pattern '*.apk' --dir ./apk
```

The sandbox can query the release metadata, but its redirect to GitHub's release
asset host ends in `EOF`; this is a sandbox network restriction, not a missing APK.
The Drive file is also publicly readable by link, but its 186,595,026-byte size is
above the connector's 100 MiB inline limit. The hosted runner remains the route used
for the reports in this repository.

The APK and extracted Unity files were **not** added to Git. The raw reports are
in the Git-ignored `google_drive/inspection/` directory, and the compact clip index
is [`apk-clips.json`](apk-clips.json).

## Reproduce the inspection locally

Use a scratch directory so the generated reports do not overwrite source files:

```bash
python3 -m pip install --user UnityPy==1.25.4
mkdir -p /tmp/frl-apk-inspection
cd /tmp/frl-apk-inspection
python3 /path/to/frl-custom-emote-maker-test/scripts/inspect_apk_ci.py "/path/to/game.apk"
```

The inspector writes `docs/apk-inspection.json` and `docs/apk-unity-report.json`
under the current directory. It handles both ordinary Unity assets and
`.split0`/`.split1`/… parts. It reads APK/ZIP contents only; it does not install or
execute the game.

`scripts/split_apk.py` remains available as an optional fallback when a file must
be transferred in smaller pieces. Splitting is only needed for a manual transfer
route; it is not required for the hosted inspection described above.

## What is still needed for a complete importer

The APK inspection confirmed IL2CPP, Unity 2022.3.62f3 asset headers, the
`STIG_NO1` hierarchy, and the `Armature/Root/...` hierarchy with a real `WALK`
clip. It did **not** identify a clip literally named `GetOut`.

Before implementing an importer, the remaining questions are:

- Which scene/script transition is the get-out animation?
- Which rig and bone mapping should a custom emote target?
- Should the output be a Unity asset for UABEA/APK Editor, or input to a runtime
  plugin? The earlier decision to choose after inspection still applies.

For deeper IL2CPP script inspection, the relevant components are
`assets/bin/Data/Managed/Metadata/global-metadata.dat` and the appropriate
`lib/arm64-v8a/libil2cpp.so` or `lib/armeabi-v7a/libil2cpp.so`. They are listed in
[`apk-clips.json`](apk-clips.json); they are not needed merely to read the Unity
animation clips.

Only side-load or inspect APKs from sources you trust. A modded APK has a different
signing identity and may not install over the store version; back up game data
first.
