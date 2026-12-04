import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Self-hosted fonts let `npm run build` succeed offline or behind proxies without contacting Google Fonts. */
describe("app/layout.tsx local fonts", () => {
  const layout = readFileSync(join(process.cwd(), "app", "layout.tsx"), "utf8");

  it("uses next/font/local and never imports next/font/google", () => {
    expect(layout).toContain('from "next/font/local"');
    expect(layout).not.toContain("next/font/google");
  });

  it("declares the CSS variables expected by globals.css", () => {
    expect(layout).toContain('variable: "--font-plex-thai"');
    expect(layout).toContain('variable: "--font-sarabun"');
    expect(layout).toContain('variable: "--font-plex-mono"');
  });

  it("references 11 existing woff2 font files under app/fonts/", () => {
    const paths = [...layout.matchAll(/path:\s*"(\.\/fonts\/[^"]+\.woff2)"/g)].map(([, rel]) => rel);
    expect(paths).toHaveLength(11);
    for (const rel of paths) {
      const file = join(process.cwd(), "app", rel);
      expect(existsSync(file), rel).toBe(true);
      const header = readFileSync(file).subarray(0, 4).toString("ascii");
      expect(header, rel).toBe("wOF2");
    }
  });
});
