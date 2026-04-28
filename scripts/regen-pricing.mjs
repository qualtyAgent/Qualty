#!/usr/bin/env node
// Sync MODEL_PRICING in backend/src/llm/anthropic/pricing.ts from Langfuse's
// default-model-prices.json on GitHub. Run weekly by .github/workflows/sync-pricing.yml,
// or manually with `node scripts/regen-pricing.mjs`. Exits non-zero if upstream
// is missing one of the models we use.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Models we want to keep in MODEL_PRICING. Add a new entry here when the backend
// starts using a new model (e.g. when bumping SONNET_MODEL or OPUS_MODEL in
// backend/src/services/browser-agent/config.ts).
const MODELS = [
  "claude-opus-4-6",
  "claude-sonnet-4-6",
  "claude-sonnet-4-5-20250929",
];

const SOURCE_URL =
  "https://raw.githubusercontent.com/langfuse/langfuse/main/worker/src/constants/default-model-prices.json";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const PRICING_FILE = path.join(
  REPO_ROOT,
  "backend/src/llm/anthropic/pricing.ts",
);
const START_MARKER =
  "// MODEL_PRICING:start (auto-generated - do not edit by hand)";
const END_MARKER = "// MODEL_PRICING:end";

const PER_MILLION = 1_000_000;

const fetchUpstream = async () => {
  const res = await fetch(SOURCE_URL);
  if (!res.ok)
    throw new Error(
      `Failed to fetch ${SOURCE_URL}: ${res.status} ${res.statusText}`,
    );
  return res.json();
};

// Each model in default-model-prices.json has a pricingTiers array. The entry
// flagged isDefault === true holds the standard (non-large-context) rates.
const findStandardPrices = (entry) => {
  const tier = entry.pricingTiers?.find((t) => t.isDefault);
  if (!tier?.prices)
    throw new Error(`No default tier prices for ${entry.modelName}`);
  return tier.prices;
};

const requireRate = (prices, key, modelName) => {
  const v = prices[key];
  if (typeof v !== "number")
    throw new Error(`Missing rate "${key}" for ${modelName} in upstream`);
  return v * PER_MILLION;
};

// Format a number to match the existing pricing.ts style: integers stay integers,
// fractions get up to 6 decimals trimmed of trailing zeros (e.g. 3.75, 0.3, 0.5).
const fmt = (n) => {
  if (Number.isInteger(n)) return String(n);
  return Number(n.toFixed(6)).toString();
};

const buildEntry = (modelName, upstream) => {
  const entry = upstream.find((m) => m.modelName === modelName);
  if (!entry)
    throw new Error(
      `Model "${modelName}" not found in upstream Langfuse pricing JSON`,
    );
  const p = findStandardPrices(entry);
  return {
    inputCostPerMillion: requireRate(p, "input", modelName),
    outputCostPerMillion: requireRate(p, "output", modelName),
    cacheWrite5mCostPerMillion: requireRate(
      p,
      "input_cache_creation_5m",
      modelName,
    ),
    cacheWrite1hCostPerMillion: requireRate(
      p,
      "input_cache_creation_1h",
      modelName,
    ),
    cacheReadCostPerMillion: requireRate(
      p,
      "cache_read_input_tokens",
      modelName,
    ),
  };
};

const renderBlock = (entries) => {
  const body = MODELS.map((id) => {
    const e = entries[id];
    return [
      `  '${id}': {`,
      `    inputCostPerMillion: ${fmt(e.inputCostPerMillion)},`,
      `    outputCostPerMillion: ${fmt(e.outputCostPerMillion)},`,
      `    cacheWrite5mCostPerMillion: ${fmt(e.cacheWrite5mCostPerMillion)},`,
      `    cacheWrite1hCostPerMillion: ${fmt(e.cacheWrite1hCostPerMillion)},`,
      `    cacheReadCostPerMillion: ${fmt(e.cacheReadCostPerMillion)},`,
      `  },`,
    ].join("\n");
  }).join("\n");
  return [
    START_MARKER,
    "export const MODEL_PRICING: Record<string, AnthropicModelPricing> = {",
    body,
    "};",
    END_MARKER,
  ].join("\n");
};

const main = async () => {
  const upstream = await fetchUpstream();
  const entries = Object.fromEntries(
    MODELS.map((id) => [id, buildEntry(id, upstream)]),
  );
  const newBlock = renderBlock(entries);

  const file = await fs.readFile(PRICING_FILE, "utf8");
  const startIdx = file.indexOf(START_MARKER);
  const endIdx = file.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1)
    throw new Error(`Markers not found in ${PRICING_FILE}`);

  const before = file.slice(0, startIdx);
  const after = file.slice(endIdx + END_MARKER.length);
  const updated = before + newBlock + after;

  if (updated === file) {
    console.log("Pricing already up to date.");
    return;
  }

  await fs.writeFile(PRICING_FILE, updated);
  console.log(`Updated ${path.relative(REPO_ROOT, PRICING_FILE)}`);
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
