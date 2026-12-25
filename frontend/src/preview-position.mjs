export function previewPosition(trigger, panel, viewport) {
  const gap = 8, margin = 12;
  const right = trigger.right + gap;
  let left = right + panel.width <= viewport.width - margin
    ? right
    : trigger.left - gap - panel.width;
  let top = trigger.top;
  if (left < margin) {
    left = trigger.left;
    top = trigger.bottom + gap;
    if (top + panel.height > viewport.height - margin)
      top = trigger.top - gap - panel.height;
  }
  return {
    left: Math.max(margin, Math.min(left, viewport.width - panel.width - margin)),
    top: Math.max(margin, Math.min(top, viewport.height - panel.height - margin)),
  };
}
