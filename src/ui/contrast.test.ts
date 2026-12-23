import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_TYPE_COLOURS } from './typeColours';

const THEME = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');
const COLOURS = new Map([...THEME.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex]));

function colour(name: string): string {
  const hex = COLOURS.get(name);
  if (!hex) throw new Error(`theme.css has no --color-${name}`);
  return hex;
}

// WCAG 2 relative luminance and contrast ratio.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const TEXT_PAIRS: [string, string][] = [
  ['ink', 'white'],
  ['soft', 'white'],
  ['muted', 'white'],
  ['action-dark', 'white'],
  ['muted', 'rail'],
  ['muted', 'tint'],
  ['white', 'action'],
  ['deep', 'tint-on'],
  ['ok', 'ok-bg'],
  ['warn', 'warn-bg'],
  ['bad', 'bad-bg'],
  ['white', 'toast'],
  ['toast-accent', 'toast'],
  ...ALL_TYPE_COLOURS.map(({ text, background }): [string, string] => [text, background]),
];

describe('the colours of the theme', () => {
  it('computes the contrast as WCAG does', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it.each(TEXT_PAIRS)('%s text on %s has at least 4.5 to 1', (text, background) => {
    expect(contrast(colour(text), colour(background))).toBeGreaterThanOrEqual(4.5);
  });

  it('the outline of a field has at least 3 to 1 on white', () => {
    expect(contrast(colour('field'), colour('white'))).toBeGreaterThanOrEqual(3);
  });

  it('each type tag uses its own colours, from the theme', () => {
    for (const { line, background, text, className } of ALL_TYPE_COLOURS) {
      [line, background, text].forEach(colour);
      expect(className.split(' ').sort()).toEqual([`bg-${background}`, `text-${text}`].sort());
    }
  });
});
