import { MappieProjectSchema } from "@mappie/schema";
import { describe, expect, it, vi } from "vitest";
import { executeAgentBridgeCommand, executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";
import { createEmptyReviewDoc } from "./review-notes";

const frame = {
  labelCollisionCount: 2, warnings: ["SAFE_AREA_VIOLATION [head]"],
  safeAreaDiagnostics: [{ code: "SAFE_AREA_VIOLATION", elementId: "head" }],
};

function host(): AgentBridgeHost {
  const project = MappieProjectSchema.parse({
    schemaVersion: 1, meta: { id: "p", title: "p", aspect: "9:16", safeArea: "douyin" },
    scenes: [{ id: "s", voice: { durationSec: 5 } }],
  });
  const unused = (): never => { throw new Error("Unexpected editor operation during QC"); };
  return {
    getWorkspaceMode: () => "review", getAutoAvoidOffsets: () => ({}),
    commitProject: unused, updateReviewStatus: unused,
    captureFrameForAgent: unused, captureStoryboardStrip: unused,
    getProject: () => project, getReviewDoc: () => createEmptyReviewDoc(project),
    getAspectMode: () => "9:16", getCurrentTimeSec: () => 1,
    getCollisionCount: () => 0, renderAt: () => 0,
  };
}

describe("qc_check portrait layout integration", () => {
  it("uses the active frame without changing old projects", () => {
    const local = host();
    const inspect = vi.fn(() => frame);
    local.inspectLayout = inspect;
    expect(executeAgentBridgeCommand("qc_check", {}, local)).toMatchObject({
      ok: true, data: { collisionCount: 2, warnings: frame.warnings, safeAreaDiagnostics: frame.safeAreaDiagnostics },
    });
    expect(inspect).toHaveBeenCalledWith(1, { aspect: "9:16" });
    delete local.getProject().meta.safeArea;
    expect(executeAgentBridgeCommand("qc_check", {}, local)).toMatchObject({ data: { collisionCount: 0 } });
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("uses the external worker snapshot and propagates inspection failures", async () => {
    const local = host();
    const external = host();
    const inspect = vi.fn(async () => frame);
    external.inspectLayoutAsync = inspect;
    local.withExternalProjectHost = async (_path, run) => run(external);
    const params = { projectPath: "other.mappie.json", timeSec: 2 };
    expect(await executeAgentBridgeCommandAsync("qc_check", params, local)).toMatchObject({
      ok: true, data: { collisionCount: 2, warnings: frame.warnings, safeAreaDiagnostics: frame.safeAreaDiagnostics },
    });
    expect(inspect).toHaveBeenCalledWith(2, { aspect: "9:16" });
    inspect.mockRejectedValueOnce(new Error("worker unavailable"));
    expect(await executeAgentBridgeCommandAsync("qc_check", params, local)).toMatchObject({ ok: false });
  });
});
