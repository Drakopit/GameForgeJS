// Shared environment state (WebGL3DRenderer binds it once per pass from the scene's Environment;
// without one: time from the renderer's clock, no sun, no wind). Include it in ShaderMaterials
// that follow the time of day or the wind (foliage, water, clouds).
uniform float uEnvTime;          // seconds, the environment's clock
uniform float uEnvDayPhase;      // 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset
uniform vec3 uEnvSunDirection;   // direction the sunlight travels (like DirectionalLight.direction)
uniform vec3 uEnvSunColor;       // sun colour times intensity
uniform vec4 uEnvWind;           // xyz: direction * strength, w: gust strength
