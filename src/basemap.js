// The campus drawn from our own data/map3d.json, for when map tiles can't load (#46, D33).
// It sits under the tile pane, so tiles that do arrive simply cover it. map.js calls it.

const AREA = { grass: '#E3EBDD', park: '#DCE7D5', pitch: '#D6E3CE', wood: '#D3E0CB', water: '#CFDFEA', parking: '#E6E8EB', builtup: '#EEECE8' };
const ROAD = { trunk: 9, major: 7, road: 5, service: 3, path: 2 };

// Flat [x, z, ...] metres (x east, z south of origin) -> [[lat, lng], ...]
export function toLatLngs(flat, origin) {
  const mLng = 111320 * Math.cos((origin.lat * Math.PI) / 180);
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([origin.lat - flat[i + 1] / 110540, origin.lng + flat[i] / mLng]);
  return out;
}

export function drawBasemap(L, map, data) {
  const pane = map.createPane('cw-base');
  pane.style.zIndex = 150; // Leaflet's tiles are at 200
  pane.style.pointerEvents = 'none';
  const renderer = L.canvas({ pane: 'cw-base', padding: 0.5 });
  const ll = (flat) => toLatLngs(flat, data.origin);
  const shape = (outer, holes, style) => L.polygon([ll(outer), ...holes.map(ll)], { renderer, interactive: false, ...style });
  const layers = data.areas.map(([kind, outer, holes]) => shape(outer, holes, { stroke: false, fillColor: AREA[kind] || '#EEECE8', fillOpacity: 1 }));
  for (const [kind, , line] of data.roads) {
    layers.push(L.polyline(ll(line), { renderer, interactive: false, color: kind === 'path' ? '#C9CDD3' : '#FFFFFF', weight: ROAD[kind] || 3 }));
  }
  for (const [, , outer, holes] of data.buildings) {
    layers.push(shape(outer, holes, { color: '#BFC4CC', weight: 1, fillColor: '#D9DCE1', fillOpacity: 1 }));
  }
  return L.layerGroup(layers).addTo(map);
}
