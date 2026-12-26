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
EMOTE_RE = re.compile(
    r"emote|laugh|twerk|gangnam|clap|running[ _-]?man|arm[ _-]?wave|"
    r"head[ _-]?spin|flair|handstand|footwork|backflip|wave",
    re.IGNORECASE,
)
NAME_RE = re.compile(
    r"stig|walk|get.?out|emote|character|anim|laugh|twerk|gangnam|clap|"
    r"running[ _-]?man|arm[ _-]?wave|head[ _-]?spin|flair|handstand|footwork|backflip|wave",
    re.IGNORECASE,
)
DETAIL_RE = re.compile(
    r"walk|get.?out|emote|laugh|twerk|gangnam|clap|running[ _-]?man|"
    r"arm[ _-]?wave|head[ _-]?spin|flair|handstand|footwork|backflip|wave",
    re.IGNORECASE,
)
UNITY_MAGIC = (b"UnityFS", b"UnityWeb", b"UnityRaw", b"UnityWebStream")
SPLIT_RE = re.compile(r"^(.*)\.split(\d+)$", re.IGNORECASE)
RAW_TERMS = [
    "LAUGH", "CLAP", "WAVE", "BACKFLIP", "FOOTWORK", "HANDSTAND",
    "FLAIR", "HEAD SPIN", "HEAD_SPIN", "ARM WAVE", "ARM_WAVE",
    "RUNNING MAN", "RUNNING_MAN", "GANGNAM", "TWERK", "TW ERK", "EMOTE",
]
RAW_ASCII_RE = re.compile(
    rb"(?<![A-Za-z])(" + b"|".join(re.escape(term.encode()) for term in RAW_TERMS) + rb")(?![A-Za-z])",
    re.IGNORECASE,
)
RAW_UTF16_RE = re.compile(
    b"|".join(re.escape(term.encode("utf-16le")) for term in RAW_TERMS),
    re.IGNORECASE,
)


def normalized(name: str) -> str:
    return name.replace("\\", "/").lower()


def split_base(name: str):
    match = SPLIT_RE.match(name)
    return match.group(1) if match else None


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
    if norm.endswith((".assets", ".bundle", ".resource")):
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
            if not k.startswith("_") and k not in {
                "object_reader", "assets_file", "assetsfile", "parent",
                "environment", "reader", "file",
            }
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


def pptr_info(ref, data=None):
    if ref is None:
        return None
    file_id = int(getattr(ref, "m_FileID", 0) or 0)
    external_path = ""
    if data is not None and file_id:
        try:
            external_path = data.assets_file.externals[file_id - 1].path
        except (IndexError, AttributeError):
            pass
    return {
        "file_id": file_id,
        "path_id": int(getattr(ref, "m_PathID", 0) or 0),
        "external_path": external_path,
    }


def deref_name(ref):
    if ref is None:
        return ""
    try:
        target = ref.deref_parse_as_object()
        return str(getattr(target, "m_Name", "") or "")
    except Exception:
        return ""


def string_values(value, depth=0):
    if depth > 10:
        return []
    if isinstance(value, str):
        return [value] if value and len(value) <= 10000 else []
    if isinstance(value, dict):
        result = []
        for key, item in value.items():
            result.extend(string_values(key, depth + 1))
            result.extend(string_values(item, depth + 1))
        return result
    if isinstance(value, (list, tuple)):
        result = []
        for item in value:
            result.extend(string_values(item, depth + 1))
        return result
    return []


def normalize_monobehaviour_node(node, unity_version):
    """Use Unity's MonoBehaviour header alignment with generated fields."""
    if node is None:
        return None
    from UnityPy.enums.ClassIDType import ClassIDType
    from UnityPy.helpers.Tpk import get_typetree_node
    from UnityPy.helpers.TypeTreeNode import TypeTreeNode
    from UnityPy.helpers.UnityVersion import UnityVersion

    class_node = get_typetree_node(ClassIDType.MonoBehaviour, unity_version)
    children = list(node.m_Children)
    name_index = next(
        (index for index, child in enumerate(children) if child.m_Name == "m_Name"),
        None,
    )
    class_name_index = next(
        (
            index for index, child in enumerate(class_node.m_Children)
            if child.m_Name == "m_Name"
        ),
        None,
    )
    if name_index is None or class_name_index is None:
        return node
    children = (
        list(class_node.m_Children[: class_name_index + 1])
        + children[name_index + 1 :]
    )
    return TypeTreeNode(
        m_Level=node.m_Level,
        m_Type=node.m_Type,
        m_Name=node.m_Name,
        m_ByteSize=node.m_ByteSize,
        m_Version=node.m_Version,
        m_Children=children,
        m_TypeFlags=node.m_TypeFlags,
        m_VariableCount=node.m_VariableCount,
        m_Index=node.m_Index,
        m_MetaFlag=node.m_MetaFlag,
        m_RefTypeHash=node.m_RefTypeHash,
    )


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


