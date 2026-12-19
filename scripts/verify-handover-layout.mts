import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { generateHandoverReport } from "../client/src/lib/handoverReport";
import type { HandoverData } from "../shared/handover";

const require = createRequire(import.meta.url);
const { chromium } = require("C:/Users/mh/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const output = resolve("qa-results/handover-layout");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" });
const checks: unknown[] = [];
try {
  for (const kind of ["asset", "custody"] as const) {
    const data: HandoverData = { documentCode: "HND-2026-000001", issuedAt: "2026-11-19T10:00:00Z", entityType: kind, entityId: 1,
      entityName: "حاسب محمول — Dell Latitude 5440", entityCode: kind === "asset" ? "AST-RYD-2026-00482" : "CUS-RYD-2026-00482",
      employeeName: "أحمد محمد العتيبي", nationalId: "2123456789", fingerprintId: "01045", branchName: "فرع الرياض",
      custodyOfficerName: "محمد عبدالله الحربي", systemName: "اسم المنشأة", logoUrl: null, assetImagePath: null };
    const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
    // Only locally authored sample content; no application session or remote requests.
    await page.route("**/*", (route: any) => /^(?:file|data):/.test(route.request().url()) ? route.continue() : route.abort());
    await page.goto("about:blank");
    if (kind === "asset") data.assetImagePath = await page.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 400; canvas.height = 250;
      const c = canvas.getContext("2d")!;
      c.fillStyle = "#f3f6f7"; c.fillRect(0, 0, 400, 250);
      c.fillStyle = "#3c4857"; c.fillRect(60, 28, 280, 176);
      const fill = c.createLinearGradient(72, 40, 328, 190); fill.addColorStop(0, "#167d83"); fill.addColorStop(1, "#5581b3");
      c.fillStyle = fill; c.fillRect(72, 40, 256, 150);
      c.fillStyle = "#b5bec8"; c.beginPath(); c.moveTo(60, 204); c.lineTo(340, 204); c.lineTo(370, 224); c.lineTo(30, 224); c.fill();
      return canvas.toDataURL("image/png");
    });
    const file = resolve(output, `${kind}.html`);
    await writeFile(file, generateHandoverReport(data), "utf8");
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(output, `${kind}-desktop.png`), fullPage: true });
    for (const width of [736, 320]) {
      await page.setViewportSize({ width, height: 1200 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      if (overflow) throw Error(`Horizontal overflow at ${width}px (${kind})`);
      if (width === 320) await page.screenshot({ path: resolve(output, `${kind}-mobile.png`), fullPage: true });
    }
    await page.setViewportSize({ width: Math.round(186 * 96 / 25.4), height: 1123 });
    await page.emulateMedia({ media: "print" });
    const layout = await page.evaluate(() => {
      const sheet = document.querySelector(".sheet")!.getBoundingClientRect();
      const sign = document.querySelector(".signatures")!.getBoundingClientRect();
      const footer = document.querySelector(".footer")!.getBoundingClientRect();
      return { height: sheet.height, signatureBottom: sign.bottom, footerTop: footer.top, titleCentered: getComputedStyle(document.querySelector(".title")!).textAlign === "center" };
    });
    if (layout.height > 273 * 96 / 25.4 || layout.signatureBottom > layout.footerTop || !layout.titleCentered) throw Error(`Print layout failed: ${JSON.stringify(layout)}`);
    await page.screenshot({ path: resolve(output, `${kind}-print.png`), fullPage: true });
    checks.push({ kind, image: Boolean(data.assetImagePath), mobileWidths: [736, 320], layout });
    await page.close();
  }
} finally { await browser.close(); }
await writeFile(resolve(output, "checks.json"), JSON.stringify(checks, null, 2));
console.log(JSON.stringify({ status: "PASS", output, checks }));
