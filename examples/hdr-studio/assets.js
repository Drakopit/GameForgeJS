/** Decode the Radiance RGBE scanline layout used by the studio environment. */
export function decodeRadiance(bytes) {
    let offset = 0;
    function line() {
        const start = offset;
        while (offset < bytes.length && bytes[offset] !== 10) offset++;
        if (offset === bytes.length) throw new Error("Truncated HDR header");
        return new TextDecoder().decode(bytes.subarray(start, offset++)).trim();
    }
    let header = line();
    if (!header.startsWith("#?")) throw new Error("Invalid HDR signature");
    let format = false;
    while ((header = line())) format ||= header === "FORMAT=32-bit_rle_rgbe";
    const shape = /^-Y (\d+) \+X (\d+)$/.exec(line());
    if (!format || !shape) throw new Error("Unsupported HDR format or orientation");
    const [, heightText, widthText] = shape;
    const width = Number(widthText), height = Number(heightText);
    if (width < 8 || width > 8192 || height < 1 || height > 4096) throw new Error("Unsupported HDR size");
    const pixels = new Float32Array(width * height * 4);
    const scan = new Uint8Array(width * 4);
    for (let y = 0; y < height; y++) {
        if (bytes[offset++] !== 2 || bytes[offset++] !== 2 ||
            ((bytes[offset++] << 8) | bytes[offset++]) !== width) throw new Error("Invalid HDR scanline");
        for (let c = 0; c < 4; c++) {
            let x = 0;
            while (x < width) {
                const code = bytes[offset++];
                const count = code > 128 ? code - 128 : code;
                if (!count || count > width - x || offset + (code > 128 ? 1 : count) > bytes.length) {
                    throw new Error("Invalid HDR run");
                }
                if (code > 128) scan.fill(bytes[offset++], c * width + x, c * width + x + count);
                else {
                    scan.set(bytes.subarray(offset, offset + count), c * width + x);
                    offset += count;
                }
                x += count;
            }
        }
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const exponent = scan[3 * width + x];
            const scale = exponent ? 2 ** (exponent - 136) : 0;
            for (let c = 0; c < 3; c++) pixels[i + c] = scan[c * width + x] * scale;
            pixels[i + 3] = 1;
        }
    }
    return { width, height, pixels };
}

// Shared linear HDR mip chain. Rough reflections use these levels as an approximation.
function downsample({ width, height, pixels }) {
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
    const next = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            const index = (Math.min(height - 1, 2 * y + dy) * width + Math.min(width - 1, 2 * x + dx)) * 4;
            for (let c = 0; c < 4; c++) next[(y * w + x) * 4 + c] += pixels[index + c] * 0.25;
        }
    }
    return { width: w, height: h, pixels: next };
}

function toHalf(value) {
    const x = Math.min(65504, Math.max(0, value));
    if (x < 2 ** -14) return Math.round(x * 2 ** 24);
    const e = Math.floor(Math.log2(x));
    return ((e + 15) << 10) + Math.round((x / (2 ** e) - 1) * 1024);
}

export function environmentLevels(hdr) {
    const levels = [];
    for (let image = hdr; ; image = downsample(image)) {
        levels.push({
            width: image.width,
            height: image.height,
            data: Uint16Array.from(image.pixels, toHalf),
        });
        if (image.width === 1 && image.height === 1) return levels;
    }
}

export async function loadAssets() {
    const fetchAsset = async name => {
        const address = new URL(`assets/${name}`, import.meta.url);
        try {
            const response = await fetch(address, { cache: "no-store" });
            if (!response.ok) throw new Error(`HTTP ${response.status}. Run fetch-assets.ps1.`);
            return await response.arrayBuffer();
        } catch (error) {
            throw new Error(`${name}: ${error.message}`);
        }
    };
    const loadMap = async name => createImageBitmap(new Blob([await fetchAsset(name)], { type: "image/jpeg" }), {
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
    });
    const [albedo, normal, arm, hdrData] = await Promise.all([
        loadMap("albedo.jpg"), loadMap("normal.jpg"), loadMap("arm.jpg"), fetchAsset("studio.hdr"),
    ]);
    for (const bitmap of [albedo, normal, arm]) {
        if (bitmap.width !== 4096 || bitmap.height !== 4096) throw new Error("O benchmark exige mapas de 4096 × 4096.");
    }
    return { maps: [albedo, normal, arm], levels: environmentLevels(decodeRadiance(new Uint8Array(hdrData))) };
}
