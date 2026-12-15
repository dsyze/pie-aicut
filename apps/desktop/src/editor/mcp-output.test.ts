import { describe, expect, it } from "vitest";
import catalog from "../../mcp-output-schemas.json";
import { mcpResult, negotiateMcpVersion, supportsStructuredMcp, withMcpOutputSchema } from "./mcp-output";

describe("MCP output contracts", () => {
  it("covers all core tools and both async and direct responses", () => {
    const names = Object.keys(catalog.tools);
    expect(names).toHaveLength(40);
    for (const name of names) {
      const { outputSchema } = withMcpOutputSchema({ name });
      expect(Object.keys(outputSchema.properties).length).toBeGreaterThan(0);
      expect(outputSchema).not.toHaveProperty("required");
    }
    const fields = (name: string) => withMcpOutputSchema({ name }).outputSchema.properties;
    expect(fields("media_index_visual")).toHaveProperty("orientationHint");
    expect(fields("media_transcribe")).toHaveProperty("jobId");
    expect(fields("media_transcribe")).toHaveProperty("segments");
    expect(fields("sfx_search")).toHaveProperty("sfx");
    expect(fields("audio_qc_check")).toHaveProperty("balance.properties.pass");
  });

  it("keeps legacy clients on their requested release", () => {
    for (const version of ["2024-11-05", "2025-03-26"]) {
      expect(negotiateMcpVersion(version)).toBe(version);
      expect(supportsStructuredMcp(version)).toBe(false);
    }
    expect(negotiateMcpVersion("2025-11-25")).toBe("2025-06-18");
    expect(supportsStructuredMcp(undefined)).toBe(true);
  });

  it("keeps the image and text blocks and avoids repeating base64", () => {
    const frame = { width: 160, base64: "AAAA" };
    const result = mcpResult("render_frame_at", frame, true);
    const legacy = mcpResult("render_frame_at", frame, false);
    expect(legacy).toEqual({ content: result.content });
    expect(result.content[0]).toMatchObject({ type: "image", data: "AAAA" });
    expect(result.structuredContent).toEqual({ width: 160 });
    expect(JSON.parse(String(result.content[1]?.text))).toEqual(result.structuredContent);
    expect(mcpResult("unknown", [1, 2], true).structuredContent).toEqual({ result: [1, 2] });
  });
});
