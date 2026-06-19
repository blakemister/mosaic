/**
 * Launch-screen policy — pure, so the on/off behavior is unit-tested and the
 * toggle is one obvious line.
 *
 * Default: the launch/control screen shows only on FIRST run (no saved layout);
 * returning users open straight into their workspace. The workspace wordmark
 * reopens it on demand either way.
 *
 * To force the launch screen open on EVERY launch again (e.g. while iterating on
 * its design), flip {@link ALWAYS_SHOW_LAUNCH} to `true`. That's the whole
 * switch — nothing else to change.
 */
export const ALWAYS_SHOW_LAUNCH = false;

/**
 * Whether to open straight into the workspace, skipping the launch screen.
 * `true` ⇒ skip (go to workspace); `false` ⇒ show the launch screen.
 */
export const shouldEnterWorkspace = (
  hasSavedLayout: boolean,
  alwaysShowLaunch: boolean = ALWAYS_SHOW_LAUNCH,
): boolean => (alwaysShowLaunch ? false : hasSavedLayout);
