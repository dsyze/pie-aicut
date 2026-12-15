import { expect, it, vi } from "vitest";
import { createBlankStudioProject } from "@mappie/schema";
import { saveBeforeProjectSwitch } from "./project-switch";
import { executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";

const opts = () => ({
  project: createBlankStudioProject(), loaded: true, windows: true,
  currentPath: "D:/a.json", targetPath: "D:/b.json",
  snapshot: vi.fn(), saveFile: vi.fn(async () => true),
});

it("saves a bound project regardless of edit/review mode and ignores the initial Hub canvas", async () => {
  const inputs = opts();
  expect(await saveBeforeProjectSwitch({ ...inputs, loaded: false })).toBeUndefined();
  expect(await saveBeforeProjectSwitch({ ...inputs, targetPath: "d:\\A.json" })).toBeUndefined();
  expect(await saveBeforeProjectSwitch(inputs)).toMatchObject({ autoSaved: true, filePath: "D:/a.json" });
  expect(inputs.saveFile).toHaveBeenCalledOnce();
  expect(inputs.snapshot).toHaveBeenCalledOnce();
});

it("reports a failed disk save even when browser storage worked", async () => {
  const prev = await saveBeforeProjectSwitch({ ...opts(), saveFile: async () => false });
  const host = { openProjectFile: async () => ({ title: "B", filePath: "D:/b.json", previousProject: prev }) };
  const r = await executeAgentBridgeCommandAsync("project_open_file", { path: "D:/b.json" }, host as unknown as AgentBridgeHost);
  expect(r.ok && r.summary).toContain("未能自动保存");
  expect(await saveBeforeProjectSwitch({ ...opts(), currentPath: null, snapshot() { throw Error("quota"); } }))
    .toMatchObject({ autoSaved: false });
});
