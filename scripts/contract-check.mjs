#!/usr/bin/env node

import { readFile } from "node:fs/promises";

const PRICING_URL = process.env.HIAPI_PRICING_URL || "https://api.hiapi.ai/api/pricing";
const TIMEOUT_MS = 20_000;

const EXPECTED_WILDCARD_MODELS = {
  "seedance-2.5/*": [
    "seedance-2.5/text-to-video",
    "seedance-2.5/image-to-video",
    "seedance-2.5/reference-to-video",
  ],
};

async function fetchPricing() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(PRICING_URL, {
      signal: controller.signal,
      headers: {
        "User-Agent": "hiapi-skills-contract-check/1.0",
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      throw new Error(`Pricing API returned HTTP ${response.status} from ${PRICING_URL}`);
    }
    const payload = await response.json();
    if (!payload || !Array.isArray(payload.data) || payload.data.length === 0) {
      throw new Error(`Pricing API payload missing non-empty data array from ${PRICING_URL}`);
    }
    return payload.data;
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const index = JSON.parse(await readFile("skills.json", "utf8"));
  if (!Array.isArray(index.skills)) {
    throw new Error("skills.json must contain a skills array");
  }

  const pricingItems = await fetchPricing();
  const liveModels = new Set(
    pricingItems
      .map((item) => item?.model_name)
      .filter((name) => typeof name === "string" && name.trim().length > 0),
  );

  const missing = [];
  const verified = new Set();

  for (const skill of index.skills) {
    const candidates = [];
    if (typeof skill.model === "string" && skill.model.trim()) {
      candidates.push(skill.model.trim());
    }
    if (Array.isArray(skill.modelIds)) {
      for (const modelId of skill.modelIds) {
        if (typeof modelId === "string" && modelId.trim()) {
          candidates.push(modelId.trim());
        }
      }
    }

    for (const modelRef of candidates) {
      if (modelRef.endsWith("/*")) {
        const expected = EXPECTED_WILDCARD_MODELS[modelRef];
        if (expected) {
          for (const concrete of expected) {
            if (liveModels.has(concrete)) {
              verified.add(concrete);
            } else {
              missing.push(`${skill.id}: ${concrete} (expanded from ${modelRef})`);
            }
          }
        } else {
          const prefix = modelRef.slice(0, -1);
          const matches = [...liveModels].filter((name) => name.startsWith(prefix));
          if (matches.length === 0) {
            missing.push(`${skill.id}: ${modelRef} (no live models match prefix)`);
          } else {
            for (const match of matches) verified.add(match);
          }
        }
      } else if (liveModels.has(modelRef)) {
        verified.add(modelRef);
      } else {
        missing.push(`${skill.id}: ${modelRef}`);
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Model contract check failed — ${missing.length} model(s) missing from ${PRICING_URL}:\n`
      + missing.map((item) => `  - ${item}`).join("\n"),
    );
  }

  console.log(
    `Contract check passed: verified ${verified.size} model ID(s) across ${index.skills.length} skills against ${liveModels.size} live models from ${PRICING_URL}.`,
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
