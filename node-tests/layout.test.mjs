import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewPosition } from '../frontend/src/preview-position.mjs';
const trigger = { left: 100, right: 180, top: 100, bottom: 130 };
const panel = { width: 280, height: 160 };
test('preview fits beside its trigger without entering the graph layout', () => {
  assert.deepEqual(previewPosition(trigger, panel, { width: 1000, height: 600 }), { left: 188, top: 100 });
  assert.deepEqual(previewPosition({ ...trigger, left: 800, right: 880 }, panel, { width: 1000, height: 600 }), { left: 512, top: 100 });
});
test('preview stays inside narrow and short viewports', () => {
  assert.deepEqual(previewPosition(trigger, panel, { width: 390, height: 600 }), { left: 98, top: 138 });
  assert.deepEqual(previewPosition({ ...trigger, top: 400, bottom: 430 }, panel, { width: 390, height: 500 }), { left: 98, top: 232 });
  assert.deepEqual(previewPosition(trigger, { width: 100, height: 60 }, { width: 124, height: 84 }), { left: 12, top: 12 });
});
