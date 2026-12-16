/** Default validation thresholds (labelled defaults — tune per project). */
export const THRESHOLDS = {
  trianglesWarn: 100_000, trianglesFail: 500_000,
  textureDimWarn: 2048, textureDimFail: 4096,
  fileSizeWarnBytes: 10*1024*1024, fileSizeFailBytes: 50*1024*1024,
  dimensionWarn: 100, dimensionFail: 1000, dimensionTinyWarn: 0.01,
  degenerateWarnRatio: 0.001, degenerateFailRatio: 0.05,
} as const;
export type Thresholds = typeof THRESHOLDS;
