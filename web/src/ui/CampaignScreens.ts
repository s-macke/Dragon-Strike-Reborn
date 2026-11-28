import type { AssetSource } from "../assets/AssetSource";
import type { CampaignData, GameData } from "../assets/types";
import {
  createNewKnight,
  deleteSavedKnight,
  listOwnedItems,
  loadSavedKnights,
  MOUNT_TIER_LABELS,
  ORDER_NAMES,
  upsertSavedKnight,
  type FailureResolution,
  type KnightSave,
  type OrderInvitation,
  type VictoryResolution,
} from "../campaign/CampaignState";

export interface CampaignScreenCallbacks {
  onStartStory: (save: KnightSave) => void;
  onStartSkirmish: (missionId: number, mountTierOverride: number | null) => void;
  onLaunchBriefedMission: (scoutMode: boolean) => void;
  onRespondInvitation: (accept: boolean, newDragonName: string) => void;
  onContinueAfterVictory: () => void;
  onRetryAfterFailure: () => void;
  onReturnToTitle: () => void;
  onClearCachedDosFiles?: () => void;
  onUserGesture: () => void;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Full-screen AD&D Dragonlance UI screens for:
 *  - Title Screen with two clear primary modes: Story Campaign & Mission Select
 *  - Order Advancement Ceremony (Crown -> Sword / Sword -> Rose)
 *  - Pre-Mission Briefing (BRIEF*.png + DF.TXT) + Map of Krynn (KRYNN.png) + Scout Terrain option
 *  - Post-Mission Victory Debriefing, Knighthood Promotions (BRIEFR), Awards, Mount Upgrades & Campaign Endings (BRIEFS)
 *  - Post-Mission Defeat / Death Screen (DIEOTTK.png + GAME.TXT)
 */
export class CampaignScreens {
  private readonly root: HTMLElement;
  private readonly assets: AssetSource;
  private readonly gameData: GameData;
  private readonly campaign: CampaignData;
  private readonly cb: CampaignScreenCallbacks;

  constructor(
    appRoot: HTMLElement,
    assets: AssetSource,
    gameData: GameData,
    campaign: CampaignData,
    cb: CampaignScreenCallbacks
  ) {
    this.assets = assets;
    this.gameData = gameData;
    this.campaign = campaign;
    this.cb = cb;

    this.root = document.createElement("div");
    this.root.className = "campaign-overlay";
    this.root.style.display = "none";
    this.root.addEventListener("pointerdown", () => this.cb.onUserGesture());
    appRoot.appendChild(this.root);
  }

  hide(): void {
    this.root.style.display = "none";
    this.root.innerHTML = "";
  }

  isVisible(): boolean {
    return this.root.style.display !== "none";
  }

  /** Step 1: Clean Title Screen showing ONLY the two primary options: Story & Mission Select. */
  showTitle(_initialTab?: "story" | "missions"): void {
    this.root.style.display = "flex";
    this.root.innerHTML = `
      <div class="camp-shell camp-title-shell">
        <div class="camp-hero camp-hero-tall">
          <img class="camp-hero-img" src="${this.assets.getImageUrl("screens/TITLESN.png")}" alt="DragonStrike" />
          <div class="camp-hero-caption">
            <h1>DRAGONSTRIKE REBORN</h1>
            <p>AD&amp;D Dragonlance · Clean-Room 36.413 Hz Engine</p>
          </div>
        </div>

        <div class="camp-mode-tabs">
          <button class="camp-mode-btn" data-go="story">
            <span class="camp-mode-title">Story</span>
            <span class="camp-mode-sub">Full War of the Lance · Orders, Briefings, Promotions &amp; Saves</span>
          </button>
          <button class="camp-mode-btn" data-go="missions">
            <span class="camp-mode-title">Mission Select</span>
            <span class="camp-mode-sub">Choose any of the 24 Scenarios &amp; any Dragon Mount</span>
          </button>
        </div>
        ${
          this.assets.isLocalDosBundle && this.cb.onClearCachedDosFiles
            ? `<div style="text-align:center;margin-top:8px;"><button class="hud-btn" data-act="clear-dos-cache" title="Remove cached DOS files from this browser and pick a different folder or ZIP">Change / Clear Cached DOS Files</button></div>`
            : ""
        }
      </div>
    `;

    this.root.querySelector('[data-go="story"]')?.addEventListener("click", () => this.showStoryMenu());
    this.root.querySelector('[data-go="missions"]')?.addEventListener("click", () => this.showMissionSelectMenu());
    this.root.querySelector('[data-act="clear-dos-cache"]')?.addEventListener("click", () => this.cb.onClearCachedDosFiles?.());
  }

