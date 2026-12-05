import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

function serveExamplesPlugin(): Plugin {
  const examplesDir = resolve(import.meta.dirname, "../../examples");
  const handler = (req: any, res: any, next: any) => {
    if (!req.url?.startsWith("/examples/")) return next();
    const rel = req.url.replace("/examples/", "").split("?")[0];
    const target = resolve(examplesDir, rel);
    if (!target.startsWith(examplesDir) || !existsSync(target)) return next();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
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

export default defineConfig({
  plugins: [react(), tailwindcss(), serveExamplesPlugin()],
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
