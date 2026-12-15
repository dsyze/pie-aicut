import type { MappieProject } from "@mappie/schema";

export async function saveBeforeProjectSwitch(opts: {
  loaded: boolean;
  project: MappieProject;
  currentPath: string | null;
  targetPath: string;
  windows: boolean;
  snapshot: () => void;
  saveFile: (path: string) => Promise<boolean>;
}) {
  const normalize = (p: string) => {
    const path = p.trim().replace(/\\/g, "/").replace(/\/+$/, "");
    return opts.windows ? path.toLowerCase() : path;
  };
  const { currentPath, targetPath, project } = opts;
  if (!opts.loaded || (currentPath && normalize(currentPath) === normalize(targetPath))) return;
  let autoSaved = false;
  try {
    opts.snapshot();
    autoSaved = true;
  } catch {
    // Browser storage can be full. A bound file has its own independent save result.
  }
  if (currentPath) {
    try {
      autoSaved = await opts.saveFile(currentPath);
    } catch {
      autoSaved = false;
    }
  }
  return { id: project.meta.id, title: project.meta.title, filePath: currentPath, autoSaved };
}
