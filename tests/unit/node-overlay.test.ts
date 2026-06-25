import { describe, it, expect } from 'vitest';
import { overlayBounds, overlayContentZoom } from '../../src/shared/node-overlay';
import type { Camera } from '../../src/shared/geometry';

const HEADER_PX = 26;

describe('overlayBounds', () => {
  it('lands a browser overlay at the hand-computed DIP rect off the identity surface (zoom≠1 ∧ scaleFactor≠1 ∧ offset≠0)', () => {
    // The documented case. t.scale = 1.5/1.25 = 1.2; tX = (−40·1.5 − 1920)/1.25 = −1584; tY = (−20·1.5)/1.25 = −24.
    //   left   = round(1000·1.2 − 1584)        = round(−384)  = −384
    //   right  = round(1800·1.2 − 1584)        = round(576)   =  576  ⇒ width  960
    //   top    = round(0·1.2 − 24 + 26·1.2)    = round(7.2)   =    7   (header inset SCALES: 26·1.2 = 31.2)
    //   bottom = round(600·1.2 − 24)           = round(696)   =  696  ⇒ height 689
    const camera: Camera = { panX: 40, panY: 20, zoom: 1.5 };
    const rect = overlayBounds({ x: 1000, y: 0, width: 800, height: 600 }, camera, { x: 1920, y: 0 }, 1.25, HEADER_PX);
    expect(rect).toEqual({ x: -384, y: 7, width: 960, height: 689 });
  });

  it('REJECTS the fixed-DIP-header regression (correct top=7 scales; a fixed 26px header would give top=2)', () => {
    const camera: Camera = { panX: 40, panY: 20, zoom: 1.5 };
    const rect = overlayBounds({ x: 1000, y: 0, width: 800, height: 600 }, camera, { x: 1920, y: 0 }, 1.25, HEADER_PX);
    // A fixed-DIP header (top = round(0·1.2 − 24 + 26) = 2) would PASS at zoom=1 but is wrong here.
    expect(rect.y).toBe(7);
    expect(rect.y).not.toBe(2);
  });

  it('REJECTS the dropped-/scaleFactor regression (correct x=−384; forgetting ÷scaleFactor gives x=−480)', () => {
    const camera: Camera = { panX: 40, panY: 20, zoom: 1.5 };
    const rect = overlayBounds({ x: 1000, y: 0, width: 800, height: 600 }, camera, { x: 1920, y: 0 }, 1.25, HEADER_PX);
    // Without ÷1.25: scale=1.5, tX=−1980, left = round(1000·1.5 − 1980) = −480. Off by ~96px (> 50).
    expect(rect.x).toBe(-384);
    expect(rect.x).not.toBe(-480);
    expect(Math.abs(rect.x - -480)).toBeGreaterThan(50);
  });

  it('holds at a second, independent off-identity point (zoom 0.5, scaleFactor 2, 2D offset)', () => {
    // t.scale = 0.5/2 = 0.25; tX = (100·0.5 − 800)/2 = −375; tY = (−60·0.5 − 300)/2 = −165.
    //   left = round(200·0.25 − 375) = −325 ; right = round(1400·0.25 − 375) = −25 ⇒ width 300
    //   top  = round(400·0.25 − 165 + 26·0.25) = round(−58.5) = −58
    //   bottom = round(1300·0.25 − 165) = round(160) = 160 ⇒ height 218
    const camera: Camera = { panX: -100, panY: 60, zoom: 0.5 };
    const rect = overlayBounds({ x: 200, y: 400, width: 1200, height: 900 }, camera, { x: 800, y: 300 }, 2, HEADER_PX);
    expect(rect).toEqual({ x: -325, y: -58, width: 300, height: 218 });
  });

  it('clamps height to 0 when the scaled header swallows the body (never a negative size)', () => {
    // zoom 2, sf 1, no offset, a 10px-tall node: top = round(0+52)=52, bottom = round(20)=20 ⇒ clamp.
    const rect = overlayBounds({ x: 0, y: 0, width: 100, height: 10 }, { panX: 0, panY: 0, zoom: 2 }, { x: 0, y: 0 }, 1, HEADER_PX);
    expect(rect.height).toBe(0);
    expect(rect.width).toBe(200);
  });
});

describe('overlayContentZoom', () => {
  it('matches the canvas physical scale: camera.zoom / scaleFactor (not camera.zoom)', () => {
    // On a 125% monitor at zoom 1.5 the page must zoom by 1.5/1.25 = 1.2 to be the
    // same physical size as the DOM nodes (which render at scale(1.5/1.25)).
    expect(overlayContentZoom({ panX: 0, panY: 0, zoom: 1.5 }, 1.25)).toBeCloseTo(1.2, 9);
    expect(overlayContentZoom({ panX: 0, panY: 0, zoom: 1.5 }, 1.25)).not.toBe(1.5);
    // At scaleFactor 1 it is just the camera zoom.
    expect(overlayContentZoom({ panX: 0, panY: 0, zoom: 2 }, 1)).toBe(2);
  });
});
