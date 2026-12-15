import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contractSection } from "./contract-section";

const doc = readFileSync(new URL("../../../../docs/AGENT_API_CONTRACT.md", import.meta.url), "utf8");
describe("agent contract", () => {
  it("preserves the full contract and rejects unknown sections", () => {
    expect(contractSection(doc)).toBe(doc);
    expect(contractSection(doc, "../map")).toBeUndefined();
  });
  it.each(["core", "patch", "motion", "assets", "export", "map", "talking-head"])("serves %s with closed code blocks", name => {
    const section = contractSection(doc, name)!;
    expect(section.length).toBeGreaterThan(100);
    expect(section).not.toContain("<!-- section:");
    expect((section.match(/^\s*```/gm) ?? []).length % 2).toBe(0);
  });
  it("keeps detailed geography out of the talking head workflow", () => {
    const section = contractSection(doc, "talking-head")!;
    expect(section).toContain("captionTimeBase");
    expect(section).not.toContain("project.factions");
    expect(section).toContain("repeatTakes");
    expect(section.length).toBeLessThan(doc.length / 3);
  });
});
