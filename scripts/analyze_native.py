#!/usr/bin/env python3
"""Find ARM64 instructions that reference selected strings in an ELF library.

This is a static inspection tool. It does not load or execute the library.
The input is normally lib/arm64-v8a/libmain.so extracted from the FRL APK.
"""

import json
import re
import struct
import sys
from pathlib import Path

from capstone import Cs, CsError, CS_ARCH_ARM64, CS_MODE_ARM
from capstone.arm64 import (
    ARM64_OP_IMM,
    ARM64_OP_REG,
    ARM64_OP_MEM,
)
from elftools.elf.elffile import ELFFile
from elftools.elf.sections import Section


TARGET_RE = re.compile(
    r"emote|driveranimation|animation|animator|\.frlw|frlwlk01|frlcfg01|frlcam01|"
    r"frl_replays|stig_no1|armature|laugh|twerk|gangnam|clap|wave|"
    r"handstand|footwork|backflip|running man|arm wave|head spin|flair",
    re.IGNORECASE,
)
EXACT_TARGET_RE = re.compile(r"^(?:WALK|RUN|IDLE|JUMP|FRL JUMP)$", re.IGNORECASE)
MAGIC_VALUES = [b"FRLW", b"LK01", b"FRLC", b"CFG0", b"FRLA", b"CAM0"]


def virtual_address_candidates(elf, offset):
    """Return possible VA mappings, including overlapping ELF sections.

    IL2CPP libraries can contain SHT_NOBITS padding whose file offset overlaps
    the following data section.  Segment mappings are preferred, while section
    mappings are retained as candidates for diagnostics.
    """
    candidates = []
    for segment in elf.iter_segments():
        if segment["p_type"] != "PT_LOAD" or not segment["p_filesz"]:
            continue
        start = segment["p_offset"]
        end = start + segment["p_filesz"]
        if start <= offset < end:
            candidates.append({
                "source": "segment",
                "address": segment["p_vaddr"] + offset - start,
            })
    for section in elf.iter_sections():
        if not isinstance(section, Section) or section["sh_type"] == "SHT_NOBITS":
            continue
        if not section["sh_flags"] & 0x2 or not section["sh_size"]:
            continue
        start = section["sh_offset"]
        end = start + section["sh_size"]
        if start <= offset < end:
            candidates.append({
                "source": section.name,
                "address": section["sh_addr"] + offset - start,
            })
    return candidates


def offset_to_virtual(elf, offset):
    candidates = virtual_address_candidates(elf, offset)
    return candidates[0]["address"] if candidates else None


def read_strings(path):
    result = []
    pattern = re.compile(r"^\s*([0-9a-fA-F]+)\s+(.*)$")
    for line in path.read_text(errors="replace").splitlines():
        match = pattern.match(line)
        if not match:
            continue
        offset = int(match.group(1), 16)
        text = match.group(2)
        if TARGET_RE.search(text) or EXACT_TARGET_RE.fullmatch(text.strip()):
            result.append({"file_offset": offset, "text": text})
    return result


def instruction_dict(insn):
    return {
        "address": insn.address,
        "bytes": insn.bytes.hex(),
        "mnemonic": insn.mnemonic,
        "operands": insn.op_str,
    }


def immediate_operands(insn):
    return [op for op in insn.operands if op.type == ARM64_OP_IMM]


def register_operand(insn, index):
    if index >= len(insn.operands):
        return None
    op = insn.operands[index]
    return op.reg if op.type == ARM64_OP_REG else None


