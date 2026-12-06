import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

function serveExamplesPlugin(): Plugin {
  const examplesDir = resolve(import.meta.dirname, "../../examples");
  const mimeOf = (p: string): string => {
    const low = p.toLowerCase();
    if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
    if (low.endsWith(".png")) return "image/png";
    if (low.endsWith(".webp")) return "image/webp";
    if (low.endsWith(".mp3")) return "audio/mpeg";
    return "application/json; charset=utf-8";
  };
  const handler = (req: any, res: any, next: any) => {
    if (!req.url?.startsWith("/examples/")) return next();
    const rel = decodeURIComponent(req.url.replace("/examples/", "").split("?")[0]);
    const target = resolve(examplesDir, rel);
    if (!target.startsWith(examplesDir) || !existsSync(target)) return next();
    res.setHeader("Content-Type", mimeOf(target));
    res.end(readFileSync(target));
  };
  return {
    name: "serve-mappie-examples",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

function terrariumTileCachePlugin(): Plugin {
  const cacheRoot = resolve(import.meta.dirname, "../../.cache/terrarium");
  const prefix = "/tile-cache/terrarium/";
  const handler = async (req: any, res: any, next: any) => {
    const rawUrl = req.url?.split("?")[0] ?? "";
    if (!rawUrl.startsWith(prefix)) return next();
    const match = rawUrl.slice(prefix.length).match(/^(\d+)\/(\d+)\/(\d+)\.png$/);
    if (!match) {
      res.statusCode = 400;
      res.end("Invalid tile path");
      return;
    }
    const [, zStr, xStr, yStr] = match;
    const z = Number(zStr);
    if (!Number.isInteger(z) || z < 0 || z > 12) {
      res.statusCode = 400;
      res.end("Invalid zoom");
      return;
    }
    const cacheDir = resolve(cacheRoot, zStr!, xStr!);
    const cacheFile = resolve(cacheDir, `${yStr}.png`);
    if (existsSync(cacheFile)) {
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.end(readFileSync(cacheFile));
      return;
    }

    const remoteUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zStr}/${xStr}/${yStr}.png`;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(remoteUrl, { signal: AbortSignal.timeout(8000) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = Buffer.from(await resp.arrayBuffer());
        mkdirSync(cacheDir, { recursive: true });
        writeFileSync(cacheFile, buf);
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.end(buf);
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    res.statusCode = 502;
    res.end(`Tile fetch failed: ${String(lastErr)}`);
  };

  return {
    name: "terrarium-disk-cache",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serveExamplesPlugin(), terrariumTileCachePlugin()],
  clearScreen: false,
  server: {
    port: 5176,
    strictPort: true,
    fs: { allow: ["../.."] },
  },
  preview: {
    port: 5176,
    strictPort: true,
  },
});
