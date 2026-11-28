import { validateDosFiles } from "../assets/dosDecoders";
import { saveCachedDosFiles } from "../assets/LocalDataAssetSource";
import { extractZipFiles } from "../assets/zipReader";

interface FileEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: FileEntryLike[]) => void, err?: (e: unknown) => void) => void };
}

async function collectFilesFromEntry(entry: FileEntryLike, out: File[]): Promise<void> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
    out.push(file);
  } else if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    while (true) {
      const batch = await new Promise<FileEntryLike[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (batch.length === 0) break;
      for (const child of batch) {
        await collectFilesFromEntry(child, out);
      }
    }
  }
}

async function filesToDosMap(fileList: File[]): Promise<Map<string, Uint8Array>> {
  const map = new Map<string, Uint8Array>();
  for (const file of fileList) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".zip")) {
      const buf = await file.arrayBuffer();
      const extracted = await extractZipFiles(buf);
      for (const [k, v] of extracted.entries()) {
        map.set(k, v);
      }
    } else {
      const base = file.name.split(/[/\\]/).pop()?.toUpperCase() ?? "";
      if (!base) continue;
      const buf = await file.arrayBuffer();
      map.set(base, new Uint8Array(buf));
    }
  }
  return map;
}

/**
 * Zero-install browser loader shown on GitHub Pages (when ./assets/game_data.json is not bundled).
 * Lets the player select or drag-and-drop their own MS-DOS DragonStrike v1.1 folder or .zip archive,
 * validates required files, caches them locally in IndexedDB, and resolves with the file map.
 */
export function promptForLocalDosFiles(appRoot: HTMLElement): Promise<Map<string, Uint8Array>> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "campaign-overlay";
    overlay.innerHTML = `
      <div class="camp-shell camp-title-shell">
        <div class="camp-header">
          <h2>DRAGONSTRIKE REBORN</h2>
          <span class="camp-badge">Zero-Install Browser Engine · Clean-Room Edition</span>
        </div>

        <p class="camp-desc">
          This web client contains <b>no copyrighted SSI / Westwood binaries</b>. To take flight directly in your browser,
          provide your own legal copy of the original <b>MS-DOS DragonStrike v1.1</b> game files (either the folder or a <code>.zip</code> archive).
        </p>

        <div class="loader-dropzone" tabindex="0">
          <div class="loader-drop-icon">🐉</div>
          <div class="loader-drop-title">Drop your DragonStrike v1.1 folder or <code>.zip</code> here</div>
          <div class="loader-drop-sub">Decoded 100% locally in your browser · Never uploaded · Cached in IndexedDB for instant reload</div>

          <div class="camp-actions-row">
            <button class="hud-btn hud-btn-gold hud-btn-lg" data-act="pick-folder">Select Game Folder</button>
            <button class="hud-btn hud-btn-lg" data-act="pick-zip">Select .ZIP Archive</button>
          </div>
        </div>

        <div class="loader-status" style="display:none;"></div>

        <input type="file" class="loader-folder-input" webkitdirectory directory multiple style="display:none;" />
        <input type="file" class="loader-zip-input" accept=".zip,application/zip" multiple style="display:none;" />

        <div class="camp-dossier" style="margin-top:14px;">
          <div><b>Expected files:</b> <code>MAIN.EXE</code>, <code>MATH.EXE</code>, <code>VGA.EXE</code>, <code>MISSION.DAT</code>, <code>KRYNN.CMP</code>, <code>PAL.CMP</code>, <code>TERRAIN.COL</code>, <code>DF.TXT</code>, <code>GAME.TXT</code>, <code>DRAKE*88.CMP</code>, <code>MOUNT0..2.CMP</code>, <code>BRIEF*.CMP</code>, <code>DSTUNE1..8.MUS</code>, <code>WESTWOOD.SND</code>.</div>
        </div>
      </div>
    `;
    appRoot.appendChild(overlay);

    const dropzone = overlay.querySelector<HTMLElement>(".loader-dropzone")!;
    const statusEl = overlay.querySelector<HTMLElement>(".loader-status")!;
    const folderInput = overlay.querySelector<HTMLInputElement>(".loader-folder-input")!;
    const zipInput = overlay.querySelector<HTMLInputElement>(".loader-zip-input")!;

    const setStatus = (msg: string, isError = false) => {
      statusEl.style.display = "block";
      statusEl.className = isError ? "loader-status loader-status-err" : "loader-status";
      statusEl.textContent = msg;
    };

    const handleFiles = async (files: File[]) => {
      if (files.length === 0) return;
      setStatus(`Reading ${files.length} file(s)...`);
      try {
        const dosMap = await filesToDosMap(files);
        const missing = validateDosFiles(dosMap);
        if (missing.length > 0) {
          const preview = missing.slice(0, 8).join(", ") + (missing.length > 8 ? ` (+${missing.length - 8} more)` : "");
          setStatus(`Missing required DragonStrike v1.1 files (${missing.length}): ${preview}`, true);
          return;
        }
        setStatus(`Verified ${dosMap.size} DOS files — caching locally and preparing Krynn...`);
        await saveCachedDosFiles(dosMap);
        overlay.remove();
        resolve(dosMap);
      } catch (err) {
        setStatus(`Could not read files: ${String(err)}`, true);
      }
    };

    overlay.querySelector('[data-act="pick-folder"]')?.addEventListener("click", () => folderInput.click());
    overlay.querySelector('[data-act="pick-zip"]')?.addEventListener("click", () => zipInput.click());

    folderInput.addEventListener("change", () => {
      void handleFiles(Array.from(folderInput.files ?? []));
    });
    zipInput.addEventListener("change", () => {
      void handleFiles(Array.from(zipInput.files ?? []));
    });

    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("drag-over");
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("drag-over");
    });
    dropzone.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropzone.classList.remove("drag-over");
      const items = e.dataTransfer?.items;
      if (items && items.length > 0) {
        const collected: File[] = [];
        const entries: FileEntryLike[] = [];
        for (let i = 0; i < items.length; i++) {
          const item = items[i] as DataTransferItem & { webkitGetAsEntry?: () => FileEntryLike | null };
          const entry = item.webkitGetAsEntry?.();
          if (entry) entries.push(entry);
          else {
            const f = item.getAsFile();
            if (f) collected.push(f);
          }
        }
        for (const entry of entries) {
          await collectFilesFromEntry(entry, collected);
        }
        void handleFiles(collected);
      } else if (e.dataTransfer?.files) {
        void handleFiles(Array.from(e.dataTransfer.files));
      }
    });
  });
}
