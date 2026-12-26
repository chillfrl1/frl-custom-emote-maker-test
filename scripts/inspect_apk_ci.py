#!/usr/bin/env python3
"""Inspect an FRL APK without executing any of its code.

This is intended to run in GitHub Actions, where the large release asset can be
downloaded outside the restricted workspace. It writes a small JSON report and
prints the same report to the CI log. It does not extract the APK into Git.
"""

import json
import os
import re
import sys
import zipfile
from pathlib import Path

VERSION_RE = re.compile(rb"(?<![0-9])(?:20\d{2}\.)\d+\.\d+[a-z]\d+(?![0-9])")
INTERESTING_RE = re.compile(
    r"stig|walk|getout|get_out|get out|animat|animator|\.anim$|\.controller$|"
    r"\.assets$|\.bundle$|managed|il2cpp|global-metadata",
    re.IGNORECASE,
)


def normalized(name: str) -> str:
    return name.replace("\\", "/").lower()


def read_prefix(archive: zipfile.ZipFile, info: zipfile.ZipInfo, limit: int = 8192) -> bytes:
    try:
        with archive.open(info) as handle:
            return handle.read(limit)
    except (OSError, zipfile.BadZipFile, RuntimeError):
        return b""


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: inspect_apk_ci.py /path/to/game.apk", file=sys.stderr)
        return 2

    apk = Path(sys.argv[1])
    if not apk.is_file():
        print(f"APK not found: {apk}", file=sys.stderr)
        return 1

    report = {
        "apk": {"name": apk.name, "size": apk.stat().st_size},
        "method": "ZIP central-directory and small-header inspection; APK code was not executed",
    }

    with zipfile.ZipFile(apk) as archive:
        infos = [info for info in archive.infolist() if not info.is_dir()]
        names = [info.filename for info in infos]
        report["entry_count"] = len(infos)

        managed = [
            info for info in infos
            if normalized(info.filename).startswith("assets/bin/data/managed/")
            and normalized(info.filename).endswith(".dll")
        ]
        il2cpp = [
            info for info in infos
            if normalized(info.filename).endswith("libil2cpp.so")
            or normalized(info.filename).endswith("global-metadata.dat")
        ]
        report["mono"] = {
            "managed_dll_count": len(managed),
            "assembly_csharp": [
                {"path": info.filename, "size": info.file_size}
                for info in managed
                if normalized(info.filename).endswith("assembly-csharp.dll")
            ],
        }
        report["il2cpp"] = [
            {"path": info.filename, "size": info.file_size} for info in il2cpp
        ]

        versions = set()
        asset_entries = []
        interesting_entries = []
        for info in infos:
            name = info.filename
            norm = normalized(name)
            entry = {"path": name, "size": info.file_size}
            if INTERESTING_RE.search(norm):
                interesting_entries.append(entry)
            if norm.endswith((".assets", ".bundle")):
                asset_entries.append(entry)
                prefix = read_prefix(archive, info)
                versions.update(match.group().decode("ascii") for match in VERSION_RE.finditer(prefix))
            if norm.endswith("global-metadata.dat"):
                prefix = read_prefix(archive, info)
                versions.update(match.group().decode("ascii") for match in VERSION_RE.finditer(prefix))

        report["unity_versions_in_asset_headers"] = sorted(versions)
        report["asset_entries"] = asset_entries[:500]
        report["asset_entry_count"] = len(asset_entries)
        report["interesting_entries"] = interesting_entries[:1000]
        report["interesting_entry_count"] = len(interesting_entries)
        report["data_directory_entries"] = [
            {"path": info.filename, "size": info.file_size}
            for info in infos
            if normalized(info.filename).startswith("assets/bin/data/")
        ][:500]

    output = Path("docs/apk-inspection.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(json.dumps(report, indent=2, sort_keys=True))
    print(f"Wrote {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
