/** Canonical defaults. Config.Defaults() returns a fresh mutable copy for each game. */
export const CONFIG_DEFAULTS: Readonly<{
    project: Readonly<{
        name: "GameForgeJS";
        version: "1.0.0";
        author: "";
    }>;
    window: Readonly<{
        title: "GameForgeJS";
        backgroundColor: "#000000";
        resizable: true;
        cursor: "default";
    }>;
    screen: Readonly<{
        width: 640;
        height: 480;
        fullScreen: false;
        pixelArt: true;
        antialiasing: false;
        orientation: "landscape";
    }>;
    time: Readonly<{
        fixedStep: number;
        maxDeltaTime: 0.25;
        maxFixedSteps: 8;
        fixedStepBudgetMs: 16;
    }>;
    physics: Readonly<{
        enabled: true;
        gravity: Readonly<{
            x: 0;
            y: 9.8;
        }>;
        debug: false;
    }>;
    network: Readonly<{
        serverUrl: "ws://localhost:3000";
        autoConnect: false;
        syncRate: 60;
    }>;
    audio: Readonly<{
        masterVolume: 0.8;
        muteOnFocusLoss: true;
    }>;
    assets: Readonly<{
        basePath: "./assets/";
        preload: readonly any[];
    }>;
    loading: Readonly<{
        enabled: true;
        onSceneChange: true;
        holdGameplay: true;
        settleFrames: 10;
        settleFrameMs: 50;
        settleRatio: 2;
        maxWaitMs: 30000;
        fadeMs: 300;
        title: "";
        logo: "";
        background: "#0b0d10";
        color: "#ece8e1";
        accent: "#d9a441";
        track: "rgba(255,255,255,0.14)";
        tips: readonly any[];
        tipIntervalMs: 6000;
        locale: "";
        labels: Readonly<{}>;
        weights: Readonly<{
            assets: 0.4;
            scene: 0.15;
            shaders: 0.3;
            textures: 0.1;
            settle: 0.05;
        }>;
    }>;
    quality: Readonly<{
        default: "";
        profiles: Readonly<{}>;
    }>;
    debug: Readonly<{
        showFPS: false;
        showHitboxes: false;
        admin: false;
        logLevel: "info";
        stats: false;
        statsKey: "F3";
    }>;
}>;
