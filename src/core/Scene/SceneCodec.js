import { BinaryReader } from "../Binary/Binary.js";

export const Encoding = Object.freeze({ Raw: 0, Packed: 1, Dictionary: 2 });
export const Compression = Object.freeze({ None: 0, LZ: 1 });
export const MAX_DICTIONARY = 65536;

function check(ok, message) {
    if (!ok) throw new RangeError(message);
}

// Canonical unsigned LEB128, at most five bytes for a u32.
function integer(input) {
    let value = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
        const byte = input.ReadUInt8();
        check(shift < 28 || byte <= 15, "Varint overflow");
        value += (byte & 127) * 2 ** shift;
        if (!(byte & 128)) {
            check(!shift || byte !== 0, "Non-canonical varint");
            return value;
        }
    }
    throw new RangeError("Invalid varint");
}

function expandLZ(input, output) {
    let at = 0;
    while (input.remaining) {
        const tag = input.ReadUInt8();
        const size = tag < 128 ? tag + 1 : tag - 128 + 3;
        check(at + size <= output.length, "LZ output overflow");
        if (tag < 128) output.set(input.ReadBytes(size), at);
        else {
            const distance = integer(input);
            check(distance > 0 && distance <= at, "Invalid LZ distance");
            // Runs may overlap the bytes currently being written.
            for (let i = at; i < at + size; i++) output[i] = output[i - distance];
        }
        at += size;
    }
    check(at === output.length, "Truncated LZ output");
}

function expandRecords(input, output, entry, sparse) {
    const dictionary = [];
    if (entry.encoding === Encoding.Dictionary) {
        const count = integer(input);
        check(count > 0 && count <= Math.min(entry.records, MAX_DICTIONARY), "Invalid dictionary count");
        for (let i = 0; i < count; i++) {
            const length = integer(input);
            check(length > 0, "Empty dictionary value");
            dictionary.push(input.ReadBytes(length));
        }
    }
    const view = new DataView(output.buffer);
    let at = 0, next = 0, remaining = entry.records;
    while (remaining) {
        let run = 1, value;
        if (dictionary.length) {
            run = integer(input);
            check(run > 0 && run <= remaining, "Invalid dictionary run");
            value = dictionary[integer(input)];
            check(value, "Invalid dictionary index");
        }
        if (sparse) {
            next += integer(input);
            check(next + run <= 0x100000000, "Sparse index overflow");
        }
        if (!dictionary.length) value = input.ReadBytes(integer(input));
        const stride = (sparse ? 8 : 4) + value.length;
        check(value.length && run <= Math.floor((output.length - at) / stride), "Invalid record extent");
        for (let i = 0; i < run; i++) {
            if (sparse) {
                view.setUint32(at, next++, true);
                at += 4;
            }
            view.setUint32(at, value.length, true);
            output.set(value, at + 4);
            at += 4 + value.length;
        }
        remaining -= run;
    }
    check(!input.remaining && at === output.length, "Unexpected record extent");
}

/** Restore one validated GFSC block to the v1 record layout within its declared budget. */
export function DecodeBlock(bytes, entry, sparse) {
    if (entry.encoding === Encoding.Raw && entry.compression === Compression.None) return bytes;
    const input = new BinaryReader(bytes);
    const output = new Uint8Array(entry.decoded);
    if (entry.compression === Compression.LZ) expandLZ(input, output);
    else expandRecords(input, output, entry, sparse);
    return output;
}
