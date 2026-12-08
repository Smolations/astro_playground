// In-page helpers for the render driver (shot.js injects this before any page
// script runs). Steps call them by name: `probe.nonEmpty()`,
// `probe.subsolarError('2026-01-15T06:00:00')`, ...
//
// Everything reads the live view through `window.__astro`, the dev-only test
// seam published by the system and body views (assets/js/three/lib/test-hook.js).
// Async helpers return promises; the driver awaits them.

(() => {
  const AU_KM = 149597870.7;
  const DEG = 180 / Math.PI;

  const h = () => {
    if (!window.__astro) throw new Error('no view on the page yet (window.__astro unset)');
    return window.__astro;
  };

  const entry = (name) => {
    const e = h().model.orbits.find((o) => o.body && o.body.name === name);
    if (!e) throw new Error(`no body named ${name} in this system`);
    return e;
  };

  const frames = (n = 2) =>
    new Promise((resolve) => {
      const tick = (left) => (left <= 0 ? resolve() : requestAnimationFrame(() => tick(left - 1)));
      tick(n);
    });

  // Wait until level of detail has caught up with the camera (#30): every body
  // shows the tier its on-screen size calls for, with nothing loading. Call it
  // after moving the camera and before reading pixels.
  const lodSettle = async (timeoutMs = 20000) => {
    const t0 = performance.now();
    await frames(2);
    while (!h().model.lodSettled()) {
      if (performance.now() - t0 > timeoutMs) throw new Error('level of detail did not settle');
      await frames(1);
    }
    await frames(2); // let swapped textures reach the screen
  };

  // Wait until the picture is stable: a Focus dolly has finished, the camera
  // has stopped moving relative to its target (OrbitControls damping after a
  // drag or wheel), and level of detail has settled. The driver runs it before
  // every shot; specs call it after moving the camera instead of a fixed wait.
  const settle = async (timeoutMs = 30000) => {
    const t0 = performance.now();
    const late = () => {
      if (performance.now() - t0 > timeoutMs) throw new Error('the view did not settle');
    };
    const { model: m, camera, controls } = h();
    while (m._focus || m._focusRequested) {
      late();
      await frames(1);
    }
    const last = camera.position.clone().sub(controls.target);
    for (let still = 0; still < 3; ) {
      late();
      await frames(1);
      const offset = camera.position.clone().sub(controls.target);
      still = offset.distanceTo(last) <= 1e-6 * Math.max(offset.length(), 1e-9) ? still + 1 : 0;
      last.copy(offset);
    }
    await lodSettle(Math.max(1000, timeoutMs - (performance.now() - t0)));
  };

  const post = (path, body) =>
    fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => {
      if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}`);
      return r.json();
    });

  // Pinning changes settings behind the GUI's back; redraw it so a shot shows
  // the real state (e.g. "Animate?" unchecked).
  const syncGui = () => {
    const gui = window.__astro && window.__astro.gui;
    if (gui) gui.controllersRecursive().forEach((c) => c.updateDisplay());
  };

  const nowUtc = () => new Date().toISOString().replace(/\.\d+Z$/, '');

  // Lon/lat (deg) of a vector in a body-fixed frame whose +x is lon 0, +y 90°E
  // and +z north (SPICE's IAU_* convention).
  const lonLat = (x, y, z) => {
    const r = Math.hypot(x, y, z);
    return { lon: Math.atan2(y, x) * DEG, lat: Math.asin(z / r) * DEG };
  };

  // Where a world direction lands on a rendered body, as lon/lat. The mesh is
  // built with texture lon 0 on local +X, north on +Y and 90°E on −Z, so undo
  // the mesh rotation and map back to the IAU convention.
  const renderedLonLat = (name, dirWorld) => {
    const v = dirWorld.clone().normalize().applyQuaternion(entry(name).mesh.quaternion.clone().invert());
    return lonLat(v.x, -v.z, v.y);
  };

  // Great-circle separation of two lon/lat points, in degrees.
  const separation = (a, b) => {
    const r = Math.PI / 180;
    const c =
      Math.sin(a.lat * r) * Math.sin(b.lat * r) +
      Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.cos((a.lon - b.lon) * r);
    return Math.acos(Math.min(1, Math.max(-1, c))) * DEG;
  };

  // SPICE truth: lon/lat of `target` as seen from `observer`, in `frame`.
  const spiceLonLat = async (utc, target, observer, frame) => {
    const s = await post('/api/get_state', { date: utc, target, observer, frame });
    return lonLat(s.x, s.y, s.z);
  };

  // Render `body` from the camera position `place(centre, sunDir, radius)`
  // with the Sun light hidden, and sample surface points: Fibonacci-sphere
  // normals on the visible face (away from the limb), each with its pixel
  // brightness (r+g+b) and dot with the Sun direction. Follows the body and
  // pauses the clock first. It measures the ground, so a cloud layer is hidden
  // for the sampled frame. Options: hideAmbient, noReflected (zero
  // moonlight/earthshine for this one frame).
  const sampleSurface = async (body, place, { hideAmbient = false, noReflected = false } = {}) => {
    const { model: m, camera, controls, renderer, scene, THREE } = h();
    m.guiSettings.animate = false;
    m.guiSettings.follow = body;
    await frames(3);

    const e = entry(body);
    const r = e.worldRadius;
    const c = e.orbit.positionAtEt(m.et);
    const sun = m.sunDirWorld.clone().normalize();
    controls.target.copy(c);
    camera.position.copy(place(c, sun, r));
    controls.update();
    await settle();
    m.sunLight.visible = false;
    if (hideAmbient) m.ambientLight.visible = false;
    await frames(3);

    const refl = e.lighting && e.lighting.uReflColor.value;
    const saved = refl && refl.clone();
    if (noReflected && refl) refl.setRGB(0, 0, 0);
    const cloudsShown = e.clouds && e.clouds.mesh.visible;
    if (e.clouds) e.clouds.mesh.visible = false;
    renderer.render(scene, camera);
    if (e.clouds) e.clouds.mesh.visible = cloudsShown;
    if (saved) refl.copy(saved);
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const ht = gl.drawingBufferHeight;
    const px = new Uint8Array(w * ht * 4);
    gl.readPixels(0, 0, w, ht, gl.RGBA, gl.UNSIGNED_BYTE, px);
    m.sunLight.visible = true;
    m.ambientLight.visible = true;

    const toCam = camera.position.clone().sub(c).normalize();
    const samples = [];
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const z = 1 - (2 * (i + 0.5)) / N;
      const rho = Math.sqrt(1 - z * z);
      const phi = i * Math.PI * (3 - Math.sqrt(5));
      const n = new THREE.Vector3(rho * Math.cos(phi), rho * Math.sin(phi), z);
      if (n.dot(toCam) < 0.4) continue; // back side or too near the limb
      const s = c.clone().addScaledVector(n, r).project(camera);
      const x = Math.floor(((s.x + 1) / 2) * w);
      const y = Math.floor(((s.y + 1) / 2) * ht);
      if (x < 0 || y < 0 || x >= w || y >= ht) continue;
      const k = (y * w + x) * 4;
      samples.push({ n, sunDot: n.dot(sun), v: px[k] + px[k + 1] + px[k + 2] });
    }
    return samples;
  };

  window.probe = {
    frames,
    nowUtc,
    separation,

    lodSettle,
    settle,

    // Level of detail of `body` (system view; omit it in the body view): the
    // tier shown, the tier wanted, on-screen radius (px), sphere segments, and
    // the path of the colour map in use.
    lod: (body) => {
      const m = h().model;
      const lod = body ? entry(body).lod : m.lod;
      const map = lod.mesh.material.map;
      const src = map && map.image ? new URL(map.image.currentSrc || map.image.src).pathname : null;
      const night = lod.mesh.material.emissiveMap;
      return {
        tier: lod.tier,
        want: lod.want,
        px: lod.px,
        segments: lod.segments,
        map: src,
        nightLights: !!(night && night.image && night.image.src),
        normalMap: !!lod.mesh.material.normalMap,
        oceanMask: !!(lod.mesh.material.roughnessMap && lod.mesh.material.roughnessMap.image && lod.mesh.material.roughnessMap.image.src),
      };
    },

    // Cloud layer of `body` (system view; omit it in the body view): tier,
    // the cloud map in use, whether it's drawn, and its drift against the
    // body's surface (deg, about the pole; 0..360).
    clouds: (body) => {
      const { model: m, THREE } = h();
      const owner = body ? entry(body) : m;
      const c = owner.clouds;
      if (!c) return null;
      const a = c.mesh.material.alphaMap;
      const src = a && a.image ? new URL(a.image.currentSrc || a.image.src).pathname : null;
      const surface = body ? owner.mesh.quaternion : c.under.quaternion;
      const rel = surface.clone().invert().multiply(c.mesh.quaternion);
      const x = new THREE.Vector3(1, 0, 0).applyQuaternion(rel);
      const drift = ((Math.atan2(-x.z, x.x) * DEG) % 360 + 360) % 360;
      return { tier: c.lod.tier, map: src, visible: c.mesh.visible, segments: c.lod.segments, drift };
    },

    // Bodies (and cloud layers) whose shown tier doesn't fit their on-screen
    // size, given the thresholds, the 0.8 hysteresis band and the tier cap.
    // [] when all fit. Hidden layers are left out.
    lodMismatches: () => {
      const p = window.__astroPrefs;
      const mid = p.get('lod_mid_px');
      const near = p.get('lod_near_px');
      const cap = ['far', 'mid', 'near'].indexOf(p.get('lod_max_tier'));
      const fits = (tier, px) => {
        const lo = [0, 0.8 * mid, 0.8 * near][tier];
        const hi = [mid, near, Infinity][tier];
        return px >= lo && (px < hi || tier === cap);
      };
      // A hidden layer (clouds switched off) isn't driven, so it's skipped.
      return h().lod.bodies()
        .filter((l) => l.mesh.visible)
        .filter((l) => !fits(['far', 'mid', 'near'].indexOf(l.tier), l.px))
        .map((l) => `${l.name}: ${l.tier} at ${l.px.toFixed(1)} px`);
    },

    // True once the given view ('system' | 'body') is on the page.
    ready: (view) => !!window.__astro && (!view || window.__astro.view === view),

    // Ephemeris time of a UTC string, from the API (SPICE str2et).
    etOf: async (utc) => (await post('/api/get_state', { date: utc })).et,

    // Pause the system view's clock at a UTC instant. Outside the loaded
    // ephemeris window (40 days from the view's start), the view first jumps
    // its window there, as Now does. Then every buffer (each body's and the
    // Sun's) must cover the instant and the clock must hold; otherwise throw,
    // because a silently clamped pin measures the wrong moment.
    pin: async (utc) => {
      const m = h().model;
      m.guiSettings.animate = false;
      const et = await window.probe.etOf(utc);
      const buffers = () => [...(m.orbits || []).map((e) => e.orbit), m.sunOrbit].filter(Boolean);
      const covers = (o) => {
        const b = o.bounds();
        return b && et >= b.startEt && et <= b.endEt;
      };
      if (!buffers().every(covers)) await m.jumpTo(utc);
      m.et = et;
      syncGui();
      await frames(3);
      const short = buffers().filter((o) => !covers(o)).length;
      if (Math.abs(m.et - et) > 1 || short) {
        throw new Error(
          `pin(${utc}): clock at et ${m.et.toFixed(0)}, ${short} buffer(s) don't cover it; no ephemeris loaded for that time`
        );
      }
      return m.et;
    },

    // Body view: stop the showcase spin at a fixed angle (rad), so shots are
    // repeatable.
    pinSpin: async (rad = 0) => {
      const m = h().model;
      m.guiSettings.animate = false;
      m.spinRad = rad;
      syncGui();
      await frames(3);
      return rad;
    },

    // Body view: pin the spin so longitude `lon` (deg, east positive) faces
    // the camera. Texture lon 0 is the mesh's local +X and 90E its -Z, and a
    // spin of s carries lon L to L + s. Returns the spin (rad).
    faceLon: async (lon) => {
      const { model: m, camera } = h();
      await window.probe.pinSpin(0);
      const mesh = m.lod.mesh;
      mesh.updateMatrixWorld(true);
      const v = mesh.worldToLocal(camera.position.clone());
      const camLon = Math.atan2(-v.z, v.x);
      return window.probe.pinSpin(camLon - (lon * Math.PI) / 180);
    },

    // Seconds between the system view's clock and the real current time.
    etOffsetFromNow: async () => Math.abs(h().model.et - (await window.probe.etOf(nowUtc()))),

    // Count of canvas pixels that aren't black. Renders a frame and reads it
    // back in the same task, while the drawing buffer is still valid.
    litPixels: (threshold = 24) => {
      const { renderer, scene, camera } = h();
      renderer.render(scene, camera);
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const ht = gl.drawingBufferHeight;
      const px = new Uint8Array(w * ht * 4);
      gl.readPixels(0, 0, w, ht, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let lit = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > threshold) lit++;
      return lit;
    },
    // Something was drawn. A system overview at true scale can legitimately be
    // just the axes and a few trail fragments, so this is a low bar; pair it
    // with bodiesOk().
    nonEmpty: () => window.probe.litPixels() >= 50,

    // Every body in a system view got a finite, positive size and a finite
    // position (a degenerate scale once made bodies NaN-sized and invisible).
    // The body view has one mesh; it just needs to exist.
    bodiesOk: () => {
      const { view, model: m } = h();
      if (view === 'body') return !!h().scene.children.find((o) => o.isMesh || o.isGroup);
      const finite = (v) => [v.x, v.y, v.z].every(Number.isFinite);
      return m.orbits.length > 0 && m.orbits.every((o) => o.worldRadius > 0 && finite(o.mesh.position));
    },

    // Degrees between the rendered subsolar point on `body` and SPICE's, at a
    // pinned instant. `frame` is the body's IAU frame.
    subsolarError: async (utc, body = 'Earth', naifId = '399', frame = 'IAU_EARTH') => {
      await window.probe.pin(utc);
      const rendered = renderedLonLat(body, h().model.sunDirWorld);
      const truth = await spiceLonLat(utc, '10', naifId, frame);
      return separation(rendered, truth);
    },

    // Degrees between the rendered point on `body` facing `other` (e.g. the
    // Moon's sub-Earth point: its near side, libration included) and SPICE's.
    subPointError: async (utc, body, bodyId, frame, other, otherId) => {
      await window.probe.pin(utc);
      const et = h().model.et;
      const dir = entry(other).orbit.positionAtEt(et).sub(entry(body).orbit.positionAtEt(et));
      const rendered = renderedLonLat(body, dir);
      const truth = await spiceLonLat(utc, otherId, bodyId, frame);
      return separation(rendered, truth);
    },

    // Sun and ambient intensities, plus the system's distance from the Sun.
    light: () => {
      const m = h().model;
      if (m.sunOrbit) {
        const au = m.sunOrbit.positionAtEt(m.et).length() / m.scale / AU_KM;
        return { au, sun: m.sunLight.intensity, ambient: m.ambientLight.intensity, mode: m.sunlight.mode };
      }
      return { au: m.sunAu, sun: m.keyLight.intensity, mode: m.sunlight.mode };
    },

    // Trail of `name`: the largest step between consecutive points, as a fraction
    // of its distance from the barycenter (about the angle stepped, in
    // radians). A clock jump drawn as a straight chord shows up as ~1 or more.
    // Also returns the point count, so a near-empty trail can't pass vacuously.
    trail: (name) => {
      const t = entry(name).orbit._trail;
      let max = 0;
      let dist = 0;
      for (let i = 1; i < t.length; i++) {
        max = Math.max(max, t[i].v.distanceTo(t[i - 1].v));
        dist += t[i].v.length();
      }
      return { points: t.length, maxStep: t.length > 1 ? max / (dist / (t.length - 1)) : 0 };
    },

    // UTC string `days` from now (API format), e.g. to pin inside the "Now" window.
    utcIn: (days) => new Date(Date.now() + days * 86400e3).toISOString().replace(/\.\d+Z$/, ''),

    // Camera framing relative to the followed body, in body radii.
    framing: () => {
      const { model: m, camera, controls } = h();
      const e = entry(m.guiSettings.follow);
      const r = e.worldRadius;
      return {
        distance: camera.position.distanceTo(controls.target) / r,
        offTarget: controls.target.distanceTo(e.orbit.positionAtEt(m.et)) / r,
        minDistance: controls.minDistance / r,
      };
    },

    // Follow `body` and put the camera `radii` body radii from its centre,
    // looking back at it from `from`: 'sun' (its day side), 'antisun' (its
    // night side), or another body's name (as seen from that body).
    look: async (body, from, radii = 4.5) => {
      const { model: m, camera, controls } = h();
      m.guiSettings.follow = body;
      syncGui();
      await frames(3);
      const e = entry(body);
      const c = e.orbit.positionAtEt(m.et);
      const dir =
        from === 'sun' ? m.sunDirWorld.clone()
        : from === 'antisun' ? m.sunDirWorld.clone().negate()
        : entry(from).orbit.positionAtEt(m.et).sub(c);
      controls.target.copy(c);
      camera.position.copy(c).addScaledVector(dir.normalize(), radii * e.worldRadius);
      controls.update();
      await settle();
      return camera.position.distanceTo(c) / e.worldRadius;
    },

    // Follow `body` and put the camera `radii` body radii out over the surface
    // point at lat/lon (deg, east positive), so that point is at the centre of
    // the view. Texture lon 0 is local +X, north +Y, 90°E −Z (see renderedLonLat).
    lookAtPoint: async (body, lat, lon, radii = 3) => {
      const { model: m, camera, controls, THREE } = h();
      m.guiSettings.follow = body;
      syncGui();
      await frames(3);
      const e = entry(body);
      const r = Math.PI / 180;
      const dir = new THREE.Vector3(
        Math.cos(lat * r) * Math.cos(lon * r),
        Math.sin(lat * r),
        -Math.cos(lat * r) * Math.sin(lon * r)
      ).applyQuaternion(e.mesh.quaternion);
      const c = e.orbit.positionAtEt(m.et);
      controls.target.copy(c);
      camera.position.copy(c).addScaledVector(dir, radii * e.worldRadius);
      controls.update();
      await settle();
      return camera.position.distanceTo(c) / e.worldRadius;
    },

    // Mean brightness (r+g+b) of a snapshot over the square of half-width
    // `half` px around where the surface point lat/lon (deg, east positive)
    // of `body` lands on screen, or null if it's off screen or on the far side.
    surfaceBrightness: (px, body, lat, lon, half = 4) => {
      const { model: m, camera, renderer, THREE } = h();
      const e = entry(body);
      const r = Math.PI / 180;
      const dir = new THREE.Vector3(
        Math.cos(lat * r) * Math.cos(lon * r),
        Math.sin(lat * r),
        -Math.cos(lat * r) * Math.sin(lon * r)
      ).applyQuaternion(e.mesh.quaternion);
      const c = e.orbit.positionAtEt(m.et);
      if (dir.dot(camera.position.clone().sub(c)) <= 0) return null;
      const s = c.clone().addScaledVector(dir, e.worldRadius).project(camera);
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const ht = gl.drawingBufferHeight;
      const cx = Math.round(((s.x + 1) / 2) * w);
      const cy = Math.round(((s.y + 1) / 2) * ht);
      if (cx - half < 0 || cy - half < 0 || cx + half >= w || cy + half >= ht) return null;
      let sum = 0;
      for (let y = cy - half; y <= cy + half; y++) {
        for (let x = cx - half; x <= cx + half; x++) {
          const k = (y * w + x) * 4;
          sum += px[k] + px[k + 1] + px[k + 2];
        }
      }
      return sum / (2 * half + 1) ** 2;
    },

    // Mean brightness (r+g+b) of a snapshot around a point on `body`'s rings
    // (system view): `radiusKm` from the centre, `azDeg` round the ring plane
    // from the anti-Sun direction (0 = in the planet's shadow; positive
    // counter-clockwise seen from the north). null if the planet is in line
    // with the point (in front, or behind it showing through the translucent
    // ring) or it's off screen. half: half-width of the square, px.
    ringBrightness: (px, body, radiusKm, azDeg, half = 3) => {
      const { model: m, camera, renderer, THREE } = h();
      const e = entry(body);
      if (!e.rings) throw new Error(`${body} has no rings`);
      const c = e.orbit.positionAtEt(m.et);
      const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(e.rings.mesh.quaternion);
      const dir = m.sunDirWorld.clone().negate();
      dir.addScaledVector(pole, -dir.dot(pole)).normalize().applyAxisAngle(pole, (azDeg * Math.PI) / 180);
      const p = c.clone().addScaledVector(dir, radiusKm * m.scale);
      const ray = new THREE.Ray(camera.position.clone(), p.clone().sub(camera.position).normalize());
      if (ray.intersectsSphere(new THREE.Sphere(c, e.worldRadius * 1.05))) return null;
      const s = p.project(camera);
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const ht = gl.drawingBufferHeight;
      const cx = Math.round(((s.x + 1) / 2) * w);
      const cy = Math.round(((s.y + 1) / 2) * ht);
      if (cx - half < 0 || cy - half < 0 || cx + half >= w || cy + half >= ht) return null;
      let sum = 0;
      for (let y = cy - half; y <= cy + half; y++) {
        for (let x = cx - half; x <= cx + half; x++) {
          const k = (y * w + x) * 4;
          sum += px[k] + px[k + 1] + px[k + 2];
        }
      }
      return sum / (2 * half + 1) ** 2;
    },

    // Render the view now and return its pixels (RGBA, bottom row first).
    // Keep it in a window variable; don't return it from an eval step.
    snapshot: () => {
      const { renderer, scene, camera } = h();
      renderer.render(scene, camera);
      const gl = renderer.getContext();
      const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    },

    // Mean brightness (r+g+b, 0–765) of a snapshot: over the whole frame, or
    // over the square of half-width `half` px at the centre of the view.
    brightness: (px, half = null) => {
      const gl = h().renderer.getContext();
      const w = gl.drawingBufferWidth;
      const ht = gl.drawingBufferHeight;
      const [x0, x1, y0, y1] = half == null
        ? [0, w, 0, ht]
        : [w / 2 - half, w / 2 + half, ht / 2 - half, ht / 2 + half].map(Math.round);
      let sum = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const k = (y * w + x) * 4;
          sum += px[k] + px[k + 1] + px[k + 2];
        }
      }
      return sum / ((x1 - x0) * (y1 - y0));
    },

    // Mean of each channel [r, g, b] (0–255) of a snapshot: over the whole
    // frame, or over the centre square of half-width `half` px.
    channels: (px, half = null) => {
      const gl = h().renderer.getContext();
      const w = gl.drawingBufferWidth;
      const ht = gl.drawingBufferHeight;
      const [x0, x1, y0, y1] = half == null
        ? [0, w, 0, ht]
        : [w / 2 - half, w / 2 + half, ht / 2 - half, ht / 2 + half].map(Math.round);
      const sum = [0, 0, 0];
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const k = (y * w + x) * 4;
          sum[0] += px[k]; sum[1] += px[k + 1]; sum[2] += px[k + 2];
        }
      }
      const n = (x1 - x0) * (y1 - y0);
      return sum.map((s) => s / n);
    },

    // Names of the bodies shadowing `body` this frame (eclipses, #28 item 3).
    occluders: (body) => entry(body).occluders.map((o) => o.entry.body.name),

    // Where SPICE puts the axis of `occluderId`'s shadow on `targetId` (the
    // line from the Sun's centre through the occluder's), as lat/lon in the
    // target's body-fixed `frame`; null if the axis misses. `radiusKm` is the
    // target's radius.
    shadowAxis: async (utc, targetId = '399', occluderId = '301', frame = 'IAU_EARTH', radiusKm = 6371) => {
      const sun = await post('/api/get_state', { date: utc, target: '10', observer: targetId, frame });
      const occ = await post('/api/get_state', { date: utc, target: occluderId, observer: targetId, frame });
      const { THREE } = h();
      const s = new THREE.Vector3(sun.x, sun.y, sun.z);
      const o = new THREE.Vector3(occ.x, occ.y, occ.z);
      const d = o.clone().sub(s).normalize();
      const b = o.dot(d);
      const disc = b * b - (o.lengthSq() - radiusKm * radiusKm);
      if (disc < 0) return null;
      const p = o.clone().addScaledVector(d, -b - Math.sqrt(disc));
      return lonLat(p.x, p.y, p.z);
    },

    // Fraction of the Sun visible from the surface of `body` at lat/lon, from
    // the scene's geometry (the CPU mirror of the eclipse shader).
    sunVisibilityAt: (body, lat, lon) => {
      const { model: m, THREE } = h();
      const e = entry(body);
      const r = Math.PI / 180;
      const p = new THREE.Vector3(
        Math.cos(lat * r) * Math.cos(lon * r),
        Math.sin(lat * r),
        -Math.cos(lat * r) * Math.sin(lon * r)
      ).applyQuaternion(e.mesh.quaternion).multiplyScalar(e.worldRadius).add(e.mesh.position);
      return m.sunVisibilityAt(e, p);
    },

    // Follow `body` and view it from the Sun's direction turned `deg` about
    // the ecliptic normal, `radii` radii out (to see a shadow beside the moon
    // casting it).
    lookOffSun: async (body, deg, radii = 4.5) => {
      const { model: m, camera, controls, THREE } = h();
      m.guiSettings.follow = body;
      syncGui();
      await frames(3);
      const e = entry(body);
      const c = e.orbit.positionAtEt(m.et);
      const dir = m.sunDirWorld.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), (deg * Math.PI) / 180);
      controls.target.copy(c);
      camera.position.copy(c).addScaledVector(dir, radii * e.worldRadius);
      controls.update();
      await settle();
      return camera.position.distanceTo(c) / e.worldRadius;
    },

    // Mean absolute difference per channel between two snapshots (0–255).
    meanDiff: (a, b) => {
      let sum = 0;
      for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
      return sum / a.length;
    },

    // Reflected light (moonlight / earthshine) on `body` at a pinned instant,
    // against SPICE. phase: what the scene used; expectedPhase: the Lambert
    // phase of SPICE's angle at the source between the Sun and `body`;
    // dirErrorDeg: the scene's direction to the source vs SPICE's (ECLIPJ2000,
    // the scene frame).
    reflectedVsSpice: async (utc, body, bodyId, sourceId) => {
      await window.probe.pin(utc);
      const e = entry(body);
      if (!e.reflected) throw new Error(`${body} has no reflected light`);
      const toSun = await post('/api/get_state', { date: utc, target: '10', observer: sourceId });
      const toBody = await post('/api/get_state', { date: utc, target: bodyId, observer: sourceId });
      const { THREE } = h();
      const a = new THREE.Vector3(toSun.x, toSun.y, toSun.z);
      const b = new THREE.Vector3(toBody.x, toBody.y, toBody.z);
      const alpha = a.angleTo(b);
      const expectedPhase = (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI;
      const sceneDir = e.reflectedFrom.mesh.position.clone().sub(e.mesh.position);
      return {
        phase: e.reflectedPhase,
        expectedPhase,
        phaseAngleDeg: alpha * DEG,
        dirErrorDeg: sceneDir.angleTo(b.clone().negate()) * DEG,
        strength: e.reflectedGain * e.reflectedPhase * h().model.sunFactor,
      };
    },

    // Reflected light from pixels: view `body`'s night side from the anti-Sun
    // direction with the Sun light and any city lights off, then compare the
    // mean brightness of night points facing the source with those facing away.
    // Only the hemisphere facing the source should be lit.
    reflectedSplit: async (body) => {
      const e = entry(body);
      const mat = e.mesh.material;
      const emissive = mat.emissiveIntensity;
      mat.emissiveIntensity = 0;
      const samples = await sampleSurface(body, (c, sun, r) => c.clone().addScaledVector(sun, -4.5 * r), { hideAmbient: false });
      mat.emissiveIntensity = emissive;
      const src = e.reflectedFrom.mesh.position.clone().sub(e.mesh.position).normalize();
      const out = { facingN: 0, facingMean: 0, awayN: 0, awayMean: 0 };
      samples.forEach(({ n, sunDot, v }) => {
        if (sunDot > -0.25) return; // night side only
        const d = n.dot(src);
        if (d > 0.3) { out.facingN++; out.facingMean += v; }
        else if (d < -0.3) { out.awayN++; out.awayMean += v; }
      });
      if (out.facingN) out.facingMean /= out.facingN;
      if (out.awayN) out.awayMean /= out.awayN;
      return out;
    },

    // Night-lights gate on `body`, measured from pixels. Hides the Sun and
    // ambient lights so only the emissive (city lights) term is drawn, views
    // the body side-on to the Sun line, then samples surface points by solar
    // elevation. Day points (Sun > ~6° up) must be black, so the lights factor
    // is 0. Some night points (Sun > ~15° down) must be lit, so it's 1 there.
    nightLights: async (body = 'Earth') => {
      const { THREE } = h();
      const samples = await sampleSurface(body, (c, sun, r) => {
        const side = new THREE.Vector3().crossVectors(sun, new THREE.Vector3(0, 0, 1)).normalize();
        return c.clone().addScaledVector(side, 4.5 * r);
      }, { hideAmbient: true, noReflected: true });
      const out = { dayN: 0, dayMax: 0, nightN: 0, nightLit: 0 };
      samples.forEach(({ sunDot, v }) => {
        if (sunDot > 0.1) {
          out.dayN++;
          out.dayMax = Math.max(out.dayMax, v);
        } else if (sunDot < -0.25) {
          out.nightN++;
          if (v > 30) out.nightLit++;
        }
      });
      out.nightLitFraction = out.nightN ? out.nightLit / out.nightN : 0;
      return out;
    },
  };
})();
