import "./styles.css";
import type { AssetSource } from "./assets/AssetSource";
import { clearCachedDosFiles, loadCachedDosFiles, LocalDataAssetSource } from "./assets/LocalDataAssetSource";
import { StaticAssetSource } from "./assets/StaticAssetSource";
import { MidiPlayer } from "./audio/MidiPlayer";
import { SfxSynth } from "./audio/SfxSynth";
import {
  acceptOrderInvitation,
  getPendingOrderInvitation,
  knightSaveToProfile,
  resolveMissionFailure,
  resolveMissionVictory,
  upsertSavedKnight,
  type KnightSave,
  type OrderInvitation,
} from "./campaign/CampaignState";
import { InputManager } from "./input/InputManager";
import { SceneRenderer } from "./render/SceneRenderer";
import { DragonStrikeEngine } from "./sim/engine";
import { profileForMission, type MissionOutcome } from "./sim/world";
import { CampaignScreens } from "./ui/CampaignScreens";
import { promptForLocalDosFiles } from "./ui/DataLoaderScreen";
import { HudOverlay } from "./ui/HudOverlay";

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
      <p>Loading Krynn terrain, polygon models, briefings, sprites &amp; MIDI...</p>
    </div>
  `;
  app.appendChild(loadingEl);

  let assets: AssetSource;
  const staticProbe = new StaticAssetSource("./assets");
  let hasStaticAssets = false;
  try {
    const res = await fetch("./assets/game_data.json", { method: "HEAD" });
    hasStaticAssets = res.ok;
  } catch {
    hasStaticAssets = false;
  }

  if (hasStaticAssets) {
    assets = staticProbe;
  } else {
    let dosFiles = await loadCachedDosFiles();
    if (!dosFiles) {
      loadingEl.style.display = "none";
      dosFiles = await promptForLocalDosFiles(app);
      loadingEl.style.display = "flex";
    }
    assets = new LocalDataAssetSource(dosFiles);
  }

  const [gameData, models, campaignData] = await Promise.all([
    assets.loadGameData(),
    assets.loadModels(),
    assets.loadCampaignData(),
  ]);

  const engine = new DragonStrikeEngine(gameData, 1);
  engine.paused = true; // Start paused on Title Screen

  const viewportHost = document.createElement("div");
  viewportHost.className = "viewport-host";
  app.appendChild(viewportHost);

  const sceneRenderer = new SceneRenderer(viewportHost, assets, gameData, models);
  await sceneRenderer.preloadAssets(assets);
  sceneRenderer.loadMissionScene(engine.world);

  const midiPlayer = new MidiPlayer();
  const sfxSynth = new SfxSynth(() => midiPlayer.getAudioContext());

  let currentTrack = 1; // DSTUNE1 Main Theme on Title Screen
  let audioUnlocked = false;
  let playMode: "story" | "skirmish" = "story";
  let activeSave: KnightSave | null = null;
  let pendingInvitation: OrderInvitation | null = null;
  let currentMountOverride: number | null = null;
  let scoutMode = false;
  let lastHandledOutcome: MissionOutcome = "playing";

  const playMusicIfUnlocked = (tune: number) => {
    currentTrack = tune;
    if (audioUnlocked) {
      void midiPlayer.playTrack(assets, tune);
    }
  };

  const unlockAudio = () => {
    audioUnlocked = true;
    midiPlayer.unlock(assets);
    if (midiPlayer.getCurrentTrack() !== currentTrack) {
      void midiPlayer.playTrack(assets, currentTrack);
    }
  };
  window.addEventListener("pointerdown", unlockAudio, { capture: true });
  window.addEventListener("keydown", unlockAudio, { capture: true });

  let hud!: HudOverlay;
  let screens!: CampaignScreens;

  const syncUi = () => {
    const inMenuScreen = screens ? screens.isVisible() : true;
    input.paused = engine.paused || inMenuScreen;
    hud.syncSettings({
      missionId: engine.world.missionId,
      retro: sceneRenderer.retroMode,
      chase: sceneRenderer.chaseCam,
      poly3d: sceneRenderer.entities.use3dDragons,
      paused: engine.paused,
      track: currentTrack,
      storyMode: playMode === "story",
      scoutMode,
      inMenuScreen,
    });
  };

  const enterTitleScreen = (tab: "story" | "missions" = playMode === "story" ? "story" : "missions") => {
    engine.paused = true;
    scoutMode = false;
    hud.hideOutcome();
    if (document.pointerLockElement) document.exitPointerLock?.();
    screens.showTitle(tab);
    playMusicIfUnlocked(1); // DSTUNE1 Main Theme
    syncUi();
  };

  const enterStoryBriefingFlow = (save: KnightSave) => {
    playMode = "story";
    activeSave = save;
    scoutMode = false;
    engine.paused = true;
    hud.hideOutcome();

    // Check MAIN.EXE Order Advancement Gate before M04 (Sword) and M07 (Rose)
    const inv = getPendingOrderInvitation(save, campaignData);
    if (inv) {
      pendingInvitation = inv;
      screens.showOrderInvitation(save, inv);
      playMusicIfUnlocked(3); // DSTUNE3 Fanfare
    } else {
      pendingInvitation = null;
      screens.showBriefing(save);
      playMusicIfUnlocked(1);
    }
    syncUi();
  };

  const launchStoryMission = (isScout: boolean) => {
    if (!activeSave) return;
    playMode = "story";
    scoutMode = isScout;
    lastHandledOutcome = "playing";
    const prof = knightSaveToProfile(activeSave);
    engine.loadMission(activeSave.missionId, prof, {
      hardcoreWyvernPoison: engine.world.settings.hardcoreWyvernPoison,
      scoutMode: isScout,
    });
    engine.paused = false;
    sceneRenderer.loadMissionScene(engine.world);
    screens.hide();
    hud.hideOutcome();
    playMusicIfUnlocked(defaultTrackForMission(activeSave.missionId));
    syncUi();
  };

  const launchSkirmishMission = (missionId: number, mountTierOverride: number | null = currentMountOverride) => {
    playMode = "skirmish";
    activeSave = null;
    scoutMode = false;
    lastHandledOutcome = "playing";
    currentMountOverride = mountTierOverride;
    const prof = profileForMission(gameData, missionId, mountTierOverride);
    engine.loadMission(missionId, prof, {
      hardcoreWyvernPoison: engine.world.settings.hardcoreWyvernPoison,
      scoutMode: false,
    });
    engine.paused = false;
    sceneRenderer.loadMissionScene(engine.world);
    screens.hide();
    hud.hideOutcome();
    playMusicIfUnlocked(defaultTrackForMission(missionId));
    syncUi();
  };

  const togglePause = () => {
    if (screens.isVisible()) return;
    engine.paused = !engine.paused;
    if (engine.paused && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    syncUi();
  };

  const input = new InputManager({
    onUserGesture: unlockAudio,
    onTogglePause: togglePause,
    onToggleRetro: () => {
      if (screens.isVisible()) return;
      sceneRenderer.setRetroMode(!sceneRenderer.retroMode);
      syncUi();
    },
    onToggleChaseCam: () => {
      if (screens.isVisible()) return;
      sceneRenderer.setChaseCam(!sceneRenderer.chaseCam);
      syncUi();
    },
    onToggle3dDragons: () => {
      if (screens.isVisible()) return;
      sceneRenderer.setUse3dDragons(!sceneRenderer.entities.use3dDragons);
      syncUi();
    },
  });
  input.attach(viewportHost);

  hud = new HudOverlay(app, viewportHost, assets, gameData, {
    onSelectMission: (id, mountOverride) => launchSkirmishMission(id, mountOverride),
    onRetryMission: () => {
      if (playMode === "story" && activeSave) {
        launchStoryMission(scoutMode);
      } else {
        launchSkirmishMission(engine.world.missionId, currentMountOverride);
      }
    },
    onReturnToTitle: () => enterTitleScreen(),
    onFinishScout: () => {
      if (activeSave) {
        scoutMode = false;
        engine.paused = true;
        screens.showBriefing(activeSave);
        syncUi();
      } else {
        enterTitleScreen();
      }
    },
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
      unlockAudio();
      playMusicIfUnlocked(tuneIdx);
    },
  });

  screens = new CampaignScreens(app, assets, gameData, campaignData, {
    onUserGesture: unlockAudio,
    onClearCachedDosFiles: () => {
      void clearCachedDosFiles().then(() => window.location.reload());
    },
    onStartStory: (save) => enterStoryBriefingFlow(save),
    onStartSkirmish: (mid, mountOvr) => launchSkirmishMission(mid, mountOvr),
    onLaunchBriefedMission: (isScout) => launchStoryMission(isScout),
    onRespondInvitation: (accept, newDragonName) => {
      if (!activeSave) return;
      if (accept && pendingInvitation) {
        activeSave = acceptOrderInvitation(activeSave, pendingInvitation, gameData, newDragonName);
        upsertSavedKnight(activeSave);
      }
      pendingInvitation = null;
      screens.showBriefing(activeSave);
      playMusicIfUnlocked(1);
      syncUi();
    },
    onContinueAfterVictory: () => {
      if (!activeSave) {
        enterTitleScreen("story");
        return;
      }
      enterStoryBriefingFlow(activeSave);
    },
    onRetryAfterFailure: () => {
      if (activeSave) {
        launchStoryMission(false);
      } else {
        enterTitleScreen("story");
      }
    },
    onReturnToTitle: () => enterTitleScreen(),
  });

  loadingEl.remove();
  enterTitleScreen("story");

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

    // Handle Story Campaign mission completion / defeat transitions
    if (playMode === "story" && activeSave && !screens.isVisible() && engine.world.outcome !== lastHandledOutcome) {
      lastHandledOutcome = engine.world.outcome;
      if (scoutMode) {
        // Exiting scout mode returns safely to pre-mission briefing
        scoutMode = false;
        engine.paused = true;
        screens.showBriefing(activeSave);
        syncUi();
      } else if (engine.world.outcome === "victory") {
        engine.paused = true;
        const kills = engine.world.missionKills + engine.world.pendingKills;
        const res = resolveMissionVictory(activeSave, gameData, campaignData, kills, engine.world.ointments);
        activeSave = res.nextSave;
        upsertSavedKnight(activeSave);
        screens.showVictory(res);
        playMusicIfUnlocked(res.campaignEnding ? 5 : 7); // DSTUNE5 Ending / DSTUNE7 Victory
        syncUi();
      } else if (engine.world.outcome !== "playing") {
        engine.paused = true;
        const failRes = resolveMissionFailure(activeSave.missionId, campaignData, engine.world.outcome);
        screens.showFailure(activeSave, failRes);
        playMusicIfUnlocked(8); // DSTUNE8 Funeral Organ
        syncUi();
      }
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
