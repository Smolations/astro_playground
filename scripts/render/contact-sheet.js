// Builds the Tier 2 review artifacts for a set of shots (see review/README.md):
//   index.html  contact sheet: every shot beside its checklist
//   report.md   the checklist to fill in: pass/fail per item, with notes
const fs = require('fs');
const path = require('path');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

module.exports = function contactSheet(shots, outDir) {
  const reviewed = shots.filter((s) => s.check.length);
  const stamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const bySpec = {};
  reviewed.forEach((s) => (bySpec[s.spec] = bySpec[s.spec] || []).push(s));

  const sections = Object.entries(bySpec)
    .map(
      ([spec, list]) => `
<h2>${esc(spec)}</h2>
${list
  .map(
    (s) => `<figure id="${esc(s.name)}">
  <a href="${esc(s.file)}"><img src="${esc(s.file)}" alt="${esc(s.name)}" loading="lazy"></a>
  <figcaption><h3>${esc(s.name)}</h3><ul>${s.check.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></figcaption>
</figure>`
  )
  .join('\n')}`
    )
    .join('\n');

  fs.writeFileSync(
    path.join(outDir, 'index.html'),
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Render review ${esc(stamp)}</title>
<style>
  body { font: 14px/1.45 system-ui, sans-serif; margin: 24px; background: #111; color: #ddd; }
  h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 32px; border-bottom: 1px solid #333; }
  figure { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 1fr); gap: 20px; margin: 16px 0; }
  img { width: 100%; border: 1px solid #333; }
  h3 { margin: 0 0 6px; font-size: 14px; } ul { margin: 0; padding-left: 18px; }
  @media (max-width: 800px) { figure { grid-template-columns: 1fr; } }
</style></head><body>
<h1>Render review · ${esc(stamp)} · ${reviewed.length} shots</h1>
<p>Walk each checklist and record the result in <code>report.md</code> next to this page.</p>
${sections}
</body></html>
`
  );

  const report = [
    `# Render review ${stamp}`,
    '',
    'Mark each item `[x]` for pass. On a fail, leave it unchecked and add a note',
    'under the shot saying what is wrong.',
    '',
    ...Object.entries(bySpec).flatMap(([spec, list]) => [
      `## ${spec}`,
      '',
      ...list.flatMap((s) => [`### ${s.name} (${s.file})`, '', ...s.check.map((c) => `- [ ] ${c}`), '', 'Notes:', '']),
    ]),
    '## Verdict',
    '',
    'PASS / FAIL:',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'report.md'), report);
};
