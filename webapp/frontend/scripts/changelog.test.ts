import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import changelogData from "../lib/changelog-data";
import { parseChangelog } from "./changelog";

const header = "## [2.4.30] (2026-12-12)\n\n### Bug Fixes\n\n";

describe("release notes", () => {
  it.each([
    "* **Make-up attendance** can now be undone.",
    "* **Make-up attendance:** Undo a change.",
    "* **Make-up attendance**: ",
    "* Undo a change.",
  ])("rejects an incorrectly formatted entry %s", (item) => {
    expect(() => parseChangelog(header + item)).toThrow("**Heading**: Description.");
  });

  it("rejects unsupported categories in the newest release", () => {
    const text = header.replace("Bug Fixes", "Features") + "* **Attendance**: Undo a change.";
    expect(() => parseChangelog(text)).toThrow('unknown section "Features"');
  });

  it("accepts the current template and preserves older formats", () => {
    const text = header + "* **Attendance**: Undo a change.\n\n## 1.0.0 (2025-01-01)\n### Changes\n- Older text.";
    expect(parseChangelog(text)[1].sections[0].items[0].description).toBe("Older text.");
  });

  it("keeps the published notes in sync with the release manifest and Markdown", () => {
    const read = (name: string) => readFileSync(`../../${name}`, "utf8");
    const releases = parseChangelog(read("CHANGELOG.md"));
    expect(releases[0].version).toBe(JSON.parse(read(".release-please-manifest.json"))["."]);
    expect(changelogData, "Run npx tsx scripts/parse-changelog.ts and commit the generated file").toEqual(releases);
  });
});
