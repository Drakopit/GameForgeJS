/** Canonical defaults. Config.Defaults() returns a fresh mutable copy for each game. */
export const CONFIG_DEFAULTS = Object.freeze({
    project: Object.freeze({ name: "GameForgeJS", version: "1.0.0", author: "" }),
    window: Object.freeze({ title: "GameForgeJS", backgroundColor: "#000000", resizable: true, cursor: "default" }),
    screen: Object.freeze({ width: 640, height: 480, fullScreen: false, pixelArt: true, antialiasing: false, orientation: "landscape" }),
    // Fixed steps (FixedStepClock): seconds per step, longest frame counted (s), most steps per frame,
    // and the wall time (ms) the steps of one frame may use before the rest are dropped (0: no limit).
    time: Object.freeze({ fixedStep: 1 / 60, maxDeltaTime: 0.25, maxFixedSteps: 8, fixedStepBudgetMs: 16 }),
    physics: Object.freeze({ enabled: true, gravity: Object.freeze({ x: 0, y: 9.8 }), debug: false }),
    network: Object.freeze({ serverUrl: "ws://localhost:3000", autoConnect: false, syncRate: 60 }),
    audio: Object.freeze({ masterVolume: 0.8, muteOnFocusLoss: true }),
    assets: Object.freeze({ basePath: "./assets/", preload: Object.freeze([]) }),
    // stats: show the "Stats for Nerds" HUD at start; statsKey toggles it (false disables the key).
    // The runtime loading screen (LoadingScreen): covers the game until the scene is ready to play.
    // enabled; onSceneChange (also on scene switches); holdGameplay (no update / fixed step until the
    // reveal; drawing continues); settle: settleFrames consecutive ready frames, each one's interval
    // under max(settleFrameMs, settleRatio × the fastest ready frame); maxWaitMs reveals anyway (with
    // a warning); fadeMs; look: title ("" = window title), logo (image URL), background, color,
    // accent (bar), track; tips (rotated every tipIntervalMs); locale ("" = the page's) and labels
    // ({ assets, scene, shaders, textures, settle, tasks }); weights of the phases' progress.
    loading: Object.freeze({
        enabled: true, onSceneChange: true, holdGameplay: true,
        settleFrames: 10, settleFrameMs: 50, settleRatio: 2, maxWaitMs: 30000, fadeMs: 300,
        title: "", logo: "", background: "#0b0d10", color: "#ece8e1", accent: "#d9a441", track: "rgba(255,255,255,0.14)",
        tips: Object.freeze([]), tipIntervalMs: 6000, locale: "", labels: Object.freeze({}),
        weights: Object.freeze({ assets: 0.4, scene: 0.15, shaders: 0.3, textures: 0.1, settle: 0.05 }),
    }),
    // MF-16: quality profiles (gameforgejs/3d QualityProfiles): `default` (a profile name, "" for
    // none) and `profiles` by name, each overriding renderer, render, post, light and component settings.
    quality: Object.freeze({ default: "", profiles: Object.freeze({}) }),
    debug: Object.freeze({ showFPS: false, showHitboxes: false, admin: false, logLevel: "info", stats: false, statsKey: "F3" }),
});
