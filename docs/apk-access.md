# Getting the FRL APK into this project

The APK is 186,595,026 bytes. Two things block a direct download here:

- GitHub release assets redirect to `release-assets.githubusercontent.com`, which is
  not reachable from this environment (the redirect itself returns HTTP 302, then the
  connection to the asset host fails).
- the earlier `mega.nz` link is not reachable either.

A route that **does** work was verified: a git repository's tarball can be downloaded
from `codeload.github.com` (tested against `chillfrl1/FRLAPK`, HTTP 200, valid tar.gz).
GitHub will not store one file over 100 MB, so the APK has to be split into parts.

## Steps, on the PC or phone that has the APK

1. Split it into 45 MB parts with `scripts/split_apk.py` (Python 3, no dependencies):

   ```
   python split_apk.py "FRLegendsCHILLFRL1FBNLModpack+....apk" ./apk-mirror
   ```

   This creates `./apk-mirror/apk-parts/part-000.bin`, `part-001.bin`, … and a
   `PARTS.txt` manifest with the original file size.

2. Turn that folder into a git repository and push it as a **new branch** of your
   existing `chillfrl1/FRLAPK` repo. Do not force-push `main`; a separate branch
   leaves the README branch untouched.

   ```
   cd apk-mirror
   git init
   git add apk-parts PARTS.txt
   git commit -m "APK parts for offline analysis"
   git remote add origin https://github.com/chillfrl1/FRLAPK.git
   git push origin HEAD:refs/heads/apk-parts
   ```

   You will be asked to sign in to GitHub for the push; use your normal GitHub login.
   If you would rather not touch that repo, create an empty repo such as
   `chillfrl1/FRLAPK-parts` and push there instead — just tell me which one.

3. Reply with the branch name (or repo). I will download the tarball, concatenate the
   parts in numeric order, and check the result against the size in `PARTS.txt`.

## What I need first, once the APK is readable

The full file listing, which is cheap to get and decides the toolchain:

- `assets/bin/Data/Managed/*.dll` present → **Mono**. `Assembly-CSharp.dll` is then
  the most valuable single file: it is the game's C# code.
- `libil2cpp.so` + `assets/bin/Data/global-metadata.dat` present → **IL2CPP**, which
  means no readable C# and a very different modding approach.

After that: which `.assets` / bundle file holds the Stig driver character, and which
one holds the walk / get-out `AnimationClip`. Only then can I recommend asset-level
modding (UABEA, like the existing FRL mods) versus a runtime plugin, which would be
new territory for this game.

## Alternative

If the 186 MB APK can be attached directly to a chat message, that is simpler than
all of the above and skips the split entirely.
