import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeImportedXinhai } from "./import-xinhai.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const srcDir = process.argv[2] ?? "E:\\mappie-toolkit\\examples\\xinhai-revolution";
const outDir = process.argv[3] ?? resolve(repoRoot, "examples/xinhai-imported");

const result = writeImportedXinhai(srcDir, outDir);
console.log(
  `Imported Xinhai Revolution -> ${outDir}\n` +
    `  scenes: ${result.project.scenes.length}\n` +
    `  places: ${result.project.places.length}\n` +
    `  routes: ${result.project.routes.length}\n` +
    `  territories: ${result.territoriesGeoJson.features.length}`,
);
