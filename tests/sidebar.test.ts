import { describe, expect, it } from 'vitest';
import { SIDEBAR_COMPACT, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_SNAP, resolveSidebarWidth, stepSidebarWidth } from '../apps/site/src/lib/sidebar.js';

describe('sidebar width', () => {
  it('snaps to the compact version below the snap point and clamps the rest between the minimum and the maximum', () => {
    expect(resolveSidebarWidth(SIDEBAR_SNAP - 1)).toBe(SIDEBAR_COMPACT);
    expect(resolveSidebarWidth(0)).toBe(SIDEBAR_COMPACT);
    expect(resolveSidebarWidth(SIDEBAR_SNAP)).toBe(SIDEBAR_MIN);
    expect(resolveSidebarWidth(260)).toBe(260);
    expect(resolveSidebarWidth(900)).toBe(SIDEBAR_MAX);
  });

  it('falls back to the default width for a value that is not a number', () => {
    expect(resolveSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT);
    expect(resolveSidebarWidth(Number.POSITIVE_INFINITY)).toBe(SIDEBAR_DEFAULT);
  });

  it('steps with the keyboard: narrowing past the minimum collapses, widening the compact one returns to the minimum', () => {
    expect(stepSidebarWidth(SIDEBAR_DEFAULT, 1)).toBe(SIDEBAR_DEFAULT + 16);
    expect(stepSidebarWidth(SIDEBAR_MAX, 1)).toBe(SIDEBAR_MAX);
    expect(stepSidebarWidth(SIDEBAR_MIN, -1)).toBe(SIDEBAR_COMPACT);
    expect(stepSidebarWidth(SIDEBAR_COMPACT, -1)).toBe(SIDEBAR_COMPACT);
    expect(stepSidebarWidth(SIDEBAR_COMPACT, 1)).toBe(SIDEBAR_MIN);
  });
});
