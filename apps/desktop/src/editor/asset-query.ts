import type { AssetKind, AssetRecord, AssetSource } from "@mappie/schema";

/** BGM, SFX, and Sticker are media roles, not manifest kinds. Keep untagged videos out of role queries. */
export function assetQuery(params: Record<string, unknown>) {
  const role = params.kind === "bgm" || params.kind === "sfx" || params.kind === "sticker" ? params.kind : undefined;
  const kind: AssetKind | undefined = role ? "media" :
    typeof params.kind === "string" ? params.kind as AssetKind : undefined;
  const source = typeof params.source === "string" ? params.source as AssetSource : undefined;
  const q = typeof params.query === "string" ? params.query : params.q;
  const query = typeof q === "string" ? q.trim().toLowerCase() : "";
  const filter = (assets: readonly AssetRecord[]) => assets.filter((a) => {
    if (kind && a.kind !== kind) return false;
    if (source && source !== a.source) return false;
    if (role && !(a.id.toLowerCase().startsWith(role + "-") ||
        a.tags.some(t => t.toLowerCase() === role) || (role === "sfx" && a.sfxCategory))) return false;
    return !query || [a.id, a.name, a.uri, a.description, a.mood, ...a.tags]
      .join(" ").toLowerCase().includes(query);
  });
  return { kind, source, filter };
}
