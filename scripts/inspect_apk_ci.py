#!/usr/bin/env python3
"""Inspect an FRL APK without executing any of its code.

Run this in a hosted CI runner with UnityPy installed. The APK and extracted
Unity files remain in temporary storage. Two JSON reports are written to docs/:
``apk-inspection.json`` for APK structure and ``apk-unity-report.json`` for
 Unity object and animation findings.
"""

import hashlib
import json
import re
import shutil
import sys
import tempfile
import zipfile
from collections import Counter
from pathlib import Path

VERSION_RE = re.compile(rb"(?<![0-9])(?:20\d{2}\.)\d+\.\d+[a-z]\d+(?![0-9])")
INTERESTING_RE = re.compile(
    r"stig|walk|getout|get_out|get out|animat|animator|\.anim$|\.controller$|"
    r"\.assets$|\.bundle$|managed|il2cpp|global-metadata",
    re.IGNORECASE,
)
NAME_RE = re.compile(r"stig|walk|get.?out|emote|character|anim", re.IGNORECASE)
DETAIL_RE = re.compile(r"walk|get.?out|emote", re.IGNORECASE)
UNITY_MAGIC = (b"UnityFS", b"UnityWeb", b"UnityRaw", b"UnityWebStream")


def normalized(name: str) -> str:
    return name.replace("\\", "/").lower()


def file_digests(path: Path):
    md5 = hashlib.md5()
    sha256 = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            md5.update(chunk)
            sha256.update(chunk)
    return md5.hexdigest(), sha256.hexdigest()


def read_prefix(archive: zipfile.ZipFile, info: zipfile.ZipInfo, limit: int = 8192) -> bytes:
    try:
        with archive.open(info) as handle:
            return handle.read(limit)
    except (OSError, zipfile.BadZipFile, RuntimeError):
        return b""


def is_unity_candidate(info: zipfile.ZipInfo, prefix: bytes) -> bool:
    """Recognize both conventional .assets files and hash-named Unity files."""
    norm = normalized(info.filename)
    if norm.endswith((".assets", ".bundle")):
        return True
    if not norm.startswith("assets/bin/data/"):
        return False
    if norm.endswith(("global-metadata.dat", ".dll", ".so", ".xml", ".json", ".txt")):
        return False
    basename = norm.rsplit("/", 1)[-1]
    if re.fullmatch(r"[0-9a-f]{32}", basename):
        return True
    return bool(VERSION_RE.search(prefix)) or prefix.startswith(UNITY_MAGIC)


def plain(value):
    """Convert Unity vector/keyframe values into JSON-safe values."""
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    if hasattr(value, "x"):
        result = []
        for axis in ("x", "y", "z", "w"):
            if hasattr(value, axis):
                result.append(plain(getattr(value, axis)))
        if result:
            return result
    if hasattr(value, "__dict__"):
        return {
            k: plain(v)
            for k, v in vars(value).items()
            if not k.startswith("_") and k not in {"object_reader", "assets_file"}
        }
    return str(value)


def object_name(obj, data=None):
    if data is not None:
        for attr in ("m_Name", "name"):
            value = getattr(data, attr, None)
            if isinstance(value, str) and value:
                return value
    try:
        value = obj.peek_name()
        if isinstance(value, str) and value:
            return value
    except Exception:
        pass
    return ""


def keyframe_data(curve):
    animation_curve = getattr(curve, "curve", None)
    keys = getattr(animation_curve, "m_Curve", None)
    if keys is None:
        # Compatibility with older UnityPy releases.
        keys = getattr(curve, "m_Curve", None) or []
    result = []
    for key in list(keys)[:5000]:
        result.append({
            "time": plain(getattr(key, "time", None)),
            "value": plain(getattr(key, "value", None)),
        })
    return result, len(keys), len(result) < len(keys)


