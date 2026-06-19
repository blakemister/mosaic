import type { Display, DisplaySet } from '@shared/types';

/** The window changes needed to bring the live set in line with a DisplaySet. */
export type WindowReconcile = {
  /** Displays with no window yet → create + pin. */
  toCreate: Display[];
  /** Displays whose window exists → re-pin to current bounds. */
  toRePin: Display[];
  /** Window ids whose display has gone → destroy + forget. */
  toDestroy: string[];
};

/**
 * Pure reconciliation: given the ids of the live windows and the desired
 * {@link DisplaySet}, decide which windows to create, re-pin, and destroy.
 *
 * Keyed by the Electron display id, which is the stable LIVE-SESSION identity of
 * a connected monitor — it only changes on unplug/replug, where destroy+create
 * is the correct outcome. The persistence-stable `fingerprint` is for restoring
 * monitor→canvas assignments across restarts (M3/T3.6), not live window
 * tracking. No Electron import, so the hotplug logic is unit-tested.
 */
export const reconcileWindows = (
  liveWindowIds: Iterable<string>,
  set: DisplaySet,
): WindowReconcile => {
  const live = new Set(liveWindowIds);
  const wanted = new Set(set.displays.map((d) => d.id));
  return {
    toCreate: set.displays.filter((d) => !live.has(d.id)),
    toRePin: set.displays.filter((d) => live.has(d.id)),
    toDestroy: [...live].filter((id) => !wanted.has(id)),
  };
};
