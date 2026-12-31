import { PNG } from 'pngjs';
import type { Rect } from './types.js';

/**
 * Look for a newly painted panel attached to the live value. Scan outward
 * above and below it. A border on either side works even on a white canvas.
 * Return no region for scattered changes, a resize or two possible panels.
 */
export function openedMenu(before: Buffer, after: Buffer, value: Rect) {
  if (![value.x, value.y, value.width, value.height].every(Number.isFinite) || value.width <= 0 || value.height <= 0) return;
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  if (a.width !== b.width || a.height !== b.height) return;
  const changed = (x: number, y: number) => {
    const i = (y * a.width + x) * 4;
    return Math.abs(a.data[i]! - b.data[i]!) >= 8 ||
      Math.abs(a.data[i + 1]! - b.data[i + 1]!) >= 8 ||
      Math.abs(a.data[i + 2]! - b.data[i + 2]!) >= 8;
  };
  const initialLeft = Math.max(0, Math.floor(value.x - value.width / 3));
  const initialRight = Math.min(a.width, Math.ceil(value.x + value.width * 1.6));
  const margin = Math.ceil(value.height / 2); // room to inspect a border and shadow

  // The value crop can omit much of the field. Follow a newly painted
  // border or highlighted row across the middle half of the value before
  // widening the scan. Unrelated changes off to one side cannot extend it.
  function scanLimits(start: number, step: number) {
    const strips: { lo: number; hi: number; y: number }[] = [];
    let left = initialLeft, right = initialRight;
    const min = Math.max(0, Math.floor(value.x - value.width));
    const max = Math.min(a.width, Math.ceil(value.x + 2 * value.width));
    const center = Math.floor(value.x + value.width / 2);
    for (let y = start; y >= 0 && y < a.height && Math.abs(y - start) <= value.height; y += step) {
      let lo = center, hi = center;
      while (lo > min && changed(lo - 1, y)) lo--;
      while (hi < max && changed(hi, y)) hi++;
      if (lo > value.x + value.width / 4 || hi < value.x + value.width * .75) continue;
      if (lo > initialLeft && hi < initialRight) continue;
      strips.push({ lo, hi: hi - 1, y });
      if (lo <= initialLeft) left = Math.min(left, lo - margin);
      if (hi >= initialRight) right = Math.max(right, hi + margin);
    }
    return { left: Math.max(min, left), right: Math.min(max, right), strips };
  }

  // An incomplete panel still counts when checking for two possible menus.
  function scan(start: number, step: number): Rect | 'incomplete' | undefined {
    const { left, right, strips } = scanLimits(start, step);
    let first = -1, last = -1, minX = right, maxX = left;
    for (let y = start; y >= 0 && y < a.height; y += step) {
      if (first < 0 && Math.abs(y - start) > value.height) break;
      if (last >= 0 && Math.abs(y - last) > Math.max(2, value.height / 6)) break;
      let lo = right, hi = left;
      for (let x = left; x < right; x++) {
        if (changed(x, y)) { lo = Math.min(lo, x); hi = x; }
      }
      // The change must span the control, not just a caret or a nearby word.
      if (lo > value.x + value.width / 4 || hi < value.x + value.width * .75) continue;
      if (first < 0) first = y;
      last = y;
      minX = Math.min(minX, lo);
      maxX = Math.max(maxX, hi);
    }
    const height = Math.abs(last - first) + 1;
    if (first < 0 || height < value.height) return;
    // Even one clipped edge can turn a longer label into a valid prefix.
    if (minX === left || maxX === right - 1 || last === 0 || last === a.height - 1) return 'incomplete';
    if (minX > initialLeft && maxX < initialRight - 1) {
      return { x: minX, y: Math.min(first, last), width: maxX - minX + 1, height };
    }

    // A focus underline alone can widen the search. Only admit a wider
    // panel when both ends of the same strip continue down (or up) its
    // sides. Prefer the widest connected strip so a shorter focus line
    // above a filled panel cannot clip the option text.
    strips.sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));
    for (const { lo, hi, y } of strips) {
      if ((y - first) * step < 0 || (last - y) * step < 0) continue;
      if (minX <= initialLeft && lo > initialLeft) continue;
      if (maxX >= initialRight - 1 && hi < initialRight - 1) continue;
      // Ignore a thin shadow, but never discard a wider part of the menu.
      if (lo - minX > margin || maxX - hi > margin || Math.abs(y - first) > margin) continue;
      let end = y;
      while (end !== last && changed(lo, end + step) && changed(hi, end + step)) end += step;
      const connectedHeight = Math.abs(end - y) + 1;
      if (connectedHeight < value.height || Math.abs(last - end) > margin) continue;
      // Even inside the shadow allowance, an earlier full-width strip
      // means we would be restarting partway through a broken panel.
      if (strips.some(s => (y - s.y) * step > 0 && s.lo <= lo && s.hi >= hi)) return 'incomplete';
      // A shadow can taper at different rates on each side. If either
      // edge resumes after a gap, stopping here would clip the last option.
      for (const x of [lo, hi]) {
        for (let row = end; row !== last; row += step) {
          if (!changed(x, row) && changed(x, row + step)) return 'incomplete';
        }
      }
      return { x: lo, y: Math.min(y, end), width: hi - lo + 1, height: connectedHeight };
    }
    return 'incomplete';
  }
  const above = scan(Math.floor(value.y) - 1, -1);
  const below = scan(Math.ceil(value.y + value.height), 1);
  if (above && below) return;
  const panel = above ?? below;
  if (!panel || panel === 'incomplete') return;
  const contains = (box: Rect) => {
    if (box.x < panel.x || box.y < panel.y || box.x + box.width > panel.x + panel.width ||
        box.y + box.height > panel.y + panel.height) return false;
    // Check the complete row. Individual words may be unchanged.
    for (let y = Math.floor(box.y); y < box.y + box.height; y++) {
      for (let x = Math.floor(box.x); x < box.x + box.width; x++) {
        if (changed(x, y)) return true;
      }
    }
    return false;
  };
  return {
    bounds: panel,
    contains,
    // Keep straddling words until the full row can be checked against the panel.
    overlaps: (box: Rect) => box.x < panel.x + panel.width && box.x + box.width > panel.x &&
      box.y < panel.y + panel.height && box.y + box.height > panel.y,
  };
}
