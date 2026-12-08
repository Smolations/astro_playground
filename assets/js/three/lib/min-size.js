import { get as getPref } from '../../lib/preferences';

// Scale display for the system views (#4).
//
// True scale leaves the planets invisible from across the Solar System: Earth
// is about 1/2000 of a pixel with Neptune's orbit in frame. Exaggerating every
// radius by one factor fails too, since a Sun big enough to keep Earth in
// sight swallows the inner planets. So each body keeps its true position and
// orbit but is drawn at least `min_body_px` pixels in radius (a setting; 0 is
// true scale). Zoomed in past that size it is exactly true scale. Lighting,
// eclipses and orbits stay physical: they use the true radii and positions.
//
// The camera has to reach a true-scale Earth from 30 AU, so the near plane
// follows it (fitNearPlane), instead of the fixed 0.01 scene units that kept a
// tiny body at arm's length.

// Scale factor that brings a body of true on-screen radius `px` up to the
// minimum size (1 when it's already bigger, or the setting is 0).
export function minSizeScale(px) {
  const min = getPref('min_body_px');
  return min > 0 && px > 0 && px < min ? min / px : 1;
}

// The near plane sits at this fraction of the gap to the nearest surface, and
// never beyond the old fixed plane, so views framed as before draw as before.
const NEAR_FRACTION = 0.5;
const NEAR_MAX = 0.01;
const NEAR_MIN = 1e-9;

// Fit the camera's near plane to the nearest of `spheres` ([{ pos, radius }],
// world; a body's bounding sphere as drawn, rings included). Returns it.
export function fitNearPlane(camera, spheres) {
  let gap = Infinity;
  spheres.forEach(({ pos, radius }) => {
    gap = Math.min(gap, camera.position.distanceTo(pos) - radius);
  });
  const near = Math.min(NEAR_MAX, Math.max(NEAR_MIN, NEAR_FRACTION * gap));
  if (Math.abs(near - camera.near) > camera.near * 0.01) {
    camera.near = near;
    camera.updateProjectionMatrix();
  }
  return camera.near;
}
