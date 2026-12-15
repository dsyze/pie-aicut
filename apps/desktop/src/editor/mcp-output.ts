import catalog from "../../mcp-output-schemas.json";

export function negotiateMcpVersion(version: unknown): string {
  if (version === "2025-06-18" || version === "2025-11-25") return "2025-06-18";
  if (version === "2025-03-26") return version;
  return "2024-11-05";
}

export function supportsStructuredMcp(version: unknown): boolean {
  return version !== "2024-11-05" && version !== "2025-03-26";
}

const fields: Record<string, Record<string, unknown>> = catalog.tools;

export function withMcpOutputSchema<T extends { name: string }>(tool: T) {
  return {
    ...tool,
    outputSchema: {
      type: "object",
      properties: {
        ...(catalog.taskTools.includes(tool.name) ? catalog.taskProperties : {}),
        ...fields[tool.name],
      },
      additionalProperties: true,
    },
  };
}

function isObject(data: unknown): data is Record<string, unknown> {
  return !!data && typeof data === "object" && !Array.isArray(data);
}

export function mcpResult(name: string, data: unknown, structured: boolean) {
  const content: Array<Record<string, unknown>> = [];
  if ((name === "render_frame_at" || name === "render_strip") &&
      isObject(data) && typeof data.base64 === "string") {
    const { base64, ...meta } = data;
    content.push({ type: "image", data: base64, mimeType: "image/png" });
    data = meta;
  }
  content.push({ type: "text", text: JSON.stringify(data ?? null, null, 2) });
  return {
    content,
    ...(structured ? { structuredContent: isObject(data) ? data : { result: data ?? null } } : {}),
  };
}
