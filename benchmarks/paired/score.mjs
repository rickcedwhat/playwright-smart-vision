export function within([x, y], [left, top, width, height]) {
  return x >= left && y >= top && x < left + width && y < top + height;
}

export function score(row, observation) {
  const { click, read, region, accepted } = observation;
  if (accepted !== undefined) {
    const box = row.valueBox ?? row.box;
    return {
      regionCorrect: !!region && within([region.x + region.width / 2, region.y + region.height / 2], box),
      readCorrect: read === row.value,
      assertionCorrect: accepted === (row.query === row.value),
    };
  }
  if (!row.box && !click && observation.miss?.startsWith('Text scope anchor ')) {
    return { outcome: 'unavailable' };
  }
  if (!row.box) return { outcome: click ? 'false-pass' : 'rejected' };
  return { outcome: !click ? 'miss' : within(click, row.box) ? 'hit' : 'wrong-location' };
}

export function applicable(row, method) {
  switch (method) {
    case 'full': return !!row.query;
    case 'scoped': return !!row.scope;
    case 'template': return !!row.target;
    case 'field': return !!row.field;
    default: throw new Error('Unknown method ' + method);
  }
}
