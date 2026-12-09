import { describe, expect, it } from "vitest";
import { createBlankStudioProject } from "@mappie/schema";
import { applyProjectPatchOps } from "./agent-bridge";

describe("load_template locale", () => {
  const base = createBlankStudioProject();

  it("follows the default (UI) locale when the op has none", () => {
    const en = applyProjectPatchOps(base, [{ op: "load_template", template: "template-data-explainer" }], undefined, "en");
    expect(en.ok && en.project.meta.title).toMatch(/^Data Explainer Template/);
    const zh = applyProjectPatchOps(base, [{ op: "load_template", template: "template-data-explainer" }], undefined, "zh");
    expect(zh.ok && zh.project.meta.title).toMatch(/^财经数据解读/);
  });

  it("lets an explicit op.locale override the UI locale", () => {
    const res = applyProjectPatchOps(
      base,
      [{ op: "load_template", template: "template-fast-cut-launch", locale: "zh-CN" }],
      undefined,
      "en",
    );
    expect(res.ok && res.project.meta.title).toMatch(/^快切发布会/);
  });
});
