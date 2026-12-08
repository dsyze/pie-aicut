import {
  DOWNLOADABLE_OFFICIAL_ASSETS,
  MAP_KIT_ASSETS,
  type AssetRecord,
} from "@mappie/schema";

const OFFICIAL_ASSET_ENTRY_BY_ID: ReadonlyMap<string, string> = new Map(
  [...DOWNLOADABLE_OFFICIAL_ASSETS, ...MAP_KIT_ASSETS]
    .filter((a) => Boolean(a.entry))
    .map((a) => [a.id, a.entry!]),
);

const FONT_FALLBACK_BY_ID: Readonly<Record<string, { family: string; weight: string }>> = {
  "font-noto-serif-sc": { family: "Noto Serif SC", weight: "200 900" },
  "font-noto-sans-sc": { family: "Noto Sans SC", weight: "100 900" },
  "font-lxgw-wenkai": { family: "LXGW WenKai", weight: "400 700" },
  "font-smiley-sans": { family: "Smiley Sans", weight: "400 700" },
  "font-inter": { family: "Inter", weight: "100 900" },
  "font-jetbrains-mono": { family: "JetBrains Mono", weight: "100 800" },
};

const loadedFaces = new Map<string, { uri: string; face: FontFace }>();
const pendingFaces = new Map<string, Promise<string | null>>();

export function resolveAssetStoreUrl(uriOrPath: string): string {
  const trimmed = uriOrPath.trim();
  const m = trimmed.match(/^asset:\/\/(official|local|community)\/(.+)$/i);
  if (!m) return trimmed;
  const scope = m[1]!.toLowerCase();
  let subPath = m[2]!.replace(/^\/+/, "");
  // Bare `asset://official/<id>` shorthand → auto-append known `entry` filename (e.g. `.mp3` / `.woff2`)
  if (scope === "official" && !subPath.includes("/")) {
    const entry = OFFICIAL_ASSET_ENTRY_BY_ID.get(subPath);
    if (entry) {
      subPath = `${subPath}/${entry.replace(/^\/+/, "")}`;
    }
  }
  const relPath = `${scope}/${subPath}`;

  const isLocalHttpServer =
    typeof window !== "undefined" &&
    window.location?.protocol === "http:" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  if (isLocalHttpServer) {
    return `/asset-store/${relPath}`;
  }
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (isTauri) {
    const isWin = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
    return isWin
      ? `http://mappie-tile.localhost/asset/${relPath}`
      : `mappie-tile://localhost/asset/${relPath}`;
  }
  return `/asset-store/${relPath}`;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
      window.setTimeout(resolve, 16);
    } else {
      resolve();
    }
  });
}

/**
 * Load and register a single installed font asset without disturbing other loaded fonts.
 * Use this after installing one font; use `syncInstalledFontFaces` only with the full asset list.
 */
export async function ensureFontFaceLoaded(asset: AssetRecord): Promise<string | null> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") {
    return null;
  }
  if (asset.kind !== "font" || !asset.installed) {
    return null;
  }
  const fb = FONT_FALLBACK_BY_ID[asset.id];
  const family = asset.fontFamily || fb?.family;
  if (!family) return null;
  const weight = asset.weightRange || fb?.weight || "100 900";
  const fileRef = asset.entry ? `${asset.uri}/${asset.entry}` : asset.uri;
  const url = resolveAssetStoreUrl(fileRef);
  const cacheKey = `${asset.uri}|${url}|${family}|${weight}`;

  if (loadedFaces.has(cacheKey)) return null;

  let job = pendingFaces.get(cacheKey);
  if (!job) {
    job = (async () => {
      try {
        const face = new FontFace(family, `url("${url}")`, {
          weight,
          display: "swap",
        });
        await face.load();
        document.fonts.add(face);
        loadedFaces.set(cacheKey, { uri: asset.uri, face });
        return family;
      } catch {
        return null;
      } finally {
        pendingFaces.delete(cacheKey);
      }
    })();
    pendingFaces.set(cacheKey, job);
  }
  return job;
}

export async function syncInstalledFontFaces(assets: readonly AssetRecord[]): Promise<string[]> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") {
    return [];
  }

  const installedFonts = assets.filter((a) => a.kind === "font" && a.installed);
  const activeUris = new Set(installedFonts.map((a) => a.uri));

  for (const [key, entry] of loadedFaces.entries()) {
    if (!activeUris.has(entry.uri)) {
      document.fonts.delete(entry.face);
      loadedFaces.delete(key);
    }
  }

  // Load large CJK variable fonts sequentially with a frame yield between each font
  // so WebView2 / DirectWrite never stalls decoding 20+ MB of WOFF2 tables at once.
  const newlyLoaded: string[] = [];
  for (const asset of installedFonts) {
    const res = await ensureFontFaceLoaded(asset);
    if (res) {
      newlyLoaded.push(res);
      await yieldToMainThread();
    }
  }

  return newlyLoaded;
}
