/**
 * USD per million tokens. Source: platform.claude.com pricing (verified 2026-07).
 * Cache read ≈ 0.1× input; cache write ≈ 1.25× input (5-minute TTL).
 * Unknown models return null — we report tokens only, never guess prices.
 */

interface Price {
  input: number;
  output: number;
}

const PRICES: Record<string, Price> = {
  "claude-fable-5": { input: 10, output: 50 },
  "claude-mythos-5": { input: 10, output: 50 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-opus-4-7": { input: 5, output: 25 },
  "claude-opus-4-6": { input: 5, output: 25 },
  "claude-opus-4-5": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 3, output: 15 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-sonnet-4-5": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};

const CACHE_READ_FACTOR = 0.1;
const CACHE_WRITE_FACTOR = 1.25;

function lookup(model: string): Price | null {
  if (PRICES[model]) return PRICES[model];
  // Tolerate date-suffixed ids like claude-haiku-4-5-20251001
  const known = Object.keys(PRICES).find((k) => model.startsWith(k));
  return known ? PRICES[known] : null;
}

export interface CostResult {
  usd: number;
  /** Models we had no price for — their tokens are excluded from usd. */
  unknownModels: string[];
}

export function estimateCost(
  perModel: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>,
): CostResult {
  let usd = 0;
  const unknownModels: string[] = [];
  for (const [model, t] of Object.entries(perModel)) {
    const price = lookup(model);
    if (!price) {
      if (model !== "<synthetic>") unknownModels.push(model);
      continue;
    }
    usd +=
      (t.input * price.input +
        t.output * price.output +
        t.cacheRead * price.input * CACHE_READ_FACTOR +
        t.cacheWrite * price.input * CACHE_WRITE_FACTOR) /
      1_000_000;
  }
  return { usd, unknownModels };
}
