#!/usr/bin/env python3
"""Split an APK into GitHub-sized parts so it can be mirrored to a git branch.

GitHub refuses to store a single file over 100 MB, and release assets redirect to
a host this project cannot download from. Parts under 45 MB can be committed and
then fetched as one tarball.

Usage (on the PC that has the APK):

    python split_apk.py "FRLegends....apk" ./apk-mirror

Then follow docs/apk-access.md to push ./apk-mirror as a branch.
"""

import os
import sys

PART_BYTES = 45 * 1024 * 1024  # comfortably below GitHub's 100 MB file limit


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    apk, out_dir = sys.argv[1], sys.argv[2]
    if not os.path.isfile(apk):
        print(f"no such file: {apk}")
        return 1

    parts_dir = os.path.join(out_dir, "apk-parts")
    os.makedirs(parts_dir, exist_ok=True)
    total = os.path.getsize(apk)
    print(f"{apk} is {total / 1024**2:.1f} MB")

    index = []
    with open(apk, "rb") as src:
        part = 0
        while True:
            chunk = src.read(PART_BYTES)
            if not chunk:
                break
            name = f"part-{part:03d}.bin"
            path = os.path.join(parts_dir, name)
            with open(path, "wb") as dst:
                dst.write(chunk)
            index.append(f"{name} {len(chunk)}")
            print(f"wrote {name} ({len(chunk) / 1024**2:.1f} MB)")
            part += 1

    with open(os.path.join(out_dir, "PARTS.txt"), "w") as f:
        f.write(f"source {os.path.basename(apk)} {total}\n")
        f.write("\n".join(index) + "\n")
    print(f"\n{part} parts written to {parts_dir}")
    print("Concatenate in numeric order to rebuild the original APK byte for byte.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