def clip_summary(data):
    groups = (
        ("position", getattr(data, "m_PositionCurves", None) or []),
        ("rotation", getattr(data, "m_RotationCurves", None) or []),
        ("scale", getattr(data, "m_ScaleCurves", None) or []),
        ("float", getattr(data, "m_FloatCurves", None) or []),
        ("euler", getattr(data, "m_EulerCurves", None) or []),
        ("compressed_rotation", getattr(data, "m_CompressedRotationCurves", None) or []),
        ("pptr", getattr(data, "m_PPtrCurves", None) or []),
    )
    paths = set()
    curve_count = 0
    key_count = 0
    max_time = 0.0
    detailed_curves = []
    include_details = bool(DETAIL_RE.search(str(getattr(data, "m_Name", ""))))
    for group_name, curves in groups:
        for curve in curves:
            curve_count += 1
            path = str(getattr(curve, "path", ""))
            if path:
                paths.add(path)
            keys, total_keys, truncated = keyframe_data(curve)
            key_count += total_keys
            for key in keys:
                if isinstance(key.get("time"), (int, float)):
                    max_time = max(max_time, float(key["time"]))
            if include_details:
                detailed_curves.append({
                    "group": group_name,
                    "path": path,
                    "keyframe_count": total_keys,
                    "keyframes_truncated": truncated,
                    "keyframes": keys,
                })
    result = {
        "name": str(getattr(data, "m_Name", "")),
        "sample_rate": plain(getattr(data, "m_SampleRate", None)),
        "legacy": plain(getattr(data, "m_Legacy", None)),
        "animation_type": plain(getattr(data, "m_AnimationType", None)),
        "curve_count": curve_count,
        "keyframe_count": key_count,
        "duration_seconds": round(max_time, 6) if max_time else None,
        "transform_paths": sorted(paths),
    }
    if include_details:
        result["curves"] = detailed_curves
    return result


