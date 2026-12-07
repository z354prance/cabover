// Which US state a point is in, worked out on this device from state outlines (us-atlas, ISC; U.S. Census data).
// The location never leaves the phone.
let statesP = null;
const load = () => (statesP ||= fetch('/vendor/geo/us-states.json').then(r => r.json()).then(j => j.states));

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** The two-letter state for a longitude/latitude, or null (outside the US, or right on a border). */
export async function stateAt(lon, lat) {
  const states = await load();
  for (const [st, polys] of Object.entries(states)) {
    for (const [outer, ...holes] of polys) if (inRing(lon, lat, outer) && !holes.some(h => inRing(lon, lat, h))) return st;
  }
  return null;
}
