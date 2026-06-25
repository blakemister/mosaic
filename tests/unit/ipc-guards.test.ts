import { describe, it, expect } from 'vitest';
import {
  assertHttpUrl,
  isHttpUrl,
  assertDipRect,
  isDipRect,
  isFiniteNumber,
  isNonEmptyString,
  IpcValidationError,
} from '../../src/shared/ipc-guards';

describe('assertHttpUrl', () => {
  it('accepts http/https and returns the normalized href', () => {
    expect(assertHttpUrl('https://example.com')).toBe('https://example.com/');
    expect(assertHttpUrl('http://localhost:5173/path?q=1')).toBe('http://localhost:5173/path?q=1');
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['file:', 'file:///C:/Windows/System32/calc.exe'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['about:', 'about:blank'],
    ['chrome:', 'chrome://settings'],
  ])('rejects the dangerous %s scheme BEFORE any side effect', (_label, hostile) => {
    expect(() => assertHttpUrl(hostile)).toThrow(IpcValidationError);
  });

  it('rejects non-strings and non-absolute / garbage urls', () => {
    expect(() => assertHttpUrl(42)).toThrow(IpcValidationError);
    expect(() => assertHttpUrl(null)).toThrow(IpcValidationError);
    expect(() => assertHttpUrl('not a url')).toThrow(IpcValidationError);
    expect(() => assertHttpUrl('example.com')).toThrow(IpcValidationError); // no scheme ⇒ not absolute
  });

  it('isHttpUrl is the non-throwing mirror', () => {
    expect(isHttpUrl('https://a.test')).toBe(true);
    expect(isHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isHttpUrl(undefined)).toBe(false);
  });
});

describe('isDipRect / assertDipRect', () => {
  it('accepts a valid rect AND a negative-origin (seam-straddling) rect', () => {
    expect(isDipRect({ x: 10, y: 20, width: 800, height: 480 })).toBe(true);
    // The hard case: a node straddling a bezel seam has a NEGATIVE x but valid size.
    expect(isDipRect({ x: -384, y: 7, width: 960, height: 689 })).toBe(true);
    expect(assertDipRect({ x: -384, y: 7, width: 960, height: 689 })).toEqual({ x: -384, y: 7, width: 960, height: 689 });
  });

  it('rejects negative or non-finite size, and missing/garbage fields', () => {
    expect(isDipRect({ x: 0, y: 0, width: -1, height: 10 })).toBe(false); // negative width
    expect(isDipRect({ x: 0, y: 0, width: 10, height: -1 })).toBe(false); // negative height
    expect(isDipRect({ x: 0, y: 0, width: Number.NaN, height: 10 })).toBe(false);
    expect(isDipRect({ x: 0, y: 0, width: Infinity, height: 10 })).toBe(false);
    expect(isDipRect({ x: 0, y: 0, width: 10 })).toBe(false); // missing height
    expect(isDipRect({ x: '0', y: 0, width: 10, height: 10 })).toBe(false); // string x
    expect(isDipRect(null)).toBe(false);
    expect(isDipRect('rect')).toBe(false);
    expect(() => assertDipRect({ x: 0, y: 0, width: -1, height: 10 })).toThrow(IpcValidationError);
  });
});

describe('primitive guards', () => {
  it('isFiniteNumber excludes NaN/Infinity/non-numbers', () => {
    expect(isFiniteNumber(0)).toBe(true);
    expect(isFiniteNumber(-3.5)).toBe(true);
    expect(isFiniteNumber(Number.NaN)).toBe(false);
    expect(isFiniteNumber(Infinity)).toBe(false);
    expect(isFiniteNumber('5')).toBe(false);
  });

  it('isNonEmptyString excludes empty and non-strings', () => {
    expect(isNonEmptyString('x')).toBe(true);
    expect(isNonEmptyString('')).toBe(false);
    expect(isNonEmptyString(0)).toBe(false);
  });
});
