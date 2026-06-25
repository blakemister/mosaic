import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react';
import { color, font, microLabel } from '../styles/theme';
import { GLASS_CSS, glassPanel } from '../styles/glass';

/** Menu box (CSS px) — the clamp uses these so the panel never spills off screen.
 *  Width is fixed; height grows with the item count so a multi-item panel isn't
 *  clipped at the viewport edge. The constants below are the panel's actual paint
 *  geometry (panel padding + header + per-item row), so the clamp box matches what
 *  renders without a measured-DOM read. */
export const MENU_W = 222;
/** Panel vertical padding (6 top + 6 bottom) + the "Add to canvas" header row. */
const MENU_CHROME_H = 12 + 26;
/** One item row: 9 padding top + 32 tile + 9 padding bottom. */
const MENU_ITEM_H = 50;
/** The clamp box height for `n` items. The list is Terminal + Browser + Files + Editor. */
export const menuHeight = (itemCount: number): number => MENU_CHROME_H + MENU_ITEM_H * itemCount;
/** Default box for the current item list (Terminal + Browser + Files + Editor). */
export const MENU_H = menuHeight(4);

/** One pickable row in the menu — built as a list so it can grow past `Terminal`. */
export type AddMenuItem = {
  /** A `font.mono` glyph for the icon tile (e.g. `>_`). */
  glyph: string;
  /** The primary row label (e.g. `Terminal`). */
  label: string;
  /** The dim subtitle line (e.g. `Claude Code session`). */
  sub: string;
  /** Spawn handler for this item — dispatches the add and closes the menu. */
  onPick: () => void;
};

export type AddMenuProps = {
  /** Clamped viewport-CSS-px anchor (NOT world space — the menu is chrome). */
  x: number;
  y: number;
  /** The rows to render. v1 passes a single `Terminal` item, built to grow. */
  items: AddMenuItem[];
  /** Dismiss the menu without picking (Escape / outside press). */
  onDismiss: () => void;
  /** Active canvas's channel hue for the icon glyph; falls back to `color.accent`. */
  channelHue?: string;
};

/**
 * The screen-space "Add to canvas" picker (F7). A small frosted-glass panel
 * anchored at the (clamped) cursor, listing the node kinds a double-click can
 * spawn — v1: just `Terminal`. It is transient chrome: never scaled by zoom,
 * never crosses windows, never part of node z-ordering (it sits at `zIndex:20` —
 * above nodes, below the AppBar's 30). House style: inline `CSSProperties` + a
 * per-component `<style>` block (like `AppBar`), tokens only — no mockup hexes.
 *
 * Pointer discipline (F7-D8): the root and each item `stopPropagation` on
 * `pointerdown` so a press that picks an item does NOT reach `useCamera`'s
 * capture-phase dismiss-then-pan path and kill the menu before the click resolves.
 * The `data-ui` attribute lets that dismiss gate exempt presses inside the menu.
 *
 * Full keyboard a11y (F7-D10): `role="menu"` + `role="menuitem"`, an aria-label,
 * focus the first item on open, Arrow Up/Down to move, Enter/Space to activate, a
 * focus trap while open, Escape to dismiss, and return focus to the previously
 * focused element on close.
 */
