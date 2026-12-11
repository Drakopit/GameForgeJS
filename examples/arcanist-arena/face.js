// Bind-pose regions in the coordinate system of the pinned Highland GLB.
const eyes = [[-0.149, 1.716, 0.112, 0.100], [0.131, 1.727, 0.112, 0.100]];
const lips = [-0.029, 1.545, 0.135, 0.074];

export const clamp = (n, min = 0, max = 1) => Math.max(min, Math.min(max, n));
export function smooth(start, end, value) {
    const x = clamp((value - start) / (end - start));
    return x * x * (3 - 2 * x);
}

function mask(x, y, [cx, cy, rx, ry]) {
    return 1 - smooth(0.54, 1, Math.hypot((x - cx) / rx, (y - cy) / ry));
}

// Cache sparse expression deltas once. These deltas go into the skinning input,
// so the shadow and color passes see the same deformed face and the source GLB stays untouched.
export function bindFace(deformers) {
    const channels = [];
    for (const deformer of deformers) {
        const entries = [];
        const { positions } = deformer;
        for (let i = 0; i < positions.length; i += 3) {
            const [x, y, z] = positions.subarray(i, i + 3);
            // Use the same spatial mask on every material split to keep seams together.
            const front = smooth(0.265, 0.302, z);
            if (!front) continue;
            const nextEye = x < 0 ? eyes[0] : eyes[1];
            const eyelid = mask(x, y, nextEye) * front;
            const brow = mask(x, y, [nextEye[0], nextEye[1] + 0.068, 0.130, 0.042]) * front;
            const lip = mask(x, y, lips) * front;
            if (eyelid + brow + lip <= 0) continue;
            entries.push({
                i, x, y, z,
                blinkY: (nextEye[1] - y) * 0.96 * eyelid,
                browY: 0.021 * brow,
                smileX: (x - lips[0]) * 0.24 * lip,
                smileY: (0.057 * clamp(Math.abs(x - lips[0]) / 0.11) - 0.021) * lip,
                smileZ: 0.018 * lip,
            });
        }
        channels.push({ positions, entries });
    }
    const count = channels.reduce((sum, channel) => sum + channel.entries.length, 0);
    if (count < 12) throw new Error("As regiões faciais não correspondem ao GLB fixado.");

    return {
        count,
        apply({ blink, brow, smile }) {
            for (const { positions, entries } of channels) {
                for (const entry of entries) {
                    const { i, x, y, z } = entry;
                    positions[i] = x + smile * entry.smileX;
                    positions[i + 1] = y + blink * entry.blinkY + brow * entry.browY + smile * entry.smileY;
                    positions[i + 2] = z + smile * entry.smileZ;
                }
            }
        },
    };
}
