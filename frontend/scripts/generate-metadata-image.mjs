import fs from "fs/promises";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

function loadPlaywright() {
  try {
    return require("playwright");
  } catch {
    return require("../../backend/node_modules/playwright");
  }
}

const { chromium } = loadPlaywright();

const ROOT = process.cwd();
const OUTPUT = path.resolve(ROOT, "public/images/metadata_21.png");
const LOGO = path.resolve(ROOT, "public/images/navbar-logo.png");

const logoBuffer = await fs.readFile(LOGO);
const logoUrl = `data:image/png;base64,${logoBuffer.toString("base64")}`;

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Qualty Metadata Image</title>
    <style>
      :root {
        --bg-0: #050505;
        --bg-1: #0d0d10;
        --bg-2: #111111;
        --border: rgba(255, 255, 255, 0.12);
        --border-strong: rgba(255, 255, 255, 0.2);
        --muted: rgba(255, 255, 255, 0.62);
        --text: rgba(255, 255, 255, 0.96);
        --ok: #39ef76;
      }

      * {
        box-sizing: border-box;
      }

      html,
      body {
        margin: 0;
        width: 1280px;
        height: 630px;
        background: var(--bg-0);
        color: var(--text);
        font-family: "Manrope", "Avenir Next", "Segoe UI", sans-serif;
      }

      body {
        position: relative;
        overflow: hidden;
      }

      .noise {
        position: absolute;
        inset: 0;
        background:
          radial-gradient(900px 520px at 22% 25%, rgba(156, 72, 226, 0.24), transparent 70%),
          radial-gradient(880px 460px at 70% 75%, rgba(156, 72, 226, 0.19), transparent 74%),
          radial-gradient(680px 360px at 100% 0%, rgba(156, 72, 226, 0.14), transparent 70%),
          linear-gradient(140deg, #070709 0%, #060607 100%);
      }

      .panel {
        position: absolute;
        inset: 34px;
        border: 1px solid var(--border);
        border-radius: 16px;
        background: linear-gradient(170deg, rgba(17, 17, 17, 0.92), rgba(8, 8, 9, 0.92));
        box-shadow:
          0 24px 44px rgba(0, 0, 0, 0.5),
          inset 0 1px 0 rgba(255, 255, 255, 0.06);
        padding: 24px 30px;
      }

      .topbar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 18px;
        margin-bottom: 18px;
      }

      .brand {
        display: flex;
        align-items: center;
        gap: 14px;
      }

      .brand img {
        height: 30px;
        width: auto;
        object-fit: contain;
      }

      .report {
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
        font-size: 14px;
        letter-spacing: 0.16em;
        color: var(--muted);
        text-transform: uppercase;
      }

      .tag {
        border: 1px solid var(--border-strong);
        border-radius: 10px;
        padding: 8px 12px;
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
        font-size: 13px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: rgba(255, 255, 255, 0.78);
        background: rgba(17, 17, 17, 0.72);
      }

      .divider {
        border-top: 1px solid var(--border);
      }

      .token {
        margin-top: 16px;
        margin-bottom: 16px;
        display: grid;
        grid-template-columns: 136px 1fr;
        gap: 18px;
        align-items: center;
      }

      .logo-tile {
        width: 136px;
        height: 136px;
        border: 1px solid var(--border);
        border-radius: 12px;
        background:
          linear-gradient(160deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.01)),
          #111111;
        display: grid;
        place-items: center;
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
        font-size: 76px;
        line-height: 1;
        color: rgba(255, 255, 255, 0.92);
        text-shadow: 0 0 20px rgba(255, 255, 255, 0.08);
      }

      .token-main {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .token-symbol {
        font-size: 66px;
        line-height: 0.95;
        font-weight: 600;
        letter-spacing: 0.01em;
      }

      .token-sub {
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
        font-size: 14px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--muted);
      }

      .claims {
        margin-top: 10px;
      }

      .claim-row {
        height: 68px;
        border-bottom: 1px solid var(--border);
        display: grid;
        grid-template-columns: 1fr auto;
        align-items: center;
        column-gap: 20px;
      }

      .claim-row:last-child {
        border-bottom: none;
      }

      .claim-text {
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
        font-size: 18px;
        letter-spacing: 0.05em;
        text-transform: uppercase;
      }

      .status {
        min-width: 118px;
        text-align: center;
        border: 2px solid var(--ok);
        border-radius: 12px;
        padding: 8px 12px;
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
        font-size: 14px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--ok);
        background: rgba(57, 239, 118, 0.08);
        box-shadow:
          0 0 0 1px rgba(57, 239, 118, 0.08) inset,
          0 0 20px rgba(57, 239, 118, 0.08);
      }

      .footer {
        margin-top: 10px;
        padding-top: 12px;
        border-top: 1px solid var(--border);
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
      }

      .footer-left,
      .footer-right {
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
        font-size: 18px;
        letter-spacing: 0.06em;
        color: rgba(255, 255, 255, 0.74);
      }
    </style>
  </head>
  <body>
    <div class="noise"></div>
    <main class="panel">
      <header class="topbar">
        <div class="brand">
          <img src="${logoUrl}" alt="Qualty" />
          <div class="report">Verification report</div>
        </div>
        <div class="tag">Utility proof</div>
      </header>
      <div class="divider"></div>

      <section class="token">
        <div class="logo-tile">Z</div>
        <div class="token-main">
          <div class="token-symbol">$ZAUTH</div>
          <div class="token-sub">Contract intelligence snapshot</div>
        </div>
      </section>

      <div class="divider"></div>

      <section class="claims">
        <div class="claim-row">
          <div class="claim-text">x402 Endpoint Verification Database</div>
          <div class="status">Verified</div>
        </div>
        <div class="claim-row">
          <div class="claim-text">GitHub Repository Scanner</div>
          <div class="status">Verified</div>
        </div>
        <div class="claim-row">
          <div class="claim-text">Multi-agent Chat Platform</div>
          <div class="status">Verified</div>
        </div>
      </section>

      <footer class="footer">
        <div class="footer-left">Full report available at qualty.io</div>
        <div class="footer-right">@qualty_agent</div>
      </footer>
    </main>
  </body>
</html>
`;

await fs.mkdir(path.dirname(OUTPUT), { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 630 } });
await page.setContent(html, { waitUntil: "domcontentloaded" });
await page.screenshot({ path: OUTPUT, type: "png" });
await browser.close();

console.log(`Wrote ${OUTPUT}`);