def analyze(library_path, strings_path):
    strings = read_strings(strings_path)
    with library_path.open("rb") as handle:
        elf = ELFFile(handle)
        for string in strings:
            candidates = virtual_address_candidates(elf, string["file_offset"])
            string["virtual_address_candidates"] = candidates
            string["virtual_address"] = candidates[0]["address"] if candidates else None
        string_by_address = {
            string["virtual_address"]: string
            for string in strings
            if string["virtual_address"] is not None
        }
        target_by_address = {}
        for string in strings:
            for candidate in string["virtual_address_candidates"]:
                names = target_by_address.setdefault(candidate["address"], [])
                if string["text"] not in names:
                    names.append(string["text"])
        sections = [
            {
                "name": section.name,
                "type": section["sh_type"],
                "address": section["sh_addr"],
                "offset": section["sh_offset"],
                "size": section["sh_size"],
                "flags": section["sh_flags"],
            }
            for section in elf.iter_sections()
            if section["sh_flags"] & 0x2 and section["sh_size"]
        ]
        text_section = elf.get_section_by_name(".text")
        if text_section is None:
            raise ValueError("ELF has no .text section")
        text_address = text_section["sh_addr"]
        text_data = text_section.data()

        # IL2CPP often keeps string literals in pointer tables rather than
        # referring to them from instructions.  Scan file-backed, non-executable
        # sections for 64-bit pointers to any selected string.  Four-byte steps
        # also catch packed tables; eight-byte-aligned pointers are included.
        pointer_references = []
        relocation_references = []
        relocation_records = []
        magic_references = []
        data_blobs = []
        data_rel_ro_hex = None
        for section in elf.iter_sections():
            if not isinstance(section, Section):
                continue
            if section["sh_type"] == "SHT_NOBITS" or not section["sh_flags"] & 0x2:
                continue
            data = section.data()
            if not data:
                continue
            is_relocation = section["sh_type"] in {"SHT_RELA", "SHT_REL"}
            if section.name == ".data.rel.ro":
                data_rel_ro_hex = data.hex()
            if not is_relocation and not section["sh_flags"] & 0x4:
                for relative in range(0, len(data) - 7, 4):
                    value = struct.unpack_from("<Q", data, relative)[0]
                    names = target_by_address.get(value)
                    if not names:
                        continue
                    pointer_references.append({
                        "section": section.name,
                        "file_offset": section["sh_offset"] + relative,
                        "address": section["sh_addr"] + relative,
                        "target": value,
                        "strings": names,
                    })
            if is_relocation:
                for relocation in section.iter_relocations():
                    record = dict(relocation.entry)
                    record["section"] = section.name
                    relocation_records.append(record)
                    addend = relocation.entry.get("r_addend", 0)
                    names = target_by_address.get(addend)
                    if not names:
                        continue
                    relocation_references.append({
                        "section": section.name,
                        "location": relocation["r_offset"],
                        "addend": addend,
                        "strings": names,
                    })
            if not is_relocation:
                for magic in MAGIC_VALUES:
                    start = 0
                    while True:
                        relative = data.find(magic, start)
                        if relative < 0:
                            break
                        magic_references.append({
                            "section": section.name,
                            "file_offset": section["sh_offset"] + relative,
                            "address": section["sh_addr"] + relative,
                            "magic": magic.decode("ascii"),
                            "context": data[max(0, relative - 16):relative + 32].decode(
                                "ascii", "backslashreplace"
                            ),
                        })
                        start = relative + 1
                for magic in (b"FRLCFG01", b"FRLCAM01", b"FRLWLK01"):
                    relative = data.find(magic)
                    if relative < 0:
                        continue
                    blob = data[relative:relative + 256]
                    data_blobs.append({
                        "section": section.name,
                        "file_offset": section["sh_offset"] + relative,
                        "address": section["sh_addr"] + relative,
                        "magic": magic.decode("ascii"),
                        "hex": blob.hex(),
                    })

    md = Cs(CS_ARCH_ARM64, CS_MODE_ARM)
    md.detail = True
    md.skipdata = True
    instructions = list(md.disasm(text_data, text_address))
    by_address = {insn.address: index for index, insn in enumerate(instructions)}
    pending_pages = {}
    references = []
    constant_references = []

    def add_reference(index, target, kind):
        string = string_by_address.get(target)
        if string is None:
            return
        references.append({
            "instruction_index": index,
            "address": instructions[index].address,
            "instruction": instruction_dict(instructions[index]),
            "target": target,
            "string": string["text"],
            "kind": kind,
        })

    for index, insn in enumerate(instructions):
        mnemonic = insn.mnemonic
        try:
            operands = insn.operands
        except CsError:
            # SKIPDATA instructions are data, not decodable ARM64 instructions.
            continue
        if mnemonic == "adrp" and len(operands) >= 2 and operands[1].type == ARM64_OP_IMM:
            destination = operands[0].reg
            immediate = operands[1].imm
            # Capstone versions differ on whether ADRP's immediate is already
            # absolute or page-relative. Retain both candidates.
            pending_pages[destination] = [
                immediate,
                (insn.address & ~0xFFF) + immediate,
            ]
            continue
        if mnemonic == "adr" and len(operands) >= 2 and operands[1].type == ARM64_OP_IMM:
            for target in (operands[1].imm, insn.address + operands[1].imm):
                add_reference(index, target, "adr")
            continue
        if mnemonic in {"add", "sub"} and len(operands) >= 3:
            base = register_operand(insn, 1)
            immediate = operands[2]
            if base in pending_pages and immediate.type == ARM64_OP_IMM:
                for page in pending_pages[base]:
                    target = page + immediate.imm if mnemonic == "add" else page - immediate.imm
                    add_reference(index, target, mnemonic)
            continue
        if mnemonic == "ldr" and len(operands) >= 2:
            memory = operands[1]
            if memory.type == ARM64_OP_MEM:
                base = memory.mem.base
                displacement = memory.mem.disp
                if base in pending_pages:
                    for page in pending_pages[base]:
                        add_reference(index, page + displacement, "ldr")
            continue
        if mnemonic.startswith("mov"):
            for operand in immediate_operands(insn):
                value = operand.imm & 0xFFFFFFFFFFFFFFFF
                packed = struct.pack("<Q", value)
                if any(magic in packed for magic in MAGIC_VALUES):
                    constant_references.append({
                        "address": insn.address,
                        "instruction": instruction_dict(insn),
                        "value": value,
                    })
        if any(magic in insn.bytes for magic in MAGIC_VALUES):
            constant_references.append({
                "address": insn.address,
                "instruction": instruction_dict(insn),
                "value": None,
            })

    # Keep contexts bounded while preserving enough instructions to identify
    # the called functions and any nearby file-format constants.
    grouped = {}
    for reference in references:
        target_string = reference["string"]
        group = grouped.setdefault(target_string, {"string": target_string, "references": []})
        if len(group["references"]) >= 80:
            continue
        index = reference["instruction_index"]
        start = max(0, index - 35)
        end = min(len(instructions), index + 75)
        group["references"].append({
            "address": reference["address"],
            "target": reference["target"],
            "kind": reference["kind"],
            "context": [instruction_dict(item) for item in instructions[start:end]],
        })

    return {
        "library": library_path.name,
        "sections": sections,
        "text_address": text_address,
        "instruction_count": len(instructions),
        "target_strings": strings,
        "reference_count": len(references),
        "references_by_string": grouped,
        "constant_references": constant_references[:500],
        "pointer_reference_count": len(pointer_references),
        "pointer_references": pointer_references,
        "relocation_reference_count": len(relocation_references),
        "relocation_references": relocation_references,
        "relocation_record_count": len(relocation_records),
        "relocation_records": relocation_records,
        "data_rel_ro_hex": data_rel_ro_hex,
        "data_blobs": data_blobs,
        "magic_reference_count": len(magic_references),
        "magic_references": magic_references,
    }


def main():
    if len(sys.argv) != 4:
        print("usage: analyze_native.py libmain.so libmain.strings.txt output.json", file=sys.stderr)
        return 2
    library = Path(sys.argv[1])
    strings = Path(sys.argv[2])
    output = Path(sys.argv[3])
    result = analyze(library, strings)
    output.write_text(json.dumps(result, indent=2) + "\n")
    print(f"Wrote {output}: {result['reference_count']} string references")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
