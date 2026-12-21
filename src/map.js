// Leaflet map (mockup 4): live user dot, destination pin + label, dashed route, candidate pins.
// Owner: agent C. Uses the global `L` (Leaflet 1.9.4 classic script in index.html).
// Self-initialises on import (contract/decisions.md D1).

import { get, set, subscribe, loadPlaces, loadMap3d } from './state.js';
import { drawBasemap } from './basemap.js';
import { usableFix, distance } from './geo.js';

const UG_LEGON = [5.6506, -0.1869];
const START_ZOOM = 16;
const AT_PICKED_M = 40; // a chosen start this close to the GPS fix is simply where they are
// Named on the home screen's map, where there is no pin yet. Few, so they don't collide.
const HOME_LABELS = { 'balme-library': 'Balme Library', jqb: 'JQB', 'great-hall': 'Great Hall', 'night-market': 'Night Market', 'central-cafeteria': 'Cafeteria', 'main-gate': 'Main Gate' };

// simulate.js announces when it owns state.user, so live GPS does not yank the dot back.
// Window event (not an import) so a broken simulate.js cannot break the map (D1).
const SIM_EVENT = 'wayfinder:simulate';

// Keep fitted points clear of the top bar (#guide-top) and the bottom overlay (guide card).
const FIT = { paddingTopLeft: [40, 120], paddingBottomRight: [40, 300], maxZoom: 18 };

const hasPos = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

// A straight last bit (path to building) longer than this has no mapped path: drawn
// dashed (ruling R18; same rule in dial.js).
const UNMAPPED_LAST_BIT_M = 40;

// Base tiles. ui-spec asks for CARTO Positron, but keyless requests to basemaps.cartocdn.com
// now return an "API KEY REQUIRED" watermark tile (checked 2026-12-12, ETag "wm-…").
// Until a key / plan is sorted, use OSM standard tiles softened to a light grey look.
// Switch back by setting TILE_SOURCE = 'carto'.
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const TILES = {
  carto: {
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    options: { subdomains: 'abcd', maxZoom: 20, attribution: `${OSM_ATTR} &copy; <a href="https://carto.com/attributions">CARTO</a>` },
  },
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: { maxZoom: 19, attribution: OSM_ATTR },
    soften: true,
  },
};
const TILE_SOURCE = 'osm';

// Same rule as guide.js: a short all-caps alias ("JQB") stands in for a long name.
function shortName(place) {
  const name = place.name || place.id || 'Destination';
  if (name.length <= 14) return name;
  const acronym = (place.aliases || []).find((a) => a && a.length <= 6 && a === a.toUpperCase());
  return acronym || name;
}

