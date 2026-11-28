import type { AssetSource } from "../assets/AssetSource";
import type { GameData } from "../assets/types";
import type { MouseMode } from "../input/InputManager";
import { findNearestEnemy } from "../sim/combat";
import { atan2Bam16, BAM16_TO_RAD, toI16 } from "../sim/math";
import { MAX_BREATH_METER, MAX_STAMINA, type MissionOutcome, type WorldState } from "../sim/world";

export interface HudActions {
  onSelectMission: (missionId: number, mountTierOverride: number | null) => void;
  onRetryMission: () => void;
  onReturnToTitle: () => void;
  onFinishScout: () => void;
  onTogglePause: () => void;
  onToggleRetro: (enabled: boolean) => void;
  onToggleChaseCam: (enabled: boolean) => void;
  onToggle3dDragons: (enabled: boolean) => void;
  onSetMouseMode: (mode: MouseMode) => void;
  onSetInvertPitch: (invert: boolean) => void;
  onSetHardcorePoison: (enabled: boolean) => void;
  onSetMusicVolume: (vol: number) => void;
  onSetSfxVolume: (vol: number) => void;
  onToggleMute: (muted: boolean) => void;
  onSelectTrack: (tuneIdx: number) => void;
}

/**
 * Medieval Fantasy Solamnic Dragon-Rider HUD:
 *  - Living dragon head & neck swaying beneath the rider in 1st-person view
 *  - Arcane Crystal Ball scrying orb (no aviation radar grids/wedges)
 *  - Enchanted Solamnic Compass Rose & Target Arrow
 *  - Compact tarnished-brass & leather Knight / Dragon / Wing / Breath medallions
 *  - Pause / Settings / Mission Switcher drawer (Esc)
 */
export class HudOverlay {
  private readonly assets: AssetSource;
  private readonly root: HTMLElement;
  private readonly viewportOverlay: HTMLElement;
  private readonly consoleBar: HTMLElement;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D;

  private readonly bannerEl: HTMLElement;
  private readonly compassLetters: HTMLElement[];
  private readonly targetArrowEl: HTMLElement;
  private readonly lookTagEl: HTMLElement;

  private readonly dragonNeckEl: HTMLImageElement;
  private readonly wingLeftEl: HTMLImageElement;
  private readonly wingRightEl: HTMLImageElement;

  private readonly riderBar: HTMLElement;
  private readonly mountBar: HTMLElement;
  private readonly ointPipsEl: HTMLElement;

  private readonly speedBar: HTMLElement;
  private readonly staminaBar: HTMLElement;
  private readonly breathBar: HTMLElement;
  private readonly breathGemEl: HTMLElement;

  private readonly lanceSvgEl: SVGSVGElement;
  private readonly lanceOuterPoly: SVGPolygonElement;
  private readonly lanceMidPoly: SVGPolygonElement;
  private readonly lanceHighlightPoly: SVGPolygonElement;
  private readonly lanceTipGlow: SVGCircleElement;

  private readonly arrowsCanvas: HTMLCanvasElement;
  private readonly arrowsCtx: CanvasRenderingContext2D;
  private readonly archerArrowFrontImg: HTMLImageElement;
  private readonly archerArrowAngleImg: HTMLImageElement;
  private arrowsFrameDiv = 0;
  private arrowsActive = false;

  private readonly pauseModal: HTMLElement;
  private readonly outcomeModal: HTMLElement;
  private readonly outcomeTitle: HTMLElement;
  private readonly outcomeDesc: HTMLElement;

  private readonly missionSelect: HTMLSelectElement;
  private readonly mountSelect: HTMLSelectElement;
  private readonly skirmishSection: HTMLElement;
  private readonly storySection: HTMLElement;
  private readonly retroCheck: HTMLInputElement;
  private readonly chaseCheck: HTMLInputElement;
  private readonly poly3dCheck: HTMLInputElement;
  private readonly mouseModeSelect: HTMLSelectElement;
  private readonly invertCheck: HTMLInputElement;
  private readonly poisonCheck: HTMLInputElement;
  private readonly muteCheck: HTMLInputElement;
  private readonly musicSlider: HTMLInputElement;
  private readonly sfxSlider: HTMLInputElement;
  private readonly trackSelect: HTMLSelectElement;

  private lastOutcome: MissionOutcome = "playing";
  private lastHeadSrc = "";
  private lastWingSrc = "";
  private lanceVisX = 92;
  private lanceVisY = 58;
  private storyMode = false;
  private scoutMode = false;
  private readonly scoutExitBtn: HTMLButtonElement;

