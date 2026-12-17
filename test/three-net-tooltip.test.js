import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tooltipShift } from '../src/frontend/utils/threeNetTooltip.js';

// Card spans x = 100..500; tooltips stay 4 px inside its edges.
test('tooltipShift keeps an edge-bucket tooltip inside the card', () => {
  assert.equal(tooltipShift(300, 90, 100, 500), 0, 'middle bucket: no shift');
  assert.equal(tooltipShift(118, 90, 100, 500), 31, 'left edge: box moves right to x = 104');
  assert.equal(tooltipShift(490, 90, 100, 500), -39, 'right edge: box moves left to x = 496');
  assert.equal(tooltipShift(149, 90, 100, 500), 0, 'exactly fits: unchanged');
  assert.equal(tooltipShift(120, 300, 100, 300), 80, 'wider than the card: centred in it');
});

test('card buckets update the shift on hover and the arrow stays on the bucket', async () => {
  const panel = await readFile(new URL('../src/frontend/components/ServerLatencyPanel.vue', import.meta.url), 'utf8');
  assert.equal(panel.match(/@pointerenter="updateThreeNetTooltipPosition"/g)?.length, 2, 'ping and loss buckets');
  assert.match(panel, /import \{ updateThreeNetTooltipPosition \} from '\.\.\/utils\/threeNetTooltip\.js'/);

  const css = await readFile(new URL('../src/frontend/styles/main.css', import.meta.url), 'utf8');
  // A rule whose whole selector is `selector` (not part of a selector list).
  const rule = selector => css.match(new RegExp('\\}\\s*(?:/\\*[\\s\\S]*?\\*/\\s*)?' + selector.replace(/[.:]/g, '\\$&') + '\\s*\\{([^}]*)\\}'))?.[1];
  assert.match(css, /translate\(calc\(-50% \+ var\(--three-net-tooltip-shift, 0px\)\), 0\) scale\(1\)/, 'box is shifted on hover');
  assert.doesNotMatch(rule('.three-net-bucket::after') ?? 'missing --three-net-tooltip-shift', /--three-net-tooltip-shift/, 'arrow is not shifted');
  assert.doesNotMatch(rule('.three-net-bucket:hover::after') ?? 'missing --three-net-tooltip-shift', /--three-net-tooltip-shift/, 'arrow is not shifted on hover');
});
