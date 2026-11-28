// Fixed settings for the tests, so tuning config/sim.json for play never
// breaks them. (config/sim.json itself is checked for validity separately.)
import type { EnvironmentConfig } from '../src/sim/environment.ts';

export const TEST_CONFIG = {
  seed: 20261128,
  wind: { directionVariationDeg: 15, speedVariation: 0.3, featureSizeM: 1800, changePeriodS: 120, driftFraction: 0.5 },
  current: { maxKn: 1.5, featureSizeM: 2500, shoreDampingM: 400, changePeriodS: 600 },
} satisfies EnvironmentConfig;
