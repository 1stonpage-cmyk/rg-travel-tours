/**
 * Route photo hover zoom (owner decision 2026-12-02) — "HOVER (pointer
 * devices only, @media (hover:hover))" is a CSS requirement, not a React
 * one: `window.matchMedia` does not exist in jsdom at all
 * (`EntityForm.tsx`/`CatalogPreview.tsx` both guard around this already),
 * so there is nothing to assert by rendering the component and poking at
 * computed styles. This reads the real `index.css` source instead — the
 * same shape `contrast.test.ts` uses for its own token guard — and pins
 * that the zoom rule is nested inside `@media (hover: hover)`, never a bare
 * `:hover` that would stick on a touch device after a tap.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const clientRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const css = readFileSync(join(clientRoot, 'src/index.css'), 'utf8');

describe('route photo hover zoom (index.css)', () => {
  it('defines .route-photo-frame:hover .route-photo-img INSIDE an @media (hover: hover) block', () => {
    const mediaBlocks = [...css.matchAll(/@media\s*\(hover:\s*hover\)[^{]*\{([\s\S]*?)\n\}/g)];
    expect(mediaBlocks.length, 'no @media (hover: hover) block found at all').toBeGreaterThan(0);

    const hasZoomRuleInsideHoverMedia = mediaBlocks.some((block) =>
      /\.route-photo-frame:hover\s+\.route-photo-img\s*\{[^}]*transform:\s*scale/.test(block[1]!),
    );
    expect(
      hasZoomRuleInsideHoverMedia,
      'the zoom transform must be declared inside an @media (hover: hover) block',
    ).toBe(true);
  });

  it('does NOT declare the zoom transform as a bare (non-media-gated) :hover rule', () => {
    // Strip every @media block first, so only top-level (ungated) rules remain.
    const withoutMediaBlocks = css.replace(/@media[^{]*\{[\s\S]*?\n\}/g, '');
    expect(
      /\.route-photo-frame:hover\s+\.route-photo-img\s*\{[^}]*transform:\s*scale/.test(
        withoutMediaBlocks,
      ),
    ).toBe(false);
  });

  it('shows the expand icon on keyboard focus even without hover capability', () => {
    expect(css).toMatch(
      /\.route-photo-frame:focus-visible\s+\.route-photo-expand\s*\{[^}]*opacity:\s*1/,
    );
  });

  it('disables the zoom transform under prefers-reduced-motion while keeping the icon rule untouched', () => {
    expect(css).toMatch(
      /@media\s*\(hover:\s*hover\)\s*and\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?transform:\s*none/,
    );
  });
});
