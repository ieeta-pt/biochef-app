import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const THEME = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');

it('gives every select our own arrow, 12 px from the edge, outside the layers so px-3 does not undo it', () => {
  const rule = /\nselect:not\(\[multiple\]\) \{([^}]*)\}/.exec(THEME);
  expect(rule).not.toBeNull();
  const body = rule![1];
  expect(body).toContain('appearance: none;');
  expect(body).toContain('background-position: right 12px center;');
  expect(body).toMatch(/padding-right: (\d+)px;/);
  expect(Number(/padding-right: (\d+)px;/.exec(body)![1])).toBeGreaterThanOrEqual(12 + 12 + 8);
  // Not inside a layer: the rule starts at the beginning of a line, after every @layer block is closed.
  const before = THEME.slice(0, rule!.index);
  expect((before.match(/\{/g) ?? []).length).toBe((before.match(/\}/g) ?? []).length);
});
