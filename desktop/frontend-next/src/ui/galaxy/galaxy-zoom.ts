import type { Vec } from "./canvasMath";

export const ZOOM_MIN = 1.55;
export const ZOOM_MAX = 20;
export const ZOOM_FIT_CAP = 40;
/** Focus settles at a balanced 340% view unless the person is already zoomed in further. */
export const FOCUS_ZOOM = 3.4;

export function focusTargetZoom(current: number): number {
  return clampZoom(Math.max(current, FOCUS_ZOOM));
}

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return ZOOM_MIN;
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, value));
}

export function anchorPan(
  pan: Vec,
  anchor: Vec,
  center: { cx: number; cy: number },
  before: number,
  after: number,
): Vec {
  if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after) || after <= 0) return pan;
  const r = after / before;
  return {
    x: pan.x * r + (anchor.x - center.cx) * (1 - r),
    y: pan.y * r + (anchor.y - center.cy) * (1 - r),
  };
}
