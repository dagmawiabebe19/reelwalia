export function captionBottomOffset(params: {
  videoHeight: number;
  controlsVisible: boolean;
  controlsTopFromBottom: number;
  safeAreaBottom?: number;
}): number {
  if (params.controlsVisible) return Math.round(params.controlsTopFromBottom + 12);
  return Math.round(params.videoHeight * 0.07 + (params.safeAreaBottom ?? 0));
}
