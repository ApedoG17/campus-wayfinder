// Small synthetic path graphs for route tests, laid out in local metres.
import { fromLocal } from '../../src/geo.js';

export const ORIGIN = { lat: 5.65, lng: -0.18 };

// Point x metres east, y metres north of ORIGIN.
export const at = (x, y) => fromLocal({ x, y }, ORIGIN);

// paths.json-shaped object from local-metre nodes and [a, b, class] edges.
export function graphJson(nodesXY, edges) {
  return {
    version: 1,
    built: 'fixture',
    source: 'tests/fixtures/grid-graph.js',
    nodes: nodesXY.map(([x, y]) => {
      const p = at(x, y);
      return [p.lat, p.lng];
    }),
    edges,
  };
}

// A place at local (x, y); outlineXY is [[x, y], ...] in local metres (may be []).
export function placeAt(x, y, outlineXY = [], id = 'fixture-place') {
  const c = at(x, y);
  return {
    id,
    name: id,
    lat: c.lat,
    lng: c.lng,
    outline: outlineXY.map(([ox, oy]) => {
      const p = at(ox, oy);
      return [p.lat, p.lng];
    }),
  };
}
