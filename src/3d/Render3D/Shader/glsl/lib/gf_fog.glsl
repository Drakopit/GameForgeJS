// Scene fog, shared by every lit and unlit program (WebGL3DRenderer binds it once per pass).
// uFogMode: 0 linear (uFogNear..uFogFar, the default), 1 exponential, 2 exponential squared
// (uFogDensity, starting at uFogNear). uFogHeight (density, base height, falloff) adds height
// fog that thickens below `base`; density 0 turns it off. With mode 0 and no height fog the
// result is the linear fog of earlier versions.
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform int uFogMode;
uniform float uFogDensity;
uniform vec3 uFogHeight;

// Distance fog amount (0 = clear, 1 = fully fogged).
float gfFogAmount(float distanceToCamera) {
    if (uFogMode == 1) return 1.0 - exp(-uFogDensity * max(distanceToCamera - uFogNear, 0.0));
    if (uFogMode == 2) {
        float d = uFogDensity * max(distanceToCamera - uFogNear, 0.0);
        return 1.0 - exp(-d * d);
    }
    return uFogFar > uFogNear ? clamp((distanceToCamera - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0) : 0.0;
}

// Height fog amount along the view ray: density * exp(-falloff * (y - base)), integrated.
float gfHeightFogAmount(vec3 worldPosition, vec3 cameraPosition) {
    if (uFogHeight.x <= 0.0) return 0.0;
    float falloff = max(uFogHeight.z, 0.0001);
    float distanceToCamera = length(worldPosition - cameraPosition);
    float rise = worldPosition.y - cameraPosition.y;
    float startDensity = uFogHeight.x * exp(-falloff * (cameraPosition.y - uFogHeight.y));
    float k = falloff * rise;
    float integral = startDensity * distanceToCamera * (abs(k) > 0.0001 ? (1.0 - exp(-k)) / k : 1.0);
    return clamp(1.0 - exp(-max(integral, 0.0)), 0.0, 1.0);
}

// Distance fog only (kept for shaders written against the original library).
vec3 applyFog(vec3 color, float distanceToCamera) {
    return mix(color, uFogColor, gfFogAmount(distanceToCamera));
}

// Distance and height fog of a surface point seen from the camera.
vec3 gfFog(vec3 color, vec3 worldPosition, vec3 cameraPosition) {
    float distanceFog = gfFogAmount(length(cameraPosition - worldPosition));
    float heightFog = gfHeightFogAmount(worldPosition, cameraPosition);
    float amount = heightFog > 0.0 ? 1.0 - (1.0 - distanceFog) * (1.0 - heightFog) : distanceFog;
    return mix(color, uFogColor, amount);
}
