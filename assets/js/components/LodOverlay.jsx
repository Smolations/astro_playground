import React from 'react';

import { get as getPref, subscribe } from '../lib/preferences';
import { lodMonitor } from '../three/lib/lod';

// Level-of-detail overlay (#30), shown when the lod_overlay setting is on:
// frame time, estimated texture memory, and each body's tier and on-screen
// radius. A measuring aid for tuning the thresholds on a real GPU (headless
// test runs use software WebGL, so their timings mean little).

const REFRESH_MS = 250;
const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);

function Summary() {
  const r = lodMonitor.renderer;
  const mem = r && r.info.memory;
  return (
    <div className="lod_summary">
      {lodMonitor.frameMs.toFixed(1)} ms/frame · textures ≈ {mb(lodMonitor.textureBytes())} MB
      {mem && ` · GPU: ${mem.textures} textures, ${mem.geometries} geometries`}
    </div>
  );
}

function BodyRow({ lod }) {
  const loading = Object.keys(lod.loading);
  const px = lod.px === Infinity ? '∞' : lod.px.toFixed(lod.px < 10 ? 1 : 0);
  return (
    <tr className={`lod_${lod.tier}`}>
      <td>{lod.name}</td>
      <td>{lod.tier}</td>
      <td className="lod_px">{px}</td>
      <td>{lod.segments}</td>
      <td>{loading.length ? `→ ${loading.join(', ')}` : ''}</td>
    </tr>
  );
}

export default function LodOverlay() {
  const [on, setOn] = React.useState(getPref('lod_overlay'));
  const [, tick] = React.useReducer((x) => x + 1, 0);

  React.useEffect(() => subscribe(() => setOn(getPref('lod_overlay'))), []);
  React.useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(tick, REFRESH_MS);
    return () => clearInterval(id);
  }, [on]);

  if (!on) return null;
  const bodies = lodMonitor.bodies().sort((a, b) => b.px - a.px);

  return (
    <div id="lod_overlay" className="lod_overlay">
      <Summary />
      <table>
        <thead>
          <tr>
            <th>body</th>
            <th>tier</th>
            <th>px</th>
            <th>seg</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {bodies.map((lod) => (
            <BodyRow key={lod.name} lod={lod} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