def inspect_unity(asset_path: Path, archive_name: str):
    import UnityPy

    result = {
        "asset": archive_name,
        "object_type_counts": {},
        "clips": [],
        "animation_components": [],
        "named_objects": [],
        "text_matches": [],
        "errors": [],
    }
    try:
        environment = UnityPy.load(str(asset_path))
    except Exception as exc:
        result["errors"].append(f"load: {type(exc).__name__}: {exc}")
        return result

    counts = Counter()
    for obj in environment.objects:
        type_name = obj.type.name
        counts[type_name] += 1
        should_read = type_name in {
            "AnimationClip", "GameObject", "AnimatorController", "Animator",
            "Avatar", "TextAsset", "Animation", "SkinnedMeshRenderer",
        }
        data = None
        if should_read:
            try:
                data = obj.read()
            except Exception as exc:
                result["errors"].append(
                    f"{type_name} {obj.path_id}: {type(exc).__name__}: {exc}"
                )
        name = object_name(obj, data)
        if type_name == "AnimationClip" and data is not None:
            try:
                clip = clip_summary(data)
                clip["path_id"] = obj.path_id
                result["clips"].append(clip)
            except Exception as exc:
                result["errors"].append(f"clip {obj.path_id}: {type(exc).__name__}: {exc}")
        if type_name == "Animation" and data is not None:
            references = []
            for ref in getattr(data, "m_Animations", None) or []:
                file_id = int(getattr(ref, "m_FileID", 0) or 0)
                external_path = ""
                try:
                    external_path = data.assets_file.externals[file_id - 1].path if file_id else ""
                except (IndexError, AttributeError):
                    pass
                references.append({
                    "file_id": file_id,
                    "path_id": int(getattr(ref, "m_PathID", 0) or 0),
                    "external_path": external_path,
                })
            result["animation_components"].append({
                "name": name,
                "path_id": obj.path_id,
                "references": references,
            })
        if name and NAME_RE.search(name) and type_name not in {"AnimationClip"}:
            result["named_objects"].append({
                "type": type_name,
                "name": name,
                "path_id": obj.path_id,
            })
        if type_name == "TextAsset" and data is not None:
            text = str(getattr(data, "m_Script", "") or "")
            if NAME_RE.search(text) or NAME_RE.search(name):
                result["text_matches"].append({
                    "name": name,
                    "path_id": obj.path_id,
                    "text_prefix": text[:12000],
                })
    result["object_type_counts"] = dict(sorted(counts.items()))
    result["clips"].sort(key=lambda clip: clip.get("name", ""))
    result["named_objects"].sort(key=lambda item: (item["type"], item["name"]))
    return result


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: inspect_apk_ci.py /path/to/game.apk", file=sys.stderr)
        return 2

    apk = Path(sys.argv[1])
    if not apk.is_file():
        print(f"APK not found: {apk}", file=sys.stderr)
        return 1

    apk_md5, apk_sha256 = file_digests(apk)
    apk_identity = {
        "name": apk.name,
        "size": apk.stat().st_size,
        "md5": apk_md5,
        "sha256": apk_sha256,
    }
    report = {
        "apk": apk_identity,
        "method": "ZIP central-directory and Unity object inspection; APK code was not executed",
    }
    unity_report = {
        "apk": apk_identity,
        "assets": [],
        "errors": [],
    }

    with zipfile.ZipFile(apk) as archive, tempfile.TemporaryDirectory(prefix="frl-unity-") as temp:
        temp_path = Path(temp)
        infos = [info for info in archive.infolist() if not info.is_dir()]
        report["entry_count"] = len(infos)
        report["all_entries"] = [
            {"path": info.filename, "size": info.file_size} for info in infos
        ]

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
        unity_assets = []
        for info in infos:
            name = info.filename
            norm = normalized(name)
            entry = {"path": name, "size": info.file_size}
            if INTERESTING_RE.search(norm):
                interesting_entries.append(entry)
            conventional_asset = norm.endswith((".assets", ".bundle"))
            if conventional_asset or norm.startswith("assets/bin/data/"):
                prefix = read_prefix(archive, info)
                versions.update(match.group().decode("ascii") for match in VERSION_RE.finditer(prefix))
            if conventional_asset:
                asset_entries.append(entry)
            if is_unity_candidate(info, prefix if conventional_asset or norm.startswith("assets/bin/data/") else b""):
                # Hash-named files in this APK are Unity serialized assets too.
                if not conventional_asset:
                    asset_entries.append(entry)
                unity_assets.append(info)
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

        for index, info in enumerate(unity_assets):
            destination = temp_path / f"{index:03d}.assets"
            try:
                with archive.open(info) as source, destination.open("wb") as target:
                    shutil.copyfileobj(source, target, length=1024 * 1024)
                finding = inspect_unity(destination, info.filename)
                if len(finding["errors"]) > 20:
                    finding["error_count"] = len(finding["errors"])
                    finding["errors"] = finding["errors"][:20]
                unity_report["assets"].append(finding)
                print(f"Inspected {info.filename}: {len(finding['clips'])} clips", flush=True)
            except Exception as exc:
                unity_report["errors"].append(
                    f"{info.filename}: {type(exc).__name__}: {exc}"
                )

        external_paths = sorted({
            ref.get("external_path", "")
            for asset in unity_report["assets"]
            for component in asset["animation_components"]
            for ref in component["references"]
            if ref.get("external_path")
        })
        report["animation_external_files"] = []
        for external_path in external_paths:
            external_norm = normalized(external_path)
            external_base = external_norm.rsplit("/", 1)[-1]
            matches = [
                info.filename for info in infos
                if normalized(info.filename) == external_norm
                or normalized(info.filename).endswith("/" + external_norm)
                or normalized(info.filename).rsplit("/", 1)[-1] == external_base
            ]
            report["animation_external_files"].append({
                "path": external_path,
                "matches": matches,
            })

    output = Path("docs/apk-inspection.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    unity_output = Path("docs/apk-unity-report.json")
    unity_output.write_text(json.dumps(unity_report, indent=2, sort_keys=True) + "\n")
    print(f"Wrote {output}")
    print(f"Wrote {unity_output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
