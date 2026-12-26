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

from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
from capstone.arm64 import (
    ARM64_OP_IMM,
    ARM64_OP_REG,
    ARM64_OP_MEM,
)
from elftools.elf.elffile import ELFFile
from elftools.elf.sections import Section


TARGET_RE = re.compile(
    r"emote|driveranimation|animation|animator|\.frlw|frlwlk01|frlcfg01|"
    r"frl_replays|stig_no1|armature|laugh|twerk|gangnam|clap|wave|"
    r"handstand|footwork|backflip|running man|arm wave|head spin|flair",
    re.IGNORECASE,
)
MAGIC_VALUES = [b"FRLW", b"LK01", b"FRLC", b"CFG0", b"FRLA", b"CAM0"]


def section_for_offset(elf, offset):
    for section in elf.iter_sections():
        if not isinstance(section, Section):
            continue
        start = section["sh_offset"]
        end = start + section["sh_size"]
        if start <= offset < end and section["sh_flags"] & 0x2:
            return section
    return None


def offset_to_virtual(elf, offset):
    section = section_for_offset(elf, offset)
    if section is not None:
        return section["sh_addr"] + offset - section["sh_offset"]
    for segment in elf.iter_segments():
        if segment["p_type"] != "PT_LOAD":
            continue
        start = segment["p_offset"]
        end = start + segment["p_filesz"]
        if start <= offset < end:
            return segment["p_vaddr"] + offset - start
    return None


def read_strings(path):
    result = []
    pattern = re.compile(r"^\s*([0-9a-fA-F]+)\s+(.*)$")
    for line in path.read_text(errors="replace").splitlines():
        match = pattern.match(line)
        if not match:
            continue
        offset = int(match.group(1), 16)
        text = match.group(2)
        if TARGET_RE.search(text):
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
            string["virtual_address"] = offset_to_virtual(elf, string["file_offset"])
        string_by_address = {
            string["virtual_address"]: string
            for string in strings
            if string["virtual_address"] is not None
        }
        sections = [
            {
                "name": section.name,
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
        operands = insn.operands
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