  /** Step 2A: Story Campaign screen — Enlist new Knight (name/dragon) or Continue saved Knight. */
  showStoryMenu(): void {
    this.root.style.display = "flex";
    const saves = loadSavedKnights();

    const savesHtml =
      saves.length === 0
        ? `<div class="camp-empty">No Knights recorded yet. Enlist a new Knight of Solamnia on the left to begin the War of the Lance.</div>`
        : `<div class="camp-save-list">
            ${saves
              .map((s) => {
                const rank = this.campaign.ranks[s.rankIdx] ?? "Knight";
                const mTitle =
                  s.completedEnding !== null
                    ? `Campaign Won (${s.completedEnding.toUpperCase()})`
                    : `M${String(s.missionId).padStart(2, "0")} — ${this.campaign.official_titles[s.missionId] ?? ""}`;
                return `
                  <div class="camp-save-row">
                    <div class="camp-save-info">
                      <div class="camp-save-name">${escapeHtml(s.knightName)} &amp; ${escapeHtml(s.dragonName)}</div>
                      <div class="camp-save-meta">${escapeHtml(rank)} · ${escapeHtml(ORDER_NAMES[s.order])} · ${escapeHtml(MOUNT_TIER_LABELS[s.mountTier] ?? "")}</div>
                      <div class="camp-save-meta">${escapeHtml(mTitle)} · ${s.missionsCompleted} sorties · ${s.totalKills} foes slain</div>
                    </div>
                    <div class="camp-save-actions">
                      ${s.completedEnding === null ? `<button class="hud-btn hud-btn-gold" data-continue="${escapeHtml(s.id)}">Continue</button>` : ""}
                      <button class="hud-btn" data-delete="${escapeHtml(s.id)}" title="Remove save">✕</button>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>`;

    this.root.innerHTML = `
      <div class="camp-shell camp-title-shell">
        <div class="camp-header">
          <h2>STORY CAMPAIGN</h2>
          <button class="hud-btn" data-act="back">← Back</button>
        </div>

        <div class="camp-two-col">
          <div class="camp-box">
            <h3>New Knight of Solamnia</h3>
            <p class="camp-desc">Begin at Mission 01 (<i>Snow Blind</i>) on Sancrist Isle as a Squire of the Crown riding a Young Bronze Dragon. Earn promotions, magic items, and invitations to the Orders of the Sword and Rose.</p>
            <label class="field-lbl">Knight's Name</label>
            <input type="text" class="field-select camp-knight-name" value="Sir Solamnus" maxlength="24" />
            <label class="field-lbl">Bronze Dragon's Name</label>
            <input type="text" class="field-select camp-dragon-name" value="Sirdar" maxlength="20" />
            <button class="hud-btn hud-btn-gold hud-btn-lg camp-full-btn" data-act="new-story">Begin Story Campaign</button>
          </div>
          <div class="camp-box">
            <h3>Saved Knights</h3>
            ${savesHtml}
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="back"]')?.addEventListener("click", () => this.showTitle());
    this.root.querySelector<HTMLButtonElement>('[data-act="new-story"]')?.addEventListener("click", () => {
      const kName = this.root.querySelector<HTMLInputElement>(".camp-knight-name")?.value ?? "Sir Solamnus";
      const dName = this.root.querySelector<HTMLInputElement>(".camp-dragon-name")?.value ?? "Sirdar";
      const fresh = createNewKnight(kName, dName);
      upsertSavedKnight(fresh);
      this.cb.onStartStory(fresh);
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-continue]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.continue;
        const found = loadSavedKnights().find((s) => s.id === id);
        if (found) this.cb.onStartStory(found);
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-delete]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delete;
        if (id) {
          deleteSavedKnight(id);
          this.showStoryMenu();
        }
      });
    });
  }

  /** Step 2B: Mission Select screen — Choose any of the 24 scenarios & any Dragon Mount. */
  showMissionSelectMenu(): void {
    this.root.style.display = "flex";
    const missionOpts = this.gameData.missions
      .map((m) => {
        const idStr = String(m.mission_id).padStart(2, "0");
        return `<option value="${m.mission_id}" ${m.mission_id === 1 ? "selected" : ""}>M${idStr} — ${escapeHtml(m.name)} (${escapeHtml(m.terrain_theme_label)})</option>`;
      })
      .join("");

    this.root.innerHTML = `
      <div class="camp-shell camp-title-shell">
        <div class="camp-header">
          <h2>MISSION SELECT</h2>
          <button class="hud-btn" data-act="back">← Back</button>
        </div>

        <div class="camp-box camp-skirmish-box">
          <h3>Choose Scenario &amp; Dragon Mount</h3>
          <p class="camp-desc">Jump straight into flight combat on any original scenario (M00–M23) with automatic era-appropriate gear or any Bronze, Silver, or Gold Dragon mount.</p>
          <div class="camp-skirmish-grid">
            <div>
              <label class="field-lbl">Scenario (MISSION.DAT 00–23)</label>
              <select class="field-select camp-mission-sel">${missionOpts}</select>
            </div>
            <div>
              <label class="field-lbl">Dragon Mount</label>
              <select class="field-select camp-mount-sel">
                <option value="auto">Campaign Default (Auto by Mission)</option>
                <option value="0">Young Bronze (Sirdar) — Lightning / Repulsion</option>
                <option value="1">Adult Bronze — Lightning / Repulsion</option>
                <option value="2">Young Silver — Frost Cone / Paralyze</option>
                <option value="3">Adult Silver — Frost Cone / Paralyze</option>
                <option value="4">Young Gold (Dolce) — Fire / Chlorine Gas</option>
                <option value="5">Adult Gold — Fire / Chlorine Gas</option>
              </select>
            </div>
          </div>
          <div class="camp-actions-row">
            <button class="hud-btn hud-btn-gold hud-btn-lg" data-act="launch-skirmish">Take Flight</button>
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="back"]')?.addEventListener("click", () => this.showTitle());
    this.root.querySelector<HTMLButtonElement>('[data-act="launch-skirmish"]')?.addEventListener("click", () => {
      const mid = Number(this.root.querySelector<HTMLSelectElement>(".camp-mission-sel")?.value ?? 1);
      const mv = this.root.querySelector<HTMLSelectElement>(".camp-mount-sel")?.value ?? "auto";
      this.cb.onStartSkirmish(mid, mv === "auto" ? null : Number(mv));
    });
  }

  /** Show Order of the Sword / Order of the Rose Invitation Ceremony (MAIN.EXE:0x25cc / 0x2662). */
  showOrderInvitation(save: KnightSave, inv: OrderInvitation): void {
    this.root.style.display = "flex";
    const defaultDragon = inv.targetOrder === 1 ? "Silvara" : "Dolce";
    const stayMission = save.missionId;
    const stayTitle = this.campaign.official_titles[stayMission] ?? `Mission ${stayMission}`;
    const questTitle = this.campaign.official_titles[inv.questMissionId] ?? `Mission ${inv.questMissionId}`;

    this.root.innerHTML = `
      <div class="camp-shell">
        <div class="camp-header">
          <h2>INVITATION TO THE ${escapeHtml(inv.targetOrderName.toUpperCase())}</h2>
          <span class="camp-badge">${escapeHtml(save.knightName)} · ${escapeHtml(ORDER_NAMES[save.order])}</span>
        </div>

        <div class="camp-brief-grid">
          <div class="camp-art-col">
            <img class="camp-painting" src="${this.assets.getImageUrl("screens/BRIEFR.png")}" alt="Knighthood Ceremony" />
            <div class="camp-dossier">
              <div><b>New Order:</b> ${escapeHtml(inv.targetOrderName)}</div>
              <div><b>New Mount:</b> ${escapeHtml(inv.newMountLabel)}</div>
              <div><b>Initiation Quest:</b> M${String(inv.questMissionId).padStart(2, "0")} — ${escapeHtml(questTitle)}</div>
            </div>
          </div>

          <div class="camp-text-col">
            <pre class="camp-scroll-text">${escapeHtml(inv.invitationText)}</pre>
            <label class="field-lbl">Name Your New ${escapeHtml(inv.newMountLabel)}</label>
            <input type="text" class="field-select camp-new-dragon" value="${defaultDragon}" maxlength="20" />
          </div>
        </div>

        <div class="camp-actions-row">
          <button class="hud-btn hud-btn-gold hud-btn-lg" data-act="accept">
            Accept &amp; Join ${escapeHtml(inv.targetOrderName)}
          </button>
          <button class="hud-btn" data-act="decline">
            Remain ${escapeHtml(ORDER_NAMES[save.order])} (Fly M${String(stayMission).padStart(2, "0")} — ${escapeHtml(stayTitle)})
          </button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="accept"]')?.addEventListener("click", () => {
      const name = this.root.querySelector<HTMLInputElement>(".camp-new-dragon")?.value ?? defaultDragon;
      this.cb.onRespondInvitation(true, name);
    });
    this.root.querySelector('[data-act="decline"]')?.addEventListener("click", () => {
      this.cb.onRespondInvitation(false, save.dragonName);
    });
  }

  /** Show Pre-Mission Briefing (BRIEF*.png + DF.TXT) & Map of Krynn (KRYNN.png) with optional Scout Terrain. */
  showBriefing(save: KnightSave): void {
    this.root.style.display = "flex";
    const mid = save.missionId;
    const mDef = this.gameData.missions[mid] ?? this.gameData.missions[1];
    const title = this.campaign.official_titles[mid] ?? mDef.name;
    const letter = this.campaign.brief_letters[mid] ?? "A";
    const briefText = this.campaign.df_records[mid] ?? "Prepare for your sortie across Krynn.";
    const rank = this.campaign.ranks[save.rankIdx] ?? "Knight";
    const items = listOwnedItems(save.itemsMask);

    // Map marker percentage on 320x200 KRYNN.CMP
    const mxPct = ((mDef.map_center.x / 320) * 100).toFixed(2);
    const myPct = ((mDef.map_center.y / 200) * 100).toFixed(2);
    const canScout = mid >= 1 && mid <= 22 && mid !== 4;

    this.root.innerHTML = `
      <div class="camp-shell">
        <div class="camp-header">
          <h2>MISSION ${String(mid).padStart(2, "0")} — ${escapeHtml(title.toUpperCase())}</h2>
          <span class="camp-badge">${escapeHtml(save.knightName)} · ${escapeHtml(rank)} · ${escapeHtml(save.dragonName)} (${escapeHtml(MOUNT_TIER_LABELS[save.mountTier] ?? "")})</span>
        </div>

        <div class="camp-brief-grid">
          <div class="camp-art-col">
            <img class="camp-painting" src="${this.assets.getImageUrl(`screens/BRIEF${letter}.png`)}" alt="Mission Briefing" />
            <div class="camp-krynn-wrap" title="Map of Krynn — Mission Sector (${mDef.map_center.x}, ${mDef.map_center.y})">
              <img class="camp-krynn-img" src="${this.assets.getImageUrl("screens/KRYNN.png")}" alt="Map of Krynn" />
              <div class="camp-krynn-pin" style="left:${mxPct}%;top:${myPct}%;"></div>
              <div class="camp-krynn-lbl">MAP OF KRYNN · ${escapeHtml(mDef.terrain_theme_label.toUpperCase())}</div>
            </div>
          </div>

          <div class="camp-text-col">
            <pre class="camp-scroll-text">${escapeHtml(briefText)}</pre>
            <div class="camp-dossier">
              <div><b>Order:</b> ${escapeHtml(ORDER_NAMES[save.order])} · <b>Rider HP:</b> ${save.riderHp}/${save.riderMaxHp} · <b>Mount HP:</b> ${save.mountHp} · <b>Salves:</b> ${save.ointments}</div>
              <div><b>Relics:</b> ${escapeHtml(items.join(", "))}</div>
            </div>
          </div>
        </div>

        <div class="camp-actions-row">
          <button class="hud-btn hud-btn-gold hud-btn-lg" data-act="fly">Take Flight!</button>
          ${canScout ? `<button class="hud-btn" data-act="scout" title="High-speed peaceful recon flyover before the mission">Preview Landscape (Scout)</button>` : ""}
          <button class="hud-btn" data-act="title">Return to Title</button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="fly"]')?.addEventListener("click", () => this.cb.onLaunchBriefedMission(false));
    this.root.querySelector('[data-act="scout"]')?.addEventListener("click", () => this.cb.onLaunchBriefedMission(true));
    this.root.querySelector('[data-act="title"]')?.addEventListener("click", () => this.cb.onReturnToTitle());
  }

  /** Show Post-Mission Victory Debriefing, Promotions (BRIEFR), Awards, Mount Upgrades & Campaign Endings (BRIEFS). */
  showVictory(res: VictoryResolution): void {
    this.root.style.display = "flex";
    const mid = res.completedMissionId;
    const title = this.campaign.official_titles[mid] ?? `Mission ${mid}`;
    const artSrc = res.campaignEnding
      ? this.assets.getImageUrl("screens/BRIEFS.png")
      : res.promoted
        ? this.assets.getImageUrl("screens/BRIEFR.png")
        : this.assets.getImageUrl(`screens/BRIEF${this.campaign.brief_letters[mid] ?? "A"}.png`);

    const sections: string[] = [];
    sections.push(`<div class="camp-event-block"><h4>Debriefing — ${escapeHtml(title)}</h4><pre class="camp-scroll-text">${escapeHtml(res.debriefText)}</pre></div>`);

    if (res.promoted) {
      sections.push(`
        <div class="camp-event-block camp-event-gold">
          <h4>Knighthood Promotion!</h4>
          <p>Promoted from <b>${escapeHtml(res.promoted.oldRank)}</b> to <b>${escapeHtml(res.promoted.newRank)}</b> (+${res.promoted.hpGain} Max Rider HP!)</p>
        </div>
      `);
    }

    if (res.award) {
      sections.push(`
        <div class="camp-event-block camp-event-gold">
          <h4>Reward — ${escapeHtml(res.award.name)}</h4>
          <pre class="camp-scroll-text">${escapeHtml(res.award.text)}</pre>
        </div>
      `);
    }

    if (res.mountUpgrade) {
      sections.push(`
        <div class="camp-event-block camp-event-gold">
          <h4>New Dragon Mount — ${escapeHtml(res.mountUpgrade.newLabel)}</h4>
          <pre class="camp-scroll-text">${escapeHtml(res.mountUpgrade.text)}</pre>
        </div>
      `);
    }

    if (res.campaignEnding) {
      sections.push(`
        <div class="camp-event-block camp-event-ending">
          <h4>${escapeHtml(res.campaignEnding.title)}</h4>
          <pre class="camp-scroll-text">${escapeHtml(res.campaignEnding.text)}</pre>
        </div>
      `);
    }

    this.root.innerHTML = `
      <div class="camp-shell">
        <div class="camp-header">
          <h2>${res.campaignEnding ? escapeHtml(res.campaignEnding.title) : "MISSION ACCOMPLISHED!"}</h2>
          <span class="camp-badge">${escapeHtml(res.nextSave.knightName)} · Progress Saved</span>
        </div>

        <div class="camp-brief-grid">
          <div class="camp-art-col">
            <img class="camp-painting" src="${artSrc}" alt="Victory" />
            <div class="camp-dossier">
              <div><b>Rank:</b> ${escapeHtml(this.campaign.ranks[res.nextSave.rankIdx] ?? "Knight")}</div>
              <div><b>Mount:</b> ${escapeHtml(res.nextSave.dragonName)} (${escapeHtml(MOUNT_TIER_LABELS[res.nextSave.mountTier] ?? "")})</div>
              <div><b>Sorties Won:</b> ${res.nextSave.missionsCompleted} · <b>Total Kills:</b> ${res.nextSave.totalKills}</div>
            </div>
          </div>

          <div class="camp-text-col camp-victory-stack">
            ${sections.join("")}
          </div>
        </div>

        <div class="camp-actions-row">
          ${
            res.campaignEnding
              ? `<button class="hud-btn hud-btn-gold hud-btn-lg" data-act="title">Return to Title Screen</button>`
              : `<button class="hud-btn hud-btn-gold hud-btn-lg" data-act="next">Continue to Next Mission</button>
                 <button class="hud-btn" data-act="title">Save &amp; Return to Title</button>`
          }
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="next"]')?.addEventListener("click", () => this.cb.onContinueAfterVictory());
    this.root.querySelector('[data-act="title"]')?.addEventListener("click", () => this.cb.onReturnToTitle());
  }

  /** Show Post-Mission Failure / Death Screen (DIEOTTK.png + GAME.TXT[1..4] + GAME.TXT[5 + mission]). */
  showFailure(save: KnightSave, res: FailureResolution): void {
    this.root.style.display = "flex";
    const title = this.campaign.official_titles[res.missionId] ?? `Mission ${res.missionId}`;

    this.root.innerHTML = `
      <div class="camp-shell">
        <div class="camp-header">
          <h2>${escapeHtml(res.causeTitle)}</h2>
          <span class="camp-badge">M${String(res.missionId).padStart(2, "0")} — ${escapeHtml(title)}</span>
        </div>

        <div class="camp-brief-grid">
          <div class="camp-art-col">
            <img class="camp-painting" src="${this.assets.getImageUrl("screens/DIEOTTK.png")}" alt="Defeat" />
            <div class="camp-dossier">
              <div><b>Knight:</b> ${escapeHtml(save.knightName)}</div>
              <div>Your pre-mission record has been preserved so you may attempt the sortie again.</div>
            </div>
          </div>

          <div class="camp-text-col">
            ${res.causeText ? `<pre class="camp-scroll-text">${escapeHtml(res.causeText)}</pre>` : ""}
            <pre class="camp-scroll-text">${escapeHtml(res.failureText)}</pre>
          </div>
        </div>

        <div class="camp-actions-row">
          <button class="hud-btn hud-btn-gold hud-btn-lg" data-act="retry">Retry Mission</button>
          <button class="hud-btn" data-act="title">Return to Title</button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="retry"]')?.addEventListener("click", () => this.cb.onRetryAfterFailure());
    this.root.querySelector('[data-act="title"]')?.addEventListener("click", () => this.cb.onReturnToTitle());
  }
}
