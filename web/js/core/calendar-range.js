// Interpolate grid coordinates so fast pointer moves don't skip quarter-hours.
export function sweptSlots(from, to) {
  const steps = Math.max(Math.abs(to.day - from.day), Math.abs(to.row - from.row), 1);
  return Array.from({ length: steps + 1 }, (_, i) => ({
    day: from.day + Math.round((to.day - from.day) * i / steps),
    row: from.row + Math.round((to.row - from.row) * i / steps),
  }));
}

// Keep the originating day; stop at the first unavailable or occupied slot.
export function bookingRange(anchor, target, canBook) {
  if (!canBook(anchor)) return null;
  let edge = anchor;
  const step = Math.sign(target - anchor);
  for (let row = anchor + step; step && row !== target + step && canBook(row); row += step) edge = row;
  return { first: Math.min(anchor, edge), last: Math.max(anchor, edge) };
}

// Half-open runs give the whole colored block one label and no hit target.
export function availableRuns(rows) {
  const runs = [];
  let start = null;
  for (let i = 0; i <= rows.length; i++) {
    if (rows[i]) start ??= i;
    else if (start !== null) {
      runs.push({ start, end: i });
      start = null;
    }
  }
  return runs;
}
