// One look for every window: each has the same close button, text boxes are styled, buttons don't
// touch what's above or below them, their text sits in the middle, and nothing runs off the side.
//   node tests/ui-polish.mjs [theme]
import assert from 'node:assert/strict';
import { openPage } from './page.mjs';
import { open, allViews } from './views.mjs';

const theme = process.argv[2] || 'graphite', p = await openPage('ui-polish', 9378, { settings: { theme } });
const look = (sel) => {
  const root = document.querySelector(sel), out = [], seen = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().height > 1;
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].slice(0, 2).map((c) => '.' + c).join('') + ` "${(e.innerText || '').trim().slice(0, 24)}"`;
  if (root.matches('dialog') && root.querySelector('.dlg-head') && !root.querySelector('.dlg-head .btn.icon[aria-label="Close"]')) out.push('no ✕ to close it');
  for (const i of root.querySelectorAll('input:not([type]), input[type="text"], input[type="number"], input[type="password"], input[type="search"], textarea')) if (seen(i) && /inset/.test(getComputedStyle(i).borderStyle)) out.push('plain text box ' + name(i));
  for (const b of root.querySelectorAll('.btn')) {
    if (!seen(b)) continue;
    const r = document.createRange(); r.selectNodeContents(b);
    const t = r.getBoundingClientRect(), q = b.getBoundingClientRect();
    if (t.height && Math.abs((t.top + t.bottom) / 2 - (q.top + q.bottom) / 2) > 3) out.push('text not in the middle of ' + name(b));
    if (t.width > q.width + 2 && !/hidden|clip/.test(getComputedStyle(b).overflowX)) out.push('text wider than ' + name(b));
  }
  const press = '.btn-row, .btn, .check';
  for (const a of root.querySelectorAll(press + ', .hint, .field, h3, select, input')) {
    if (!seen(a)) continue;
    let b = a.nextElementSibling; while (b && !seen(b)) b = b.nextElementSibling;
    if (!b || !(a.matches('.btn-row, .btn') || b.matches('.btn-row, .btn') || (a.matches('.field') && a.parentElement === root && b.matches('.hint, .check'))) || getComputedStyle(b).position === 'absolute') continue;
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(), gap = y.top - x.bottom;
    if (gap > -4 && gap < 5) out.push(`${gap.toFixed(0)}px between ${name(a)} and ${name(b)}`);
  }
  if (root.matches('dialog') && root.scrollWidth > root.clientWidth + 1) out.push('runs off the side');
  return [...new Set(out)];
};
try {
  const { views } = await allViews(p.run), bad = [];
  for (const v of views.filter((x) => /^(dialog|menu|settings):/.test(x))) {
    const sel = await p.run(`(${open})(${JSON.stringify(v)})`);
    if (sel) for (const x of await p.run(`(${look})(${JSON.stringify(sel)})`)) bad.push(`${v}: ${x}`);
  }
  assert.deepEqual(p.errors, []);
  assert.equal(bad.length, 0, `\n${bad.join('\n')}`);
  console.log(`PASS: ${views.length} views share one look`);
} finally { await p.close(); }
