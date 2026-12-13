// @ts-check

/**
 * H6 FXAA: a port of Timothy Lottes' FXAA 3.11 "quality" path (PC, 12 search steps with the
 * preset-39 step lengths), run once over the finished display-referred frame: after the output
 * transform, the `post` shader and colour grading, as the last pass to the canvas.
 *
 * Luma is computed from the encoded RGB (Rec. 601 weights), so the input must be the LDR frame,
 * never scene-linear HDR. `subpix` 0.75, `edgeThreshold` 0.166 and `edgeThresholdMin` 0.0833 are
 * the 3.11 defaults ("default quality").
 */

/** FXAA 3.11 tuning: sub-pixel removal, local contrast threshold, darkness threshold. */
export const FXAA_DEFAULTS = Object.freeze({ subpix: 0.75, edgeThreshold: 0.166, edgeThresholdMin: 0.0833 });

/** The FXAA fragment (reads `uSource` with linear filtering; `uTexel` is 1 / its size; `uFxaa` = subpix, edgeThreshold, edgeThresholdMin). */
export const FXAA_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform vec3 uFxaa;
out vec4 outColor;
const float GF_FXAA_STEP[12] = float[12](1.0, 1.0, 1.0, 1.0, 1.0, 1.5, 2.0, 2.0, 2.0, 2.0, 4.0, 8.0);
float gfLuma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float gfLumaAt(vec2 p) { return gfLuma(textureLod(uSource, p, 0.0).rgb); }
void main() {
    vec2 posM = vUv;
    vec4 rgbM = textureLod(uSource, posM, 0.0);
    float lumaM = gfLuma(rgbM.rgb);
    float lumaS = gfLumaAt(posM + vec2(0.0, uTexel.y));
    float lumaE = gfLumaAt(posM + vec2(uTexel.x, 0.0));
    float lumaN = gfLumaAt(posM - vec2(0.0, uTexel.y));
    float lumaW = gfLumaAt(posM - vec2(uTexel.x, 0.0));
    float rangeMax = max(max(lumaN, lumaW), max(lumaE, max(lumaS, lumaM)));
    float rangeMin = min(min(lumaN, lumaW), min(lumaE, min(lumaS, lumaM)));
    float range = rangeMax - rangeMin;
    if (range < max(uFxaa.z, rangeMax * uFxaa.y)) { outColor = rgbM; return; }

    float lumaNW = gfLumaAt(posM - uTexel);
    float lumaSE = gfLumaAt(posM + uTexel);
    float lumaNE = gfLumaAt(posM + vec2(uTexel.x, -uTexel.y));
    float lumaSW = gfLumaAt(posM + vec2(-uTexel.x, uTexel.y));
    float lumaNS = lumaN + lumaS, lumaWE = lumaW + lumaE;
    float edgeHorz1 = -2.0 * lumaM + lumaNS, edgeVert1 = -2.0 * lumaM + lumaWE;
    float lumaNESE = lumaNE + lumaSE, lumaNWNE = lumaNW + lumaNE;
    float edgeHorz2 = -2.0 * lumaE + lumaNESE, edgeVert2 = -2.0 * lumaN + lumaNWNE;
    float lumaNWSW = lumaNW + lumaSW, lumaSWSE = lumaSW + lumaSE;
    float edgeHorz3 = -2.0 * lumaW + lumaNWSW, edgeVert3 = -2.0 * lumaS + lumaSWSE;
    float edgeHorz = abs(edgeHorz3) + abs(edgeHorz1) * 2.0 + abs(edgeHorz2);
    float edgeVert = abs(edgeVert3) + abs(edgeVert1) * 2.0 + abs(edgeVert2);
    bool horzSpan = edgeHorz >= edgeVert;
    float lengthSign = horzSpan ? uTexel.y : uTexel.x;
    float subpixA = (lumaNS + lumaWE) * 2.0 + lumaNWSW + lumaNESE;
    if (!horzSpan) { lumaN = lumaW; lumaS = lumaE; }
    float subpixB = subpixA * (1.0 / 12.0) - lumaM;
    float gradientN = lumaN - lumaM, gradientS = lumaS - lumaM;
    float lumaNN = lumaN + lumaM, lumaSS = lumaS + lumaM;
    bool pairN = abs(gradientN) >= abs(gradientS);
    float gradient = max(abs(gradientN), abs(gradientS));
    if (pairN) lengthSign = -lengthSign;
    float subpixC = clamp(abs(subpixB) / range, 0.0, 1.0);

    vec2 posB = posM;
    vec2 offNP = horzSpan ? vec2(uTexel.x, 0.0) : vec2(0.0, uTexel.y);
    if (horzSpan) posB.y += lengthSign * 0.5; else posB.x += lengthSign * 0.5;
    vec2 posN = posB - offNP * GF_FXAA_STEP[0];
    vec2 posP = posB + offNP * GF_FXAA_STEP[0];
    float subpixD = -2.0 * subpixC + 3.0;
    float subpixE = subpixC * subpixC;
    if (!pairN) lumaNN = lumaSS;
    float gradientScaled = gradient * 0.25;
    float lumaMM = lumaM - lumaNN * 0.5;
    float subpixF = subpixD * subpixE;
    bool lumaMLTZero = lumaMM < 0.0;
    float lumaEndN = gfLumaAt(posN) - lumaNN * 0.5;
    float lumaEndP = gfLumaAt(posP) - lumaNN * 0.5;
    bool doneN = abs(lumaEndN) >= gradientScaled;
    bool doneP = abs(lumaEndP) >= gradientScaled;
    if (!doneN) posN -= offNP * GF_FXAA_STEP[1];
    if (!doneP) posP += offNP * GF_FXAA_STEP[1];
    for (int i = 2; i < 12; i++) {
        if (doneN && doneP) break;
        if (!doneN) lumaEndN = gfLumaAt(posN) - lumaNN * 0.5;
        if (!doneP) lumaEndP = gfLumaAt(posP) - lumaNN * 0.5;
        doneN = abs(lumaEndN) >= gradientScaled;
        doneP = abs(lumaEndP) >= gradientScaled;
        if (!doneN) posN -= offNP * GF_FXAA_STEP[i];
        if (!doneP) posP += offNP * GF_FXAA_STEP[i];
    }

    float dstN = horzSpan ? posM.x - posN.x : posM.y - posN.y;
    float dstP = horzSpan ? posP.x - posM.x : posP.y - posM.y;
    bool goodSpanN = (lumaEndN < 0.0) != lumaMLTZero;
    bool goodSpanP = (lumaEndP < 0.0) != lumaMLTZero;
    float spanLength = dstP + dstN;
    bool directionN = dstN < dstP;
    float dst = min(dstN, dstP);
    bool goodSpan = directionN ? goodSpanN : goodSpanP;
    float subpixG = subpixF * subpixF;
    float pixelOffset = 0.5 - dst / spanLength;
    float subpixH = subpixG * uFxaa.x;
    float pixelOffsetSubpix = max(goodSpan ? pixelOffset : 0.0, subpixH);
    if (horzSpan) posM.y += pixelOffsetSubpix * lengthSign; else posM.x += pixelOffsetSubpix * lengthSign;
    outColor = vec4(textureLod(uSource, posM, 0.0).rgb, rgbM.a);
}`;