// Colours come from ui.css tokens via CSS classes (SVG attributes cannot use var()).
const CSS = `
:where(#map){height:100%}
#map.leaflet-container{background:#F2F1EE;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
#map.cw-tiles-soft .leaflet-tile-pane{filter:grayscale(1) brightness(1.1) contrast(.78)}
#map .cw-route{stroke:var(--accent,#3B5BFD)}
#map .cw-route-casing{stroke:#FFFFFF}
#map .cw-user-halo{fill:var(--accent,#3B5BFD);fill-opacity:.14;stroke:none}
#map .cw-user-dot{fill:var(--accent,#3B5BFD);fill-opacity:1;stroke:#FFFFFF;stroke-width:3px;
  filter:drop-shadow(0 1px 2px rgba(15,23,42,.25))}
#map .cw-cand{fill:var(--accent-strong,#2B44C9);fill-opacity:.95;stroke:#FFFFFF;stroke-width:2px}
#map .cw-dest-icon{background:none;border:0}
#map .cw-dest{position:absolute;left:0;bottom:0;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px}
#map .cw-dest-label{padding:4px 10px;border-radius:999px;background:var(--ink,#0F172A);color:#FFFFFF;
  font:700 12px/1.3 Inter,system-ui,sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,.2)}
#map .cw-dest svg{display:block;filter:drop-shadow(0 2px 3px rgba(15,23,42,.3))}
#map .cw-dest-pin{fill:var(--ink,#0F172A)}
#map .leaflet-tooltip.cw-cand-tip{padding:3px 9px;border:0;border-radius:999px;background:#FFFFFF;color:var(--ink,#0F172A);
  font:600 11.5px/1.3 Inter,system-ui,sans-serif;box-shadow:0 2px 6px rgba(15,23,42,.18)}
#map .leaflet-tooltip.cw-cand-tip::before{display:none}
#map .leaflet-tooltip.cw-home-tip{padding:3px 8px;border:0;border-radius:8px;background:#FFFFFF;color:var(--ink,#0F172A);
  font:500 12px/1.3 Inter,system-ui,sans-serif;box-shadow:0 1px 4px rgba(15,23,42,.18)}
#map .leaflet-tooltip.cw-home-tip::before{display:none}
#map .cw-home-dot{fill:var(--ink,#0F172A);fill-opacity:1;stroke:#FFFFFF;stroke-width:2px}
#map .leaflet-top.leaflet-right .leaflet-control-attribution{margin-top:104px;border-radius:8px 0 0 8px;
  background:rgba(255,255,255,.8);font-size:10px}
`;

const DEST_HTML = `
<div class="cw-dest">
  <span class="cw-dest-label"></span>
  <svg width="30" height="38" viewBox="0 0 30 38" aria-hidden="true">
    <path class="cw-dest-pin" d="M15 0C6.7 0 0 6.6 0 14.8 0 25.6 15 38 15 38s15-12.4 15-23.2C30 6.6 23.3 0 15 0z"/>
    <circle cx="15" cy="14.5" r="5.2" fill="#FFFFFF"/>
  </svg>
</div>`;