def inspect_unity(
    asset_path: Path, archive_name: str, typetree_generator=None, dependency_path=None
):
    import UnityPy

    result = {
        "asset": archive_name,
        "object_type_counts": {},
        "clips": [],
        "animation_components": [],
        "mono_behaviours": [],
        "mono_scripts": [],
        "game_objects": [],
        "named_objects": [],
        "text_matches": [],
        "errors": [],
    }
    try:
        environment = UnityPy.load(str(asset_path))
        environment.typetree_generator = typetree_generator
        if dependency_path is not None:
            # MonoScript references in scenes point to this external file.
            # Load it as a dependency so it is available for PPtr resolution
            # without adding its objects to this asset's report.
            environment.load_file(
                str(dependency_path),
                name="globalgamemanagers.assets",
                is_dependency=True,
            )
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
            "MonoBehaviour", "MonoScript",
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
        if type_name == "MonoScript" and data is not None:
            result["mono_scripts"].append({
                "asset": archive_name,
                "path_id": obj.path_id,
                "name": name,
                "class_name": str(getattr(data, "m_ClassName", "") or ""),
                "namespace": str(getattr(data, "m_Namespace", "") or ""),
                "assembly": str(getattr(data, "m_AssemblyName", "") or ""),
            })
        if type_name == "MonoBehaviour" and data is not None:
            try:
                serialized = plain(data)
                strings = string_values(serialized)
            except Exception:
                serialized = {}
                strings = []
            script_ref = getattr(data, "m_Script", None)
            game_object_ref = getattr(data, "m_GameObject", None)
            script_name = deref_name(script_ref)
            game_object_name = deref_name(game_object_ref)
            item = {
                "asset": archive_name,
                "path_id": obj.path_id,
                "name": name,
                "script": pptr_info(script_ref, data),
                "script_name": script_name,
                "game_object": pptr_info(game_object_ref, data),
                "game_object_name": game_object_name,
            }
            if (
                EMOTE_RE.search(name)
                or EMOTE_RE.search(script_name)
                or any(EMOTE_RE.search(value) for value in strings)
            ):
                item["strings"] = strings[:100]
                try:
                    if len(json.dumps(serialized)) <= 200000:
                        item["data"] = serialized
                except Exception:
                    pass
            result["mono_behaviours"].append(item)
        if type_name == "GameObject" and data is not None:
            result["game_objects"].append({
                "asset": archive_name,
                "path_id": obj.path_id,
                "name": name,
            })
        if name and NAME_RE.search(name) and type_name not in {"AnimationClip"}:
            result["named_objects"].append({
                "type": type_name,
                "name": name,
                "path_id": obj.path_id,
            })
        if type_name == "TextAsset" and data is not None:
            text = str(getattr(data, "m_Script", "") or "")
            result["text_matches"].append({
                "asset": archive_name,
                "name": name,
                "path_id": obj.path_id,
                "text_length": len(text),
                "matches_emote_terms": bool(NAME_RE.search(text) or EMOTE_RE.search(text) or NAME_RE.search(name)),
                "text_prefix": text[:30000],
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
        "method": "ZIP central-directory, raw-string and Unity object inspection; APK code was not executed",
        "raw_text_matches": [],
    }
    unity_report = {
        "apk": apk_identity,
        "assets": [],
        "errors": [],
        "il2cpp_type_metadata": {"loaded": False},
    }

    with zipfile.ZipFile(apk) as archive, tempfile.TemporaryDirectory(prefix="frl-unity-") as temp:
        temp_path = Path(temp)
        infos = [info for info in archive.infolist() if not info.is_dir()]
        report["entry_count"] = len(infos)
        report["all_entries"] = [
            {"path": info.filename, "size": info.file_size} for info in infos
        ]

        # Some Unity games keep UI strings in native code or resource blobs,
        # where no TextAsset or MonoBehaviour will contain them. Scan the
        # decompressed bytes as well, without executing any APK code.
        raw_match_count = 0
        raw_scan_errors = []
        for info in infos:
            try:
                with archive.open(info) as handle:
                    data = handle.read()
            except (OSError, zipfile.BadZipFile, RuntimeError) as exc:
                raw_scan_errors.append(f"{info.filename}: {type(exc).__name__}: {exc}")
                continue
            for encoding, pattern in (("utf-8", RAW_ASCII_RE), ("utf-16le", RAW_UTF16_RE)):
                for match in pattern.finditer(data):
                    raw_match_count += 1
                    if len(report["raw_text_matches"]) >= 500:
                        continue
                    start = max(0, match.start() - 100)
                    end = min(len(data), match.end() + 200)
                    context = data[start:end].decode(encoding, errors="replace")
                    report["raw_text_matches"].append({
                        "path": info.filename,
                        "offset": match.start(),
                        "encoding": encoding,
                        "term": match.group().decode(encoding, errors="replace"),
                        "context": context[:500],
                    })
        report["raw_text_match_count"] = raw_match_count
        report["raw_scan_errors"] = raw_scan_errors[:20]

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

        # Many Unity files in this APK are stored as .split0/.split1/... parts.
        # Group them before selecting candidates; UnityPy can reassemble them
        # when the parts retain their original filenames on disk.
        split_groups = {}
        split_part_names = set()
        for info in infos:
            base = split_base(info.filename)
            if base and normalized(info.filename).startswith("assets/bin/data/"):
                match = SPLIT_RE.match(info.filename)
                split_groups.setdefault(base, {})[int(match.group(2))] = info
                split_part_names.add(info.filename)
        for base, parts in split_groups.items():
            if 0 not in parts:
                continue
            base_norm = normalized(base)
            base_name = base.replace("\\", "/").rsplit("/", 1)[-1]
            if not (
                base_norm.endswith((".assets", ".bundle", ".resource"))
                or base_name.lower().startswith("level")
                or base_norm.endswith("globalgamemanagers")
            ):
                continue
            ordered_parts = [parts[number] for number in sorted(parts)]
            unity_assets.append({"name": base, "parts": ordered_parts, "split": True})
            asset_entries.append({
                "path": base,
                "size": sum(part.file_size for part in ordered_parts),
                "split_parts": len(ordered_parts),
            })
            if INTERESTING_RE.search(base_norm):
                interesting_entries.append({"path": base, "size": sum(part.file_size for part in ordered_parts)})
            prefix = read_prefix(archive, ordered_parts[0])
            versions.update(match.group().decode("ascii") for match in VERSION_RE.finditer(prefix))

        for info in infos:
            if info.filename in split_part_names:
                continue
            name = info.filename
            norm = normalized(name)
            entry = {"path": name, "size": info.file_size}
            if INTERESTING_RE.search(norm):
                interesting_entries.append(entry)
            conventional_asset = norm.endswith((".assets", ".bundle"))
            prefix = b""
            if conventional_asset or norm.startswith("assets/bin/data/"):
                prefix = read_prefix(archive, info)
                versions.update(match.group().decode("ascii") for match in VERSION_RE.finditer(prefix))
            if conventional_asset:
                asset_entries.append(entry)
            if is_unity_candidate(info, prefix):
                # Hash-named files in this APK are Unity serialized assets too.
                if not conventional_asset:
                    asset_entries.append(entry)
                unity_assets.append({"name": name, "parts": [info], "split": False})
            if norm.endswith("global-metadata.dat"):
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

        typetree_generator = None
        try:
            from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator

            libil2cpp_info = next(
                info for info in infos
                if normalized(info.filename).endswith("libil2cpp.so")
            )
            metadata_info = next(
                info for info in infos
                if normalized(info.filename).endswith("global-metadata.dat")
            )
            with archive.open(libil2cpp_info) as source:
                libil2cpp_bytes = source.read()
            with archive.open(metadata_info) as source:
                metadata_bytes = source.read()
            unity_version = sorted(versions)[-1] if versions else "2022.3.62f3"
            # AssetStudio emits Unity-compatible vector nodes for this APK;
            # the default AssetsTools backend fails while dumping IL2CPP nodes.
            typetree_generator = TypeTreeGenerator(
                unity_version, generator="AssetStudio"
            )
            typetree_generator.load_il2cpp(libil2cpp_bytes, metadata_bytes)
            from UnityPy.helpers import TypeTreeHelper
            from UnityPy.helpers.UnityVersion import UnityVersion

            TypeTreeHelper.read_typetree_boost = None
            original_get_nodes_up = typetree_generator.get_nodes_up
            parsed_unity_version = UnityVersion.from_str(unity_version)

            def get_nodes_up(assembly, fullname):
                return normalize_monobehaviour_node(
                    original_get_nodes_up(assembly, fullname),
                    parsed_unity_version,
                )

            typetree_generator.get_nodes_up = get_nodes_up
            loaded_assemblies = typetree_generator.get_loaded_dll_names()
            unity_report["il2cpp_type_metadata"] = {
                "loaded": True,
                "unity_version": unity_version,
                "backend": "AssetStudio",
                "reader": "pure Python",
                "assembly_count": len(loaded_assemblies),
                "assemblies": loaded_assemblies,
            }
            print(
                f"Loaded IL2CPP type metadata for {unity_version}: "
                f"{len(loaded_assemblies)} assemblies",
                flush=True,
            )
        except Exception as exc:
            unity_report["errors"].append(
                f"IL2CPP type metadata: {type(exc).__name__}: {exc}"
            )
            print(f"Could not load IL2CPP type metadata: {exc}", flush=True)

        # Scenes refer to MonoScripts in globalgamemanagers.assets. UnityPy
        # needs that file in the same environment to generate their fields.
        # Concatenate split parts once and reuse the resulting dependency for
        # every scene instead of copying it into thousands of directories.
        global_dependency_path = None
        global_asset = next(
            (
                asset for asset in unity_assets
                if normalized(asset["name"]).endswith("globalgamemanagers.assets")
            ),
            None,
        )
        if global_asset is not None:
            dependency_dir = temp_path / "global-dependency"
            dependency_dir.mkdir()
            global_dependency_path = dependency_dir / "globalgamemanagers.assets"
            with global_dependency_path.open("wb") as target:
                for part in global_asset["parts"]:
                    with archive.open(part) as source:
                        shutil.copyfileobj(source, target, length=1024 * 1024)
            print(f"Prepared globalgamemanagers dependency: {global_dependency_path}", flush=True)

        for index, asset in enumerate(unity_assets):
            group_dir = temp_path / f"{index:03d}"
            group_dir.mkdir(parents=True)
            base_name = asset["name"].replace("\\", "/").rsplit("/", 1)[-1]
            try:
                if asset["split"]:
                    for part in asset["parts"]:
                        part_name = part.filename.replace("\\", "/").rsplit("/", 1)[-1]
                        with archive.open(part) as source, (group_dir / part_name).open("wb") as target:
                            shutil.copyfileobj(source, target, length=1024 * 1024)
                    destination = group_dir / f"{base_name}.split0"
                else:
                    destination = group_dir / base_name
                    info = asset["parts"][0]
                    with archive.open(info) as source, destination.open("wb") as target:
                        shutil.copyfileobj(source, target, length=1024 * 1024)
                dependency_path = (
                    global_dependency_path
                    if global_dependency_path is not None
                    and not normalized(asset["name"]).endswith("globalgamemanagers.assets")
                    else None
                )
                finding = inspect_unity(
                    destination,
                    asset["name"],
                    typetree_generator=typetree_generator,
                    dependency_path=dependency_path,
                )
                if len(finding["errors"]) > 20:
                    finding["error_count"] = len(finding["errors"])
                    finding["errors"] = finding["errors"][:20]
                unity_report["assets"].append(finding)
                print(f"Inspected {asset['name']}: {len(finding['clips'])} clips", flush=True)
            except Exception as exc:
                unity_report["errors"].append(
                    f"{asset['name']}: {type(exc).__name__}: {exc}"
                )

        external_paths = sorted({
            ref.get("external_path", "")
            for asset in unity_report["assets"]
            for component in asset["animation_components"]
            for ref in component["references"]
            if ref.get("external_path")
        })
        available_assets = {}
        for info in infos:
            base = split_base(info.filename) or info.filename
            base_norm = normalized(base)
            available_assets.setdefault(base_norm, base)
            available_assets.setdefault(base_norm.rsplit("/", 1)[-1], base)
        report["animation_external_files"] = []
        for external_path in external_paths:
            external_norm = normalized(external_path)
            external_base = external_norm.rsplit("/", 1)[-1]
            matches = sorted({
                base for key, base in available_assets.items()
                if key == external_norm
                or key.endswith("/" + external_norm)
                or key.rsplit("/", 1)[-1] == external_base
            })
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
