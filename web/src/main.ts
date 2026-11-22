import "./styles.css";
import { StaticAssetSource } from "./assets/StaticAssetSource";
import { MidiPlayer } from "./audio/MidiPlayer";
import { SfxSynth } from "./audio/SfxSynth";
import { InputManager } from "./input/InputManager";
import { SceneRenderer } from "./render/SceneRenderer";
import { DragonStrikeEngine } from "./sim/engine";
import { profileForMission } from "./sim/world";
import { HudOverlay } from "./ui/HudOverlay";

// Mission -> default soundtrack mapping (DSTUNE1..8.mid)
function defaultTrackForMission(missionId: number): number {
  if (missionId === 0) return 1;
  return ((missionId - 1) % 6) + 2; // DSTUNE2..7
}

async function bootstrap(): Promise<void> {
  const app = document.getElementById("app");
  if (!app) throw new Error("Missing #app container");

  const loadingEl = document.createElement("div");
  loadingEl.className = "loading-screen";
  loadingEl.innerHTML = `
    <div class="loading-box">
      <h1>DRAGONSTRIKE REBORN</h1>
      <p>Loading Krynn terrain, polygon models, sprites &amp; MIDI...</p>
    </div>
  `;
  app.appendChild(loadingEl);

  const assets = new StaticAssetSource("/assets");
  const [gameData, models] = await Promise.all([assets.loadGameData(), assets.loadModels()]);

  // Default to Mission 01 ("First Patrol — Sancrist Isle")
  const initialMission = 1;
  const engine = new DragonStrikeEngine(gameData, initialMission);

  const viewportHost = document.createElement("div");
  viewportHost.className = "viewport-host";
  app.appendChild(viewportHost);

  const sceneRenderer = new SceneRenderer(viewportHost, assets, gameData, models);
  await sceneRenderer.preloadAssets(assets);
  sceneRenderer.loadMissionScene(engine.world);

  const midiPlayer = new MidiPlayer();
  const sfxSynth = new SfxSynth(() => midiPlayer.getAudioContext());

  let currentTrack = defaultTrackForMission(initialMission);
  let currentMountOverride: number | null = null;
  let audioUnlocked = false;

  const unlockAudio = () => {
    midiPlayer.unlock(assets);
    if (!audioUnlocked) {
      audioUnlocked = true;
      void midiPlayer.playTrack(assets, currentTrack);
    }
  };

  let hud!: HudOverlay;

  const syncUi = () => {
    hud.syncSettings({
      missionId: engine.world.missionId,
      retro: sceneRenderer.retroMode,
      chase: sceneRenderer.chaseCam,
      poly3d: sceneRenderer.entities.use3dDragons,
      paused: engine.paused,
      track: currentTrack,
    });
  };

  const loadMission = (missionId: number, mountTierOverride: number | null = currentMountOverride) => {
    currentMountOverride = mountTierOverride;
    const prof = profileForMission(gameData, missionId, mountTierOverride);
    engine.loadMission(missionId, prof);
    engine.paused = false;
    input.paused = false;
    sceneRenderer.loadMissionScene(engine.world);
    hud.hideOutcome();
    currentTrack = defaultTrackForMission(missionId);
    if (audioUnlocked) {
      void midiPlayer.playTrack(assets, currentTrack);
    }
    syncUi();
  };

  const togglePause = () => {
    engine.paused = !engine.paused;
    input.paused = engine.paused;
    if (engine.paused && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    syncUi();
  };

  const input = new InputManager({
    onUserGesture: unlockAudio,
    onTogglePause: togglePause,
    onToggleRetro: () => {
      sceneRenderer.setRetroMode(!sceneRenderer.retroMode);
      syncUi();
    },
    onToggleChaseCam: () => {
      sceneRenderer.setChaseCam(!sceneRenderer.chaseCam);
      syncUi();
    },
    onToggle3dDragons: () => {
      sceneRenderer.setUse3dDragons(!sceneRenderer.entities.use3dDragons);
      syncUi();
    },
  });
  input.attach(viewportHost);

  hud = new HudOverlay(app, viewportHost, gameData, {
    onSelectMission: (id, mountOverride) => loadMission(id, mountOverride),
    onRetryMission: () => loadMission(engine.world.missionId, currentMountOverride),
    onTogglePause: togglePause,
    onToggleRetro: (enabled) => {
      sceneRenderer.setRetroMode(enabled);
      syncUi();
    },
    onToggleChaseCam: (enabled) => {
      sceneRenderer.setChaseCam(enabled);
      syncUi();
    },
    onToggle3dDragons: (enabled) => {
      sceneRenderer.setUse3dDragons(enabled);
      syncUi();
    },
    onSetMouseMode: (mode) => input.setMouseMode(mode),
    onSetInvertPitch: (invert) => {
      input.invertPitch = invert;
    },
    onSetHardcorePoison: (enabled) => {
      engine.world.settings.hardcoreWyvernPoison = enabled;
    },
    onSetMusicVolume: (vol) => midiPlayer.setVolume(vol),
    onSetSfxVolume: (vol) => sfxSynth.setVolume(vol),
    onToggleMute: (muted) => {
      midiPlayer.setMuted(muted);
      sfxSynth.setMuted(muted);
    },
    onSelectTrack: (tuneIdx) => {
      currentTrack = tuneIdx;
      unlockAudio();
      void midiPlayer.playTrack(assets, tuneIdx);
    },
  });

  syncUi();
  loadingEl.remove();

  // Main 60+ FPS render loop driving the fixed 36.413 Hz simulation
  let lastTime = performance.now();
  const frame = (now: number) => {
    const dt = (now - lastTime) / 1000;
    lastTime = now;

    const ctrl = input.sample();
    const alpha = engine.update(dt, ctrl);

    for (const sfx of engine.drainSfxEvents()) {
      sfxSynth.play(sfx);
    }

    sceneRenderer.render(engine.world, engine.prevPoses, engine.currPoses, alpha);
    hud.update(engine.world, sceneRenderer.retroMode, sceneRenderer.chaseCam);

    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

bootstrap().catch((err) => {
  const app = document.getElementById("app");
  if (app) {
    app.innerHTML = `<div style="color:#ff8080;padding:32px;font-family:monospace">
      <h2>DragonStrike Reborn failed to start</h2>
      <pre>${String(err)}</pre>
    </div>`;
  }
  console.error(err);
});