function init() {
  const el = document.getElementById('map');
  if (!el) {
    console.error('[map] #map not found');
    return;
  }
  if (typeof L === 'undefined') {
    console.error('[map] Leaflet failed to load');
    el.textContent = 'Map unavailable (Leaflet failed to load).';
    return;
  }

  if (!document.getElementById('cw-map-style')) {
    const style = document.createElement('style');
    style.id = 'cw-map-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  // Pinch / wheel zoom only (ui-spec). Attribution sits top-right, below #guide-top,
  // because the bottom overlay covers the usual bottom-right corner.
  const map = L.map(el, { zoomControl: false, attributionControl: false }).setView(UG_LEGON, START_ZOOM);
  L.control.attribution({ position: 'topright', prefix: '<a href="https://leafletjs.com">Leaflet</a>' }).addTo(map);
  const tiles = TILES[TILE_SOURCE];
  el.classList.toggle('cw-tiles-soft', !!tiles.soften);
  const tileLayer = L.tileLayer(tiles.url, tiles.options).addTo(map);
  // No tiles: draw the campus from our own data under them (D33). A failed load is tried
  // again on the next missing tile.
  let base = null; // null | 'loading' | 'drawn'
  function needBase() {
    if (base) return;
    base = 'loading';
    loadMap3d()
      .then((data) => {
        drawBasemap(L, map, data);
        base = 'drawn';
        show(homeLabels, true);
      })
      .catch(() => { base = null; });
  }

  // Layers are created once and only moved / shown / hidden afterwards.
  const routeLine = L.polyline([], {
    className: 'cw-route', weight: 5, dashArray: '2 10', lineCap: 'round', opacity: 1, interactive: false,
  });
  // Real route: white casing under the accent line, both solid and non-interactive.
  const routeCasing = L.polyline([], {
    className: 'cw-route-casing', weight: 10, lineCap: 'round', lineJoin: 'round', opacity: 1, interactive: false,
  });
  const routeMain = L.polyline([], {
    className: 'cw-route', weight: 6, lineCap: 'round', lineJoin: 'round', opacity: 1, interactive: false,
  });
  // Unmapped last bit of a real route: dashed like the straight-line fallback.
  const routeLastBit = L.polyline([], {
    className: 'cw-route', weight: 5, dashArray: '2 10', lineCap: 'round', opacity: 1, interactive: false,
  });
  const userHalo = L.circleMarker(UG_LEGON, { className: 'cw-user-halo', radius: 26, interactive: false });
  const userDot = L.circleMarker(UG_LEGON, { className: 'cw-user-dot', radius: 9, interactive: false });
  const destPin = L.marker(UG_LEGON, {
    icon: L.divIcon({ className: 'cw-dest-icon', html: DEST_HTML, iconSize: [0, 0], iconAnchor: [0, 0] }),
    interactive: false,
    keyboard: false,
    zIndexOffset: 1000,
  });
  const candidatePins = []; // pool, grown on demand, reused

  const show = (layer, on) => {
    if (on && !map.hasLayer(layer)) layer.addTo(map);
    else if (!on && map.hasLayer(layer)) layer.remove();
  };

  let follow = true;      // keep the user dot in view until the student pans the map
  let firstFix = true;
  let lastDestId = null;
  let lastCandKey = '';
  let fittedRouteKey = null; // destId whose route bounds were last fitted

  map.on('dragstart', () => { follow = false; });

  // A usable route: not a fallback, for the current destination, with points. Else null.
  function realRoute(s) {
    const r = s.route;
    if (!r || r.fallback || !hasPos(s.destination) || r.destId !== s.destination.id) return null;
    if (!Array.isArray(r.points) || r.points.length < 2) return null;
    return r;
  }

  function fitGuide(s) {
    const pts = [];
    if (hasPos(s.destination)) pts.push([s.destination.lat, s.destination.lng]);
    if (hasPos(s.user)) pts.push([s.user.lat, s.user.lng]);
    const r = realRoute(s);
    if (r) {
      for (const p of r.points) if (hasPos(p)) pts.push([p.lat, p.lng]);
      fittedRouteKey = r.destId;
    }
    if (pts.length > 1) map.fitBounds(pts, FIT);
    else if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 17));
    follow = true;
  }

  // Home screen: the student, or the middle of campus, in the strip of map that shows.
  const homeLabels = L.layerGroup();
  const labelOf = new Map(); // place id -> its marker
  loadPlaces()
    .then((places) => {
      for (const p of places) {
        if (!HOME_LABELS[p.id]) continue;
        const dot = L.circleMarker([p.lat, p.lng], { className: 'cw-home-dot', radius: 5, interactive: false })
          .bindTooltip(HOME_LABELS[p.id], { permanent: true, direction: 'top', offset: [0, -6], className: 'cw-home-tip' });
        labelOf.set(p.id, dot);
        if (get().destination?.id !== p.id) dot.addTo(homeLabels);
      }
    })
    .catch(() => {}); // search.js reports it

  tileLayer.on('tileerror', needBase);
  if (navigator.onLine === false) needBase();

  function showHome(s) {
    map.setView(usableFix(s.user) ? [s.user.lat, s.user.lng] : UG_LEGON, START_ZOOM, { animate: false });
  }

  function drawUser(s) {
    const u = s.user;
    if (!hasPos(u)) {
      show(userDot, false);
      show(userHalo, false);
      return;
    }
    const ll = [u.lat, u.lng];
    userHalo.setLatLng(ll);
    userDot.setLatLng(ll);
    show(userHalo, true);
    show(userDot, true);

    if (s.screen === 'identify') {
      // Not for every GPS jitter: only once the dot nears the edge of the strip.
      if (usableFix(u) && !map.getBounds().pad(-0.25).contains(ll)) showHome(s);
    } else if (firstFix) {
      firstFix = false;
      if (hasPos(s.destination)) fitGuide(s);
      else map.setView(ll, Math.max(map.getZoom(), START_ZOOM));
    } else if (follow) {
      map.panInside(ll, { paddingTopLeft: FIT.paddingTopLeft, paddingBottomRight: FIT.paddingBottomRight });
    }
  }

  function drawDestination(s) {
    const d = s.destination;
    // The destination has its own pin and name.
    for (const [id, dot] of labelOf) d?.id === id ? homeLabels.removeLayer(dot) : homeLabels.addLayer(dot);
    if (!hasPos(d)) {
      show(destPin, false);
      lastDestId = null;
      return;
    }
    destPin.setLatLng([d.lat, d.lng]);
    show(destPin, true);
    const label = destPin.getElement()?.querySelector('.cw-dest-label');
    if (label) label.textContent = shortName(d);

    if (d.id !== lastDestId) {
      lastDestId = d.id;
      fittedRouteKey = null;
      fitGuide(s); // guidance starts
    }
  }

  let lineUserKey = null; // position drawLine last ran with
  const posKey = (u) => (hasPos(u) ? `${u.lat},${u.lng}` : '');

  function drawLine(s) {
    lineUserKey = posKey(s.user);
    const r = realRoute(s);
    if (r) {
      // The walked part is not drawn: rest runs from the user's projected point to the end.
      // With progress but under 2 points left (arrived), nothing is left to draw.
      const prog = r.progress;
      const rest = prog ? (Array.isArray(prog.rest) && prog.rest.length >= 2 ? prog.rest : []) : r.points;
      const ll = rest.filter(hasPos).map((p) => [p.lat, p.lng]);
      show(routeLine, false);
      if (ll.length < 2) {
        show(routeCasing, false);
        show(routeMain, false);
        show(routeLastBit, false);
        return;
      }
      // A long straight last bit is dashed; the user may already be on it.
      let solid = ll;
      let dashed = [];
      if (r.lastBitM > UNMAPPED_LAST_BIT_M) {
        const onLastBit = prog && Number.isFinite(prog.alongM) && Number.isFinite(r.lengthM) &&
          prog.alongM >= r.lengthM - r.lastBitM - 0.01;
        if (onLastBit) { solid = []; dashed = ll; } else { solid = ll.slice(0, -1); dashed = ll.slice(-2); }
      }
      const hasSolid = solid.length >= 2;
      if (hasSolid) {
        routeCasing.setLatLngs(solid);
        routeMain.setLatLngs(solid);
      }
      show(routeCasing, hasSolid);
      show(routeMain, hasSolid);
      if (dashed.length >= 2) routeLastBit.setLatLngs(dashed);
      show(routeLastBit, dashed.length >= 2);
      if (hasSolid) routeMain.bringToFront();
      return;
    }
    show(routeCasing, false);
    show(routeMain, false);
    show(routeLastBit, false);
    if (hasPos(s.user) && hasPos(s.destination)) {
      routeLine.setLatLngs([[s.user.lat, s.user.lng], [s.destination.lat, s.destination.lng]]);
      show(routeLine, true);
    } else {
      show(routeLine, false);
    }
  }

  function drawCandidates(s) {
    const cands = Array.isArray(s.candidates) ? s.candidates.filter(hasPos) : [];
    cands.forEach((c, i) => {
      let pin = candidatePins[i];
      if (!pin) {
        pin = L.circleMarker([c.lat, c.lng], { className: 'cw-cand', radius: 8 })
          .bindTooltip('', { permanent: true, direction: 'top', offset: [0, -8], className: 'cw-cand-tip' });
        candidatePins.push(pin);
      }
      pin.setLatLng([c.lat, c.lng]);
      pin.setTooltipContent(`${i + 1}. ${shortName(c)}`);
      show(pin, true);
    });
    for (let i = cands.length; i < candidatePins.length; i++) show(candidatePins[i], false);

    const key = cands.map((c) => c.id).join('|');
    if (key && key !== lastCandKey) {
      const pts = cands.map((c) => [c.lat, c.lng]);
      if (hasPos(s.user)) pts.push([s.user.lat, s.user.lng]);
      map.fitBounds(pts, FIT);
    }
    lastCandKey = key;
  }

  // --- live GPS -----------------------------------------------------------
  let watchId = null;
  let simActive = false;
  let geoDenied = false;

  function onFix(pos) {
    if (simActive) return; // simulation owns state.user
    const { latitude, longitude, accuracy } = pos.coords;
    const fix = { lat: latitude, lng: longitude, accuracy };
    // A start the student picked gives way only to a fix that can place them on campus.
    // One chosen over a working GPS stays, unless they are standing at it anyway.
    const u = get().user;
    if (u.picked && (!usableFix(fix) || (u.picked.keep && distance(u, fix) > AT_PICKED_M))) return;
    set({ user: { ...get().user, ...fix, picked: null } });
  }

  function onGeoError(err) {
    if (err && err.code === 1) {
      geoDenied = true; // PERMISSION_DENIED: do not keep retrying
      stopWatch();
    }
    console.warn('[map] geolocation:', err && err.message);
  }

  function startWatch() {
    if (get().holdGps || watchId !== null || simActive || geoDenied || document.hidden) return;
    if (!('geolocation' in navigator)) return;
    watchId = navigator.geolocation.watchPosition(onFix, onGeoError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 20000,
    });
  }

  function stopWatch() {
    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
  }

  // Save battery: no GPS while the tab is hidden or a simulation owns the dot.
  document.addEventListener('visibilitychange', () => (document.hidden ? stopWatch() : startWatch()));
  window.addEventListener('pagehide', stopWatch);
  window.addEventListener(SIM_EVENT, (e) => {
    simActive = !!(e.detail && e.detail.active);
    if (simActive) stopWatch();
    else startWatch();
  });

  // --- state wiring -------------------------------------------------------
  function onState(s, patch) {
    const all = !patch;
    // Home shows a strip of map and the guide all of it: measure before fitting anything.
    if (patch && 'screen' in patch && s.screen === 'guide' && s.view === 'map') {
      map.stop();
      map.invalidateSize({ animate: false });
    }
    if (all || 'destination' in patch) drawDestination(s);
    if (all || 'user' in patch) drawUser(s);
    // Heading-only user updates (~7 Hz) do not move the line.
    if (all || 'destination' in patch || 'route' in patch || ('user' in patch && posKey(s.user) !== lineUserKey)) drawLine(s);
    // The route usually arrives after the destination: refit once to include the whole route.
    if (patch && 'route' in patch && s.screen === 'guide' && follow) {
      const r = realRoute(s);
      if (r && r.destId !== fittedRouteKey) fitGuide(s);
    }
    if (all || 'candidates' in patch) drawCandidates(s);

    if (patch && 'holdGps' in patch) startWatch();

    const home = s.screen === 'identify';
    if (all || 'screen' in patch) {
      show(homeLabels, home || base === 'drawn'); // our own map has no names on it
      if (home) {
        requestAnimationFrame(() => {
          map.invalidateSize({ animate: false });
          if (get().screen === 'identify') showHome(get());
        });
      }
    }

    // Leaflet mis-sizes while hidden: resize when the map becomes visible (D6, ui-spec).
    // ui.css / D reveal it in their own subscribers, so wait a frame.
    const shown = s.view === 'map' && s.screen === 'guide';
    if (patch && shown && ('view' in patch || 'screen' in patch)) {
      const startingGuide = 'screen' in patch;
      requestAnimationFrame(() => {
        map.invalidateSize();
        if (startingGuide) fitGuide(get());
      });
    }
  }

  subscribe(onState);
  onState(get(), null);
  startWatch();
}

if (typeof document !== 'undefined') init();