export const AddMenu = ({ x, y, items, onDismiss, channelHue }: AddMenuProps) => {
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // The element focused before the menu opened, so we can return focus on close.
  const returnFocusTo = useRef<HTMLElement | null>(null);

  // On open: remember the prior focus, focus the first item (F7-17). On close
  // (unmount): return focus to where it was, so keyboard users aren't stranded.
  useEffect(() => {
    returnFocusTo.current = document.activeElement as HTMLElement | null;
    itemRefs.current[0]?.focus();
    return () => {
      returnFocusTo.current?.focus?.();
    };
  }, []);

  const focusItem = (index: number): void => {
    const n = items.length;
    if (n === 0) return;
    const i = ((index % n) + n) % n; // wrap both directions
    itemRefs.current[i]?.focus();
  };

  const indexOfActive = (): number => itemRefs.current.findIndex((el) => el === document.activeElement);

  // Arrow-nav + activation + trap + Escape (F7-16/F7-17/F7-D10). Bound to the
  // panel (which holds focus) so it is a real focus trap: Tab/Shift+Tab wrap
  // within the items instead of escaping to the page behind the menu.
  const onKeyDown = (e: ReactKeyboardEvent): void => {
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
        break;
      case 'ArrowDown':
        e.preventDefault();
        focusItem(indexOfActive() + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusItem(indexOfActive() - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusItem(0);
        break;
      case 'End':
        e.preventDefault();
        focusItem(items.length - 1);
        break;
      case 'Tab': {
        // Trap focus inside the menu: wrap at the ends instead of leaving.
        e.preventDefault();
        focusItem(indexOfActive() + (e.shiftKey ? -1 : 1));
        break;
      }
      default:
        break;
    }
  };

  // F7-D8: every pointerdown inside the menu stops here so the capture-phase
  // dismiss-then-pan gate never sees it (the menu would otherwise close before
  // the item click completes, and a pan could start under it).
  const stop = (e: ReactPointerEvent): void => e.stopPropagation();

  const hue = channelHue ?? color.accent;

  return (
    <div
      data-ui="add-menu"
      data-add-menu
      role="menu"
      aria-label="Add to canvas"
      className="mosaic-glass"
      style={{ ...styles.panel, left: x, top: y }}
      onPointerDown={stop}
      onKeyDown={onKeyDown}
    >
      <style>{CSS}</style>
      <span style={styles.header}>Add to canvas</span>
      {items.map((item, i) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          tabIndex={i === 0 ? 0 : -1}
          ref={(el) => {
            itemRefs.current[i] = el;
          }}
          className="mosaic-add-item"
          style={styles.item}
          onPointerDown={stop}
          onClick={(e) => {
            e.stopPropagation();
            item.onPick();
          }}
        >
          <span aria-hidden style={{ ...styles.tile, color: hue }}>
            {item.glyph}
          </span>
          <span style={styles.labels}>
            <span style={styles.label}>{item.label}</span>
            <span style={styles.sub}>{item.sub}</span>
          </span>
        </button>
      ))}
    </div>
  );
};

const CSS = `
.mosaic-add-item { transition: background .12s ease; }
.mosaic-add-item:hover, .mosaic-add-item:focus-visible { background: rgba(255, 255, 255, 0.06); }
.mosaic-add-item:focus-visible { outline: 2px solid ${color.accent}; outline-offset: -2px; }
@media (prefers-reduced-motion: reduce) { .mosaic-add-item { transition: none; } }
${GLASS_CSS}`;

const styles: Record<string, CSSProperties> = {
  panel: {
    position: 'absolute',
    // Above nodes, below the AppBar (zIndex 30) — F7-D6. NEVER z-index:99999.
    zIndex: 20,
    width: MENU_W,
    boxSizing: 'border-box',
    padding: 6,
    borderRadius: 12,
    // Frosted glass via the shared primitive (F7-D5): translucent barFill +
    // backdrop blur/saturate + a baked sheen + a top specular hairline. The
    // `@supports` fallback (GLASS_CSS) drops to the opaque barFill so labels stay
    // legible where backdrop-filter is unavailable.
    ...glassPanel(),
    border: `1px solid ${color.line}`,
    boxShadow: '0 12px 40px rgba(0, 0, 0, 0.55)',
    fontFamily: font.sans,
    userSelect: 'none',
  },
  header: {
    ...microLabel,
    display: 'block',
    color: color.textDim,
    padding: '5px 7px 7px',
  },
  item: {
    appearance: 'none',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    background: 'transparent',
    border: 'none',
    borderRadius: 9,
    padding: 9,
    cursor: 'pointer',
    textAlign: 'left',
    color: color.text,
  },
  tile: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flex: '0 0 auto',
    width: 32,
    height: 32,
    borderRadius: 8,
    // An outlined glass icon tile mirroring the AppBar chip styling (F7-D5).
    background: 'rgba(255, 255, 255, 0.04)',
    border: `1px solid ${color.line}`,
    fontFamily: font.mono,
    fontSize: 13,
    fontWeight: 700,
    lineHeight: 1,
  },
  labels: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    minWidth: 0,
  },
  label: {
    fontSize: 13,
    fontWeight: 600,
    color: color.text,
    lineHeight: 1.2,
  },
  sub: {
    fontSize: 11,
    color: color.textDim,
    lineHeight: 1.2,
  },
};