  constructor(appRoot: HTMLElement, viewportHost: HTMLElement, assets: AssetSource, gameData: GameData, actions: HudActions) {
    this.assets = assets;
    // 1. Viewport-clipped overlays (dragon head, bottom-flush flapping wings, lance reticle, discreet compass)
    this.viewportOverlay = document.createElement("div");
    this.viewportOverlay.className = "vp-overlay";
    this.viewportOverlay.innerHTML = `
      <div class="hud-top">
        <div class="hud-target-float">
          <span class="hud-target-arrow" title="Enchanted Target Arrow"></span>
          <span class="hud-look-tag"></span>
        </div>
        <div class="hud-top-actions">
          <button class="hud-crest-btn hud-scout-exit" data-act="finish-scout" style="display:none;">End Scout</button>
          <button class="hud-crest-btn" data-act="pause" title="Pause, Missions &amp; Options (Esc · R Retro · V Chase · P 3D)">Menu</button>
        </div>
      </div>

      <!-- Incoming ground/citadel archer arrows (exact MAIN.EXE:0x3C94 SHAPES.CMP 0x0D / 0x0E / 0x8E) -->
      <canvas class="hud-arrows-canvas" width="224" height="96"></canvas>

      <!-- Perspective Couched Dragonlance anchored at saddle rim (exact VGA.EXE:0x0EC4 geometry!) -->
      <svg class="hud-lance-svg" viewBox="0 0 224 96" preserveAspectRatio="none">
        <defs>
          <linearGradient id="lanceSteelOuter" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#2c3e58" />
            <stop offset="55%" stop-color="#587ca8" />
            <stop offset="100%" stop-color="#c4dcfa" />
          </linearGradient>
          <linearGradient id="lanceSteelCore" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#8ab0d8" />
            <stop offset="50%" stop-color="#dceeff" />
            <stop offset="100%" stop-color="#ffffff" />
          </linearGradient>
        </defs>
        <polygon class="hud-lance-outer" fill="url(#lanceSteelOuter)" stroke="#1b2638" stroke-width="0.45" />
        <polygon class="hud-lance-mid" fill="#6f96c4" />
        <polygon class="hud-lance-hi" fill="url(#lanceSteelCore)" />
        <circle class="hud-lance-tip" r="1.4" fill="#fff7d6" opacity="0.85" />
      </svg>

      <!-- Living Dragon Head, Neck & Bottom-Flush Flapping Wings (clipped cleanly at viewport bottom!) -->
      <img class="hud-wing hud-wing-left" src="${assets.getImageUrl("sprites/hud/mount_0_wing_front.png")}" alt="" />
      <img class="hud-wing hud-wing-right" src="${assets.getImageUrl("sprites/hud/mount_0_wing_front.png")}" alt="" />
      <img class="hud-dragon-neck" src="${assets.getImageUrl("sprites/hud/mount_0_head_0.png")}" alt="" />
    `;
    viewportHost.appendChild(this.viewportOverlay);

    // 2. Bottom carved Solamnic Saddle Console (sits cleanly beneath the 3D viewport!)
    this.consoleBar = document.createElement("div");
    this.consoleBar.className = "saddle-console";
    this.consoleBar.innerHTML = `
      <div class="console-left">
        <div class="hud-orb-bezel" title="Crystal Ball of Scrying">
          <canvas class="hud-radar" width="94" height="94"></canvas>
        </div>
        <div class="console-group">
          <div class="hud-stat">
            <span class="hud-stat-name">Breath</span>
            <div class="hud-bar"><div class="hud-bar-fill hud-fill-arcane hud-breath-bar"></div></div>
            <span class="hud-breath-gem" title="Breath Weapon Ready"></span>
          </div>
          <div class="hud-stat">
            <span class="hud-stat-name">Power</span>
            <div class="hud-bar"><div class="hud-bar-fill hud-fill-amber hud-stamina-bar"></div></div>
          </div>
          <div class="hud-stat">
            <span class="hud-stat-name">Speed</span>
            <div class="hud-bar"><div class="hud-bar-fill hud-fill-bronze hud-speed-bar"></div></div>
          </div>
        </div>
      </div>

      <div class="console-center">
        <div class="hud-banner">PREPARE YOURSELF</div>
        <div class="console-hints">
          <span><b>[H/M]</b> Salve</span>
          <span><b>[F1–F4]</b> Look</span>
          <span><b>[V]</b> 3rd-Person</span>
          <span><b>[R]</b> Retro DOS</span>
        </div>
      </div>

      <div class="console-right">
        <!-- Sculpted 4-way Solamnic Compass Cross (exact MAIN.EXE:0x3D1E N/E/S/W light-up) -->
        <div class="hud-compass-cross" title="Solamnic Cardinal Compass">
          <span class="cc-n" data-cdir="0">N</span>
          <span class="cc-w" data-cdir="3">W</span>
          <span class="cc-plus">+</span>
          <span class="cc-e" data-cdir="1">E</span>
          <span class="cc-s" data-cdir="2">S</span>
        </div>
        <div class="console-group">
          <div class="hud-stat">
            <span class="hud-stat-name">Dragon</span>
            <div class="hud-bar"><div class="hud-bar-fill hud-fill-emerald hud-mount-bar"></div></div>
          </div>
          <div class="hud-stat">
            <span class="hud-stat-name">Rider</span>
            <div class="hud-bar"><div class="hud-bar-fill hud-fill-crimson hud-rider-bar"></div></div>
          </div>
          <div class="hud-oint-row" title="Keoghtom's Ointment: [H] Heal Rider · [M] Heal Dragon">
            <span class="hud-stat-name">Salve</span>
            <span class="hud-oint-pips"></span>
          </div>
        </div>
      </div>
    `;
    appRoot.appendChild(this.consoleBar);

    // 3. Modals & Retro corner controls
    this.root = document.createElement("div");
    this.root.className = "hud-root";
    this.root.innerHTML = `
      <!-- Compact corner button bar visible in Retro Mode too -->
      <div class="retro-corner-bar">
        <button class="hud-crest-btn" data-act="retro">HD (R)</button>
        <button class="hud-crest-btn" data-act="pause">Menu (Esc)</button>
      </div>

      <!-- Pause / Settings / Mission Switcher Drawer -->
      <div class="modal-backdrop hud-pause-modal" style="display:none;">
        <div class="modal-card">
          <div class="modal-header">
            <h2>DRAGONSTRIKE REBORN</h2>
            <span class="modal-badge">Solamnic Saddle · 36.413 Hz Sim</span>
          </div>

          <div class="modal-grid">
            <div class="modal-section">
              <div class="hud-skirmish-only">
                <h3>Mission &amp; Dragon Mount</h3>
                <label class="field-lbl">Scenario (MISSION.DAT 00–23)</label>
                <select class="field-select hud-mission-select"></select>
                <label class="field-lbl">Dragon Mount</label>
                <select class="field-select hud-mount-select">
                  <option value="auto">Campaign Default (Auto by Mission)</option>
                  <option value="0">Young Bronze (Sirdar) — Lightning / Repulsion</option>
                  <option value="1">Adult Bronze — Lightning / Repulsion</option>
                  <option value="2">Young Silver — Frost Cone / Paralyze</option>
                  <option value="3">Adult Silver — Frost Cone / Paralyze</option>
                  <option value="4">Young Gold (Dolce) — Fire / Chlorine Gas</option>
                  <option value="5">Adult Gold — Fire / Chlorine Gas</option>
                </select>
                <div class="modal-row-btns">
                  <button class="hud-btn hud-btn-gold" data-act="load-mission">Launch Mission</button>
                  <button class="hud-btn" data-act="retry">Restart Current</button>
                </div>
              </div>

              <div class="hud-story-only" style="display:none;">
                <h3>Story Campaign Sortie</h3>
                <div class="modal-row-btns">
                  <button class="hud-btn" data-act="retry">Restart Sortie</button>
                </div>
              </div>

              <h3>Visual &amp; Camera</h3>
              <label class="check-row"><input type="checkbox" class="chk-retro" /> Classic 320×200 4:3 DOS Cockpit (R)</label>
              <label class="check-row"><input type="checkbox" class="chk-chase" /> 3rd-Person Dragon View (V)</label>
              <label class="check-row"><input type="checkbox" class="chk-poly3d" /> 3D Polygon Enemy Dragons (P)</label>

              <h3>Controls &amp; Rules</h3>
              <label class="field-lbl">Mouse Mode</label>
              <select class="field-select sel-mouse-mode">
                <option value="lance">Direct Lance Aim (Default)</option>
                <option value="stick">Flight Reins (Pointer Lock)</option>
              </select>
              <label class="check-row"><input type="checkbox" class="chk-invert" checked /> Classic Flight Pitch (S/Down = Climb)</label>
              <label class="check-row"><input type="checkbox" class="chk-poison" /> Hardcore AD&amp;D Wyvern Poison Save</label>
            </div>

            <div class="modal-section">
              <h3>Audio (Offline WebAudio)</h3>
              <label class="check-row"><input type="checkbox" class="chk-mute" /> Mute All Audio</label>
              <label class="field-lbl">Music Volume</label>
              <input type="range" min="0" max="100" value="35" class="sld-music" />
              <label class="field-lbl">SFX Volume</label>
              <input type="range" min="0" max="100" value="55" class="sld-sfx" />
              <label class="field-lbl">Soundtrack (DSTUNE1..8.mid)</label>
              <select class="field-select sel-track">
                <option value="1">DSTUNE1 — Main Theme</option>
                <option value="2">DSTUNE2 — Flight &amp; Patrol</option>
                <option value="3">DSTUNE3 — Fanfare</option>
                <option value="4">DSTUNE4 — Battle Skies</option>
                <option value="5">DSTUNE5 — Dragonlance March</option>
                <option value="6">DSTUNE6 — Dark Skies</option>
                <option value="7">DSTUNE7 — Citadel Assault</option>
                <option value="8">DSTUNE8 — Victory / Interlude</option>
              </select>

              <h3>Controls Quick Reference</h3>
              <div class="controls-help">
                <div><b>W/S / ↑↓</b> Dive / Climb</div>
                <div><b>A/D / ←→</b> Bank &amp; Turn</div>
                <div><b>C / Space</b> Level Wings</div>
                <div><b>Shift/Ctrl or E/Q</b> Faster / Slower</div>
                <div><b>LMB / 1 / F</b> Primary Breath</div>
                <div><b>RMB / 2 / G</b> Secondary Breath</div>
                <div><b>Mouse / I-J-K-L / U</b> Aim / Center Lance</div>
                <div><b>H / M</b> Heal Rider / Dragon (Salve)</div>
                <div><b>F1–F4</b> Look Front / Right / Rear / Left</div>
                <div><b>R / V / P</b> Retro / 3rd-Person / 3D Dragons</div>
              </div>
            </div>
          </div>

          <div class="modal-footer">
            <button class="hud-btn hud-btn-gold hud-btn-lg" data-act="resume">Return to Saddle (Esc)</button>
            <button class="hud-btn" data-act="title">Title Screen</button>
          </div>
        </div>
      </div>

      <!-- Mission Outcome Modal (Skirmish mode) -->
      <div class="modal-backdrop hud-outcome-modal" style="display:none;">
        <div class="modal-card modal-card-sm">
          <h2 class="outcome-title">MISSION COMPLETE</h2>
          <p class="outcome-desc"></p>
          <div class="modal-footer">
            <button class="hud-btn hud-btn-gold" data-act="retry">Fly Again</button>
            <button class="hud-btn" data-act="open-menu">Switch Mission</button>
            <button class="hud-btn" data-act="title">Title Screen</button>
          </div>
        </div>
      </div>
    `;
    appRoot.appendChild(this.root);

    this.radarCanvas = this.consoleBar.querySelector(".hud-radar")!;
    this.radarCtx = this.radarCanvas.getContext("2d")!;

    this.bannerEl = this.consoleBar.querySelector(".hud-banner")!;
    this.compassLetters = [0, 1, 2, 3].map((d) => this.consoleBar.querySelector<HTMLElement>(`[data-cdir="${d}"]`)!);
    this.targetArrowEl = this.viewportOverlay.querySelector(".hud-target-arrow")!;
    this.lookTagEl = this.viewportOverlay.querySelector(".hud-look-tag")!;
    this.scoutExitBtn = this.viewportOverlay.querySelector(".hud-scout-exit")!;

    this.dragonNeckEl = this.viewportOverlay.querySelector(".hud-dragon-neck")!;
    this.wingLeftEl = this.viewportOverlay.querySelector(".hud-wing-left")!;
    this.wingRightEl = this.viewportOverlay.querySelector(".hud-wing-right")!;

    this.riderBar = this.consoleBar.querySelector(".hud-rider-bar")!;
    this.mountBar = this.consoleBar.querySelector(".hud-mount-bar")!;
    this.ointPipsEl = this.consoleBar.querySelector(".hud-oint-pips")!;

    this.speedBar = this.consoleBar.querySelector(".hud-speed-bar")!;
    this.staminaBar = this.consoleBar.querySelector(".hud-stamina-bar")!;
    this.breathBar = this.consoleBar.querySelector(".hud-breath-bar")!;
    this.breathGemEl = this.consoleBar.querySelector(".hud-breath-gem")!;

    this.lanceSvgEl = this.viewportOverlay.querySelector(".hud-lance-svg")!;
    this.lanceOuterPoly = this.viewportOverlay.querySelector(".hud-lance-outer")!;
    this.lanceMidPoly = this.viewportOverlay.querySelector(".hud-lance-mid")!;
    this.lanceHighlightPoly = this.viewportOverlay.querySelector(".hud-lance-hi")!;
    this.lanceTipGlow = this.viewportOverlay.querySelector(".hud-lance-tip")!;

    this.arrowsCanvas = this.viewportOverlay.querySelector(".hud-arrows-canvas")!;
    this.arrowsCtx = this.arrowsCanvas.getContext("2d")!;
    this.arrowsCtx.imageSmoothingEnabled = false;
    this.archerArrowFrontImg = new Image();
    this.archerArrowFrontImg.src = assets.getImageUrl("sprites/hud/archer_arrow_front.png");
    this.archerArrowAngleImg = new Image();
    this.archerArrowAngleImg.src = assets.getImageUrl("sprites/hud/archer_arrow_angle.png");

    this.pauseModal = this.root.querySelector(".hud-pause-modal")!;
    this.outcomeModal = this.root.querySelector(".hud-outcome-modal")!;
    this.outcomeTitle = this.root.querySelector(".outcome-title")!;
    this.outcomeDesc = this.root.querySelector(".outcome-desc")!;

    this.missionSelect = this.root.querySelector(".hud-mission-select")!;
    this.mountSelect = this.root.querySelector(".hud-mount-select")!;
    this.skirmishSection = this.root.querySelector(".hud-skirmish-only")!;
    this.storySection = this.root.querySelector(".hud-story-only")!;
    this.retroCheck = this.root.querySelector(".chk-retro")!;
    this.chaseCheck = this.root.querySelector(".chk-chase")!;
    this.poly3dCheck = this.root.querySelector(".chk-poly3d")!;
    this.mouseModeSelect = this.root.querySelector(".sel-mouse-mode")!;
    this.invertCheck = this.root.querySelector(".chk-invert")!;
    this.poisonCheck = this.root.querySelector(".chk-poison")!;
    this.muteCheck = this.root.querySelector(".chk-mute")!;
    this.musicSlider = this.root.querySelector(".sld-music")!;
    this.sfxSlider = this.root.querySelector(".sld-sfx")!;
    this.trackSelect = this.root.querySelector(".sel-track")!;

    for (const m of gameData.missions) {
      const opt = document.createElement("option");
      opt.value = String(m.mission_id);
      const idStr = String(m.mission_id).padStart(2, "0");
      opt.textContent = `M${idStr} — ${m.name} (${m.terrain_theme_label})`;
      this.missionSelect.appendChild(opt);
    }
    this.missionSelect.value = "1";

    // Wire buttons in both viewportOverlay and modal root
    const wireButtons = (container: HTMLElement) => {
      container.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const act = btn.dataset.act;
          if (act === "pause" || act === "resume") actions.onTogglePause();
          else if (act === "retro") actions.onToggleRetro(!this.retroCheck.checked);
          else if (act === "load-mission") {
            const mv = this.mountSelect.value;
            actions.onSelectMission(Number(this.missionSelect.value), mv === "auto" ? null : Number(mv));
          } else if (act === "retry") actions.onRetryMission();
          else if (act === "title") {
            this.outcomeModal.style.display = "none";
            actions.onReturnToTitle();
          } else if (act === "finish-scout") {
            actions.onFinishScout();
          } else if (act === "open-menu") {
            this.outcomeModal.style.display = "none";
            actions.onTogglePause();
          }
        });
      });
    };
    wireButtons(this.viewportOverlay);
    wireButtons(this.root);

    this.retroCheck.addEventListener("change", () => actions.onToggleRetro(this.retroCheck.checked));
    this.chaseCheck.addEventListener("change", () => actions.onToggleChaseCam(this.chaseCheck.checked));
    this.poly3dCheck.addEventListener("change", () => actions.onToggle3dDragons(this.poly3dCheck.checked));
    this.mouseModeSelect.addEventListener("change", () => actions.onSetMouseMode(this.mouseModeSelect.value as MouseMode));
    this.invertCheck.addEventListener("change", () => actions.onSetInvertPitch(this.invertCheck.checked));
    this.poisonCheck.addEventListener("change", () => actions.onSetHardcorePoison(this.poisonCheck.checked));
    this.muteCheck.addEventListener("change", () => actions.onToggleMute(this.muteCheck.checked));
    this.musicSlider.addEventListener("input", () => actions.onSetMusicVolume(Number(this.musicSlider.value) / 100));
    this.sfxSlider.addEventListener("input", () => actions.onSetSfxVolume(Number(this.sfxSlider.value) / 100));
    this.trackSelect.addEventListener("change", () => actions.onSelectTrack(Number(this.trackSelect.value)));
  }

  syncSettings(opts: {
    missionId: number;
    retro: boolean;
    chase: boolean;
    poly3d: boolean;
    paused: boolean;
    track: number;
    storyMode: boolean;
    scoutMode: boolean;
    inMenuScreen: boolean;
  }): void {
    this.storyMode = opts.storyMode;
    this.scoutMode = opts.scoutMode;
    this.skirmishSection.style.display = opts.storyMode ? "none" : "block";
    this.storySection.style.display = opts.storyMode ? "block" : "none";
    this.missionSelect.value = String(opts.missionId);
    this.retroCheck.checked = opts.retro;
    this.chaseCheck.checked = opts.chase;
    this.poly3dCheck.checked = opts.poly3d;
    this.trackSelect.value = String(opts.track);
    this.scoutExitBtn.style.display = opts.scoutMode ? "inline-block" : "none";
    const hideFlightHud = opts.retro || opts.inMenuScreen;
    this.viewportOverlay.style.display = hideFlightHud ? "none" : "block";
    this.consoleBar.style.display = hideFlightHud ? "none" : "flex";
    const corner = this.root.querySelector<HTMLElement>(".retro-corner-bar");
    if (corner) corner.style.display = opts.retro && !opts.inMenuScreen ? "flex" : "none";
    this.pauseModal.style.display = opts.paused && !opts.inMenuScreen ? "flex" : "none";
    window.dispatchEvent(new Event("resize"));
  }

  hideOutcome(): void {
    this.lastOutcome = "playing";
    this.outcomeModal.style.display = "none";
  }

  update(world: WorldState, retroMode: boolean, chaseCam: boolean): void {
    if (world.outcome !== this.lastOutcome) {
      this.lastOutcome = world.outcome;
      // In Story mode, CampaignScreens handles full debriefing / death screens!
      if (!this.storyMode && !this.scoutMode) {
        if (world.outcome !== "playing") {
          this.showOutcome(world);
        } else {
          this.outcomeModal.style.display = "none";
        }
      }
    }

    if (retroMode) return;

    const player = world.entities[0];

    // Exact MAIN.EXE:0x3D34 4-way sculpted compass cross: ((yaw + 0x2000) >> 14) & 3 -> 0=N, 1=E, 2=S, 3=W
    const cardIdx = (((player.yaw + 0x2000) & 0xffff) >>> 14) & 3;
    for (let d = 0; d < 4; d++) {
      this.compassLetters[d]?.classList.toggle("cc-lit", d === cardIdx);
    }

    const lookLabels: Record<number, string> = { 0: "", 0x4000: "Looking Right", 0x8000: "Looking Rear", 0xc000: "Looking Left" };
    this.lookTagEl.textContent = lookLabels[world.lookDir] ?? "";
    this.lookTagEl.style.display = world.lookDir === 0 ? "none" : "inline";

    // Enchanted Target Direction Indicator (MAIN.EXE:0x2080 — glows when enemy is off-center, hides when dead ahead)
    const nearSlot = findNearestEnemy(world, player);
    if (nearSlot >= 0 && world.lookDir === 0) {
      const tgt = world.entities[nearSlot];
      const bearing = atan2Bam16(tgt.x - player.x, tgt.z - player.z);
      const rel = toI16(bearing - player.yaw);
      const dy = tgt.y - player.y;
      const horizCentered = Math.abs(rel) < 0x1200;
      const vertCentered = Math.abs(dy) < 120;
      if (horizCentered && vertCentered) {
        this.targetArrowEl.style.display = "none";
      } else {
        let sym = "▲";
        if (Math.abs(rel) > 0x6000) sym = "▼";
        else if (rel > 0x1200 && dy > 120) sym = "◥";
        else if (rel > 0x1200 && dy < -120) sym = "◢";
        else if (rel < -0x1200 && dy > 120) sym = "◤";
        else if (rel < -0x1200 && dy < -120) sym = "◣";
        else if (rel > 0x1200) sym = "▶";
        else if (rel < -0x1200) sym = "◀";
        else if (dy > 120) sym = "▲";
        else sym = "▼";
        this.targetArrowEl.textContent = sym;
        this.targetArrowEl.style.display = "inline-block";
      }
    } else {
      this.targetArrowEl.style.display = "none";
    }

    // Dragon voice / scroll banner in bottom console recess
    this.bannerEl.textContent = world.statusMsgText || " ";
    this.bannerEl.style.opacity = world.statusMsgText ? "1" : "0.25";

    // Living Dragon Head, Neck & Flapping Wings (exact MAIN.EXE:0x7CF0..0x7E60 logic!)
    const mountIdx = Math.min(2, Math.max(0, player.typeId));
    const bobArr = world.gameData.bobbing_y;
    const animIdx = player.speed > 0 ? player.animFrame & 7 : 0;
    const bob = bobArr[animIdx] ?? 0;

    if (chaseCam || world.playerFallingUi) {
      this.dragonNeckEl.style.display = "none";
      this.wingLeftEl.style.display = "none";
      this.wingRightEl.style.display = "none";
    } else if (world.lookDir === 0) {
      // Forward view: head (turns with bank / roars on breath) + BOTH bottom-left & bottom-right flapping wings!
      let headPart = "head_0";
      let mirrorHead = false;
      if (player.animFrame === 4 || player.breathMeter < 8) {
        headPart = "head_3"; // roaring / breathing!
      } else if (player.roll >= 0x0e00) {
        headPart = "head_2";
        mirrorHead = true;
      } else if (player.roll >= 0x0700) {
        headPart = "head_1";
        mirrorHead = true;
      } else if (player.roll <= -0x0e00) {
        headPart = "head_2";
      } else if (player.roll <= -0x0700) {
        headPart = "head_1";
      }

      const headSrc = this.assets.getImageUrl(`sprites/hud/mount_${mountIdx}_${headPart}.png`);
      if (headSrc !== this.lastHeadSrc) {
        this.lastHeadSrc = headSrc;
        this.dragonNeckEl.src = headSrc;
      }
      this.dragonNeckEl.style.display = "block";
      const tiltDeg = Math.max(-12, Math.min(12, (player.roll / 0x2800) * 12));
      const sx = mirrorHead ? -1 : 1;
      this.dragonNeckEl.style.transform = `translateX(-50%) translateY(${bob * 3}px) scaleX(${sx}) rotate(${(tiltDeg * sx).toFixed(1)}deg)`;

      // Front-view bottom-left & bottom-right flapping wingtips (MAIN.EXE:0x7D57..0x7D95)
      const wingSrc = this.assets.getImageUrl(`sprites/hud/mount_${mountIdx}_wing_front.png`);
      if (wingSrc !== this.lastWingSrc) {
        this.lastWingSrc = wingSrc;
        this.wingLeftEl.src = wingSrc;
        this.wingRightEl.src = wingSrc;
      }
      const flapPx = bob * 4;
      const rollShift = (player.roll >> 8) >> 2; // exact DOS roll wing tilt
      const leftDrop = Math.max(0, flapPx - rollShift);
      const rightDrop = Math.max(0, flapPx + rollShift);

      this.wingLeftEl.style.display = "block";
      this.wingRightEl.style.display = "block";
      this.wingLeftEl.style.transform = `translateY(${leftDrop * 3.2}px) scaleX(-1)`;
      this.wingRightEl.style.transform = `translateY(${rightDrop * 3.2}px)`;
    } else if (world.lookDir === 0x4000 || world.lookDir === 0xc000) {
      // Looking Right (F2) or Left (F4): show full flapping side wing!
      this.wingLeftEl.style.display = "none";
      this.wingRightEl.style.display = "none";
      const sideSrc = this.assets.getImageUrl(`sprites/hud/mount_${mountIdx}_wing_side.png`);
      if (sideSrc !== this.lastHeadSrc) {
        this.lastHeadSrc = sideSrc;
        this.dragonNeckEl.src = sideSrc;
      }
      const mirror = world.lookDir === 0xc000 ? -1 : 1;
      this.dragonNeckEl.style.display = "block";
      this.dragonNeckEl.style.transform = `translateX(-50%) translateY(${bob * 10}px) scaleX(${mirror})`;
    } else {
      // Looking Rear (F3): show dragon tail!
      this.wingLeftEl.style.display = "none";
      this.wingRightEl.style.display = "none";
      const tailSrc = this.assets.getImageUrl(`sprites/hud/mount_${mountIdx}_tail.png`);
      if (tailSrc !== this.lastHeadSrc) {
        this.lastHeadSrc = tailSrc;
        this.dragonNeckEl.src = tailSrc;
      }
      this.dragonNeckEl.style.display = "block";
      this.dragonNeckEl.style.transform = `translateX(-50%) translateY(${bob * 3}px)`;
    }

    // Vitality & flight bars
    const riderPct = Math.max(0, Math.min(100, (world.riderHp / Math.max(1, world.riderMaxHp)) * 100));
    this.riderBar.style.width = `${riderPct}%`;

    const mountPct = Math.max(0, Math.min(100, (player.hp / Math.max(1, player.maxHp)) * 100));
    this.mountBar.style.width = `${mountPct}%`;

    // Ointment vials as warm amber pips
    const nOint = Math.max(0, Math.min(8, world.ointments));
    this.ointPipsEl.textContent = nOint > 0 ? "✦".repeat(nOint) : "—";

    const spdPct = Math.max(0, Math.min(100, (player.speed / Math.max(1, player.maxSpeed)) * 100));
    this.speedBar.style.width = `${spdPct}%`;

    const stamPct = Math.max(0, Math.min(100, (world.stamina / MAX_STAMINA) * 100));
    this.staminaBar.style.width = `${stamPct}%`;
    this.staminaBar.className = `hud-bar-fill hud-stamina-bar ${world.fatigueFlag ? "hud-fill-crimson" : "hud-fill-amber"}`;

    const brPct = Math.max(0, Math.min(100, (player.breathMeter / MAX_BREATH_METER) * 100));
    this.breathBar.style.width = `${brPct}%`;
    this.breathGemEl.className =
      player.breathMeter >= MAX_BREATH_METER ? "hud-breath-gem hud-breath-ready" : "hud-breath-gem";

    // Perspective Couched Dragonlance anchored at saddle rim (VGA.EXE:0x0EC4: base x=72..79, y=96 -> tip!)
    if (world.lookDir === 0 && !chaseCam && !world.lockControls && !world.playerFallingUi) {
      this.lanceSvgEl.style.display = "block";
      const goalX = Math.max(52, Math.min(148, 112 + world.lanceCursorX));
      const goalY = Math.max(30, Math.min(63, 48 + world.lanceCursorY + bob * 0.6));
      this.lanceVisX += (goalX - this.lanceVisX) * 0.18;
      this.lanceVisY += (goalY - this.lanceVisY) * 0.18;
      const tipX = this.lanceVisX;
      const tipY = this.lanceVisY;
      const baseX = 74;
      const baseY = 98;
      this.lanceOuterPoly.setAttribute("points", `${baseX - 5.2},${baseY} ${baseX + 5.2},${baseY} ${tipX.toFixed(2)},${tipY.toFixed(2)}`);
      this.lanceMidPoly.setAttribute("points", `${baseX - 3.0},${baseY} ${baseX + 3.0},${baseY} ${tipX.toFixed(2)},${tipY.toFixed(2)}`);
      this.lanceHighlightPoly.setAttribute("points", `${baseX - 1.3},${baseY} ${baseX + 1.3},${baseY} ${tipX.toFixed(2)},${tipY.toFixed(2)}`);
      this.lanceTipGlow.setAttribute("cx", tipX.toFixed(2));
      this.lanceTipGlow.setAttribute("cy", tipY.toFixed(2));
    } else {
      this.lanceSvgEl.style.display = "none";
    }

    this.drawArcherArrows(world);
    this.drawCrystalBall(world);
  }

  /** Render incoming red-fletched SHAPES.CMP arrow volleys across the viewport (MAIN.EXE:0x3C94). */
  private drawArcherArrows(world: WorldState): void {
    const ctx = this.arrowsCtx;
    const w = this.arrowsCanvas.width;
    const h = this.arrowsCanvas.height;

    if (world.archerArrowTimer <= 0 || world.archerArrowSprite === 0) {
      if (this.arrowsActive) {
        ctx.clearRect(0, 0, w, h);
        this.arrowsActive = false;
      }
      return;
    }

    // Refresh arrow volley positions at ~20 Hz so individual arrows read clearly even on high-Hz displays
    if (this.arrowsActive && (this.arrowsFrameDiv++ % 3) !== 0) {
      return;
    }

    const spriteId = world.archerArrowSprite & 0x7f;
    const mirror = (world.archerArrowSprite & 0x80) !== 0;
    const img = spriteId === 0x0e ? this.archerArrowAngleImg : this.archerArrowFrontImg;
    if (!img.complete || img.naturalWidth === 0) return;

    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    const count = Math.random() < 0.5 ? 2 : 3;
    for (let i = 0; i < count; i++) {
      const ax = Math.floor(Math.random() * (w - 16));
      const ay = Math.floor(Math.random() * (h - 22));
      if (mirror) {
        ctx.save();
        ctx.translate(ax + img.naturalWidth, ay);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, 0);
        ctx.restore();
      } else {
        ctx.drawImage(img, ax, ay);
      }
    }
    this.arrowsActive = true;
  }

  /** Enchanted Crystal Ball scrying orb — atmospheric magical glints, zero aviation radar clutter. */
  private drawCrystalBall(world: WorldState): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = w / 2 - 2;
    const player = world.entities[0];

    ctx.clearRect(0, 0, w, h);

    // Deep mystical amethyst/indigo crystal sphere
    const grad = ctx.createRadialGradient(cx - 14, cy - 14, 3, cx, cy, r);
    grad.addColorStop(0, "#2f2448");
    grad.addColorStop(0.55, "#151228");
    grad.addColorStop(1, "#070612");
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle specular glass highlight on top-left of crystal
    const sheen = ctx.createRadialGradient(cx - 15, cy - 16, 1, cx - 15, cy - 16, 18);
    sheen.addColorStop(0, "rgba(255, 240, 215, 0.24)");
    sheen.addColorStop(1, "rgba(255, 240, 215, 0)");
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Entities rotated into dragon-facing frame
    const yawRad = player.yaw * BAM16_TO_RAD;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const range = 18000;

    for (let slot = 2; slot < world.entities.length; slot += 2) {
      const e = world.entities[slot];
      if (e.active === 0) continue;
      const dx = e.x - player.x;
      const dz = e.z - player.z;
      const rx = (dx * cosY - dz * sinY) / range;
      const ry = (dx * sinY + dz * cosY) / range;
      const mag = Math.hypot(rx, ry);
      const scale = mag > 0.86 ? 0.86 / mag : 1;
      const px = cx + rx * scale * r;
      const py = cy - ry * scale * r;

      if (e.typeId >= 60) {
        // Castle / Watchtower: warm antique gold diamond
        ctx.fillStyle = "#d8b262";
        ctx.beginPath();
        ctx.moveTo(px, py - 3.5);
        ctx.lineTo(px + 3.5, py);
        ctx.lineTo(px, py + 3.5);
        ctx.lineTo(px - 3.5, py);
        ctx.closePath();
        ctx.fill();
      } else if (e.typeId < 3) {
        // Allied dragon: soft emerald spark
        ctx.fillStyle = "#62e68c";
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Hostile dragon: glowing crimson ember
        const glow = ctx.createRadialGradient(px, py, 0.5, px, py, 6);
        glow.addColorStop(0, "#ff6050");
        glow.addColorStop(0.5, "rgba(255, 60, 40, 0.6)");
        glow.addColorStop(1, "rgba(255, 40, 20, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffd0b8";
        ctx.beginPath();
        ctx.arc(px, py, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Center rider spark
    ctx.fillStyle = "#f4e2b8";
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx + 3, cy + 3);
    ctx.lineTo(cx, cy + 1.5);
    ctx.lineTo(cx - 3, cy + 3);
    ctx.closePath();
    ctx.fill();
  }

  private showOutcome(world: WorldState): void {
    const map: Record<MissionOutcome, [string, string]> = {
      playing: ["", ""],
      victory: [
        "MISSION ACCOMPLISHED!",
        `Solamnia honors your courage! Foes vanquished: ${world.missionKills + world.pendingKills} · Strongholds razed: ${world.structuresDestroyed}.`,
      ],
      failed: [
        "MISSION FAILED",
        "The enemy escaped beyond your reach. Return to the skies and try once more.",
      ],
      crashed_land: [
        "STRUCK THE EARTH!",
        "Slow your mount's wings before touching down to land safely.",
      ],
      crashed_water: [
        "LOST TO THE DEEP!",
        "Your dragon plunged into the waves at lethal speed.",
      ],
      rider_killed: [
        "KNIGHT FALLEN IN BATTLE",
        "Your knight succumbed to enemy blows. Press [H] to apply Keoghtom's Ointment.",
      ],
      mount_killed: [
        "DRAGON MOUNT SLAIN",
        "Your noble mount fell in battle. Press [M] to heal your dragon with ointment.",
      ],
    };
    const [title, desc] = map[world.outcome];
    this.outcomeTitle.textContent = title;
    this.outcomeDesc.textContent = desc;
    this.outcomeModal.style.display = "flex";
  }
}
