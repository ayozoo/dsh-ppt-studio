import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apcaLc, evaluateContrast, wcagContrast } from "../src/lib/contrast.js";

const samples = [
  ["#0f172a", "#fafaf8"],
  ["#334155", "#0b1220"],
  ["#f8fafc", "#0b1220"],
  ["#ffffff", "#1d4ed8"],
  ["#ececec", "#fafaf8"],
  ["#166534", "#fcfbf7"],
  ["#9f1239", "#f6f2ea"],
  ["#c2410c", "#f7f4ef"],
] as const;

describe("Authoritative WCAG and APCA parity", () => {
  it("matches the read-only Python validator on contrasting and failing theme pairs", () => {
    const studioDir = process.env.HTML_PPT_STUDIO_DIR ?? join(homedir(), "ZENK/project/Skills/html-ppt-studio");
    const src = [
      "import json,runpy,sys",
      "api=runpy.run_path(sys.argv[1])",
      "print(json.dumps([[api['wcag_contrast'](a,b),api['apca_lc'](a,b)] for a,b in json.loads(sys.argv[2])]))",
    ].join("\n");
    const values = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", src,
      join(studioDir, "scripts/validate_deck.py"), JSON.stringify(samples)], { encoding: "utf8" })) as Array<[number, number]>;
    for (const [index, [ink, paper]] of samples.entries()) {
      const [wcag, apca] = values[index] ?? [];
      expect(wcagContrast(ink, paper)).toBeCloseTo(wcag ?? Number.NaN, 6);
      expect(apcaLc(ink, paper)).toBeCloseTo(apca ?? Number.NaN, 6);
      expect(evaluateContrast(ink, paper).pass).toBe((wcag ?? 0) >= 4.5 && Math.abs(apca ?? 0) >= 60);
    }
  });
});
