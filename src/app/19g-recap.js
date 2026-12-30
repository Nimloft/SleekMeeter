/* Sleekmeeter mixer UI, part 19g: Your year in sound (recap.rs), a few cards to click through and
   one picture to share.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

const recapDlg = $("#recapDlg"), recapStage = $("#recapStage");
const RECAP_ENOUGH = 1800; // half an hour of sound says something
let recap = null, recapYear = "", recapAt = 0, recapCards = [];

const rcEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const rcOwn = (tag, cls, text) => { const e = rcEl(tag, cls, text); e.dataset.noI18n = ""; return e; };
const rcNumber = (n) => n.toLocaleString(SleekI18n.current() || "en");
const recapTime = (secs) => (secs >= 5400 ? `${rcNumber(Math.round(secs / 3600))} hours` : `${Math.max(1, Math.round(secs / 60))} minutes`);
const recapDay = (day) => new Date(day + "T12:00:00").toLocaleDateString(SleekI18n.current() || "en", { day: "numeric", month: "long" });
// When most of the sound was: a name for it, from the hour in the middle of the loudest six.
function recapKind(hours) {
  let best = 0, most = -1;
  for (let h = 0; h < 24; h++) { const sum = [0, 1, 2, 3, 4, 5].reduce((a, i) => a + hours[(h + i) % 24], 0); if (sum > most) { most = sum; best = h; } }
  const mid = (best + 3) % 24;
  return mid >= 22 || mid < 5 ? ["Night owl", "Your best hours are after dark."] : mid < 11 ? ["Early bird", "You start the day with the sound on."]
    : mid < 17 ? ["Daylight listener", "Your sound peaks in the middle of the day."] : ["Evening regular", "The evening is when it all happens."];
}
// Names with a bar each, the longest first.
function recapBars(list, of, say) {
  const ol = rcEl("ol", "recap-bars"), most = Math.max(...list.map(of), 1);
  for (const x of list) {
    const li = rcEl("li"), bar = rcEl("i");
    bar.style.transform = `scaleX(${Math.max(0.02, of(x) / most).toFixed(3)})`;
    li.append(rcOwn("b", "", x.name || exeName(x.exe)), rcEl("span", "", say(x)), bar);
    ol.append(li);
  }
  return ol;
}
function recapColumns(values, labels, cls) {
  const box = rcEl("div", `recap-cols ${cls}`), most = Math.max(...values, 1);
  values.forEach((v, i) => { const c = rcEl("div", v === most ? "col top" : "col"), bar = rcEl("i"); bar.style.transform = `scaleY(${Math.max(0.015, v / most).toFixed(3)})`; c.append(bar, rcOwn("small", "", labels(i))); box.append(c); });
  return box;
}
const recapHead = (small, big, below) => { const h = rcEl("header"); h.append(rcEl("small", "", small), big instanceof Node ? big : rcEl("strong", "", big)); if (below) h.append(rcEl("p", "", below)); return h; };

function buildRecap(y) {
  const times = (x) => (x.count === 1 ? "once" : `${rcNumber(x.count)} times`), cards = [];
  cards.push(() => {
    const facts = rcEl("div", "recap-facts");
    const fact = (n, text) => { const d = rcEl("div"); d.append(rcOwn("b", "", rcNumber(n)), rcEl("span", "", text)); facts.append(d); };
    fact(y.days, "days with sound"); fact(y.streak, "days in a row"); fact(y.appCount, "different apps");
    if (y.live >= 3600) fact(Math.round(y.live / 3600), "hours live");
    return [recapHead(`In ${recapYear} you listened for`, recapTime(y.secs), y.busiest ? `Your biggest day was ${recapDay(y.busiest.day)}, with ${recapTime(y.busiest.secs)}.` : ""), facts];
  });
  if (y.apps.length) cards.push(() => {
    const top = y.apps[0], pic = rcEl("span", "recap-app"), name = rcOwn("strong", "", top.name || exeName(top.exe)), row = rcEl("div", "recap-hero");
    fillAvatar(pic, top.exe, top.name || exeName(top.exe));
    row.append(pic, name);
    return [recapHead("Your app of the year", row, `You spent ${recapTime(top.secs)} together.`), recapBars(y.apps, (a) => a.secs, (a) => recapTime(a.secs))];
  });
  cards.push(() => {
    const [kind, why] = recapKind(y.hours), month = y.months.indexOf(Math.max(...y.months));
    const mName = (i, how) => new Date(2026, i, 15).toLocaleDateString(SleekI18n.current() || "en", { month: how });
    const cols = [recapHead("Your kind of listener", kind, why), recapColumns(y.hours, (h) => (h % 6 ? "" : `${String(h).padStart(2, "0")}:00`), "hours")];
    if (y.months.filter(Boolean).length > 1) cols.push(rcEl("p", "recap-line", `Your loudest month was ${mName(month, "long")}.`), recapColumns(y.months, (i) => mName(i, "narrow"), "months"));
    return cols;
  });
  if (y.scenes.length || y.sounds.length) cards.push(() => {
    const both = rcEl("div", "recap-two");
    const part = (title, list) => { if (!list.length) return; const d = rcEl("div"); d.append(rcEl("h3", "", title), recapBars(list, (x) => x.count, times)); both.append(d); };
    part("Scenes", y.scenes); part("Sounds", y.sounds);
    const star = y.sounds[0] || y.scenes[0];
    return [recapHead(y.sounds[0] ? "Your signature sound" : "Your favourite scene", rcOwn("strong", "", star.name), y.sounds[0] ? `Played ${times(star)}. Your friends know.` : `Loaded ${times(star)}.`), both];
  });
  if (y.artists.length) cards.push(() => [recapHead("On repeat", rcOwn("strong", "", y.artists[0].name), `${rcNumber(y.songs)} songs went by.`), recapBars(y.artists, (a) => a.count, (a) => (a.count === 1 ? "1 song" : `${rcNumber(a.count)} songs`))]);
  cards.push(() => {
    const box = rcEl("div", "recap-share"), side = rcEl("div"), copy = rcEl("button", "btn primary", "Copy the picture"), pic = recapPicture(y);
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try { const blob = await new Promise((ok) => pic.toBlob(ok, "image/png")); await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); toast("Picture copied. Paste it anywhere."); }
      catch (_) { toast("Windows wouldn't take the picture. Try again with this window in front."); }
    });
    side.append(rcEl("strong", "", "That was your year"), rcEl("p", "", "Paste the picture in Discord or anywhere else. It only shows what you see here."), copy);
    box.append(pic, side);
    return [box];
  });
  return cards;
}
// The year on one picture, in the theme's colours.
function recapPicture(y) {
  const c = Object.assign(document.createElement("canvas"), { width: 1080, height: 1350, className: "recap-pic" }), g = c.getContext("2d");
  const css = getComputedStyle(document.body), v = (name, or) => { const p = Object.assign(document.createElement("i"), { hidden: true }); p.style.color = `var(${name}, ${or})`; document.body.append(p); const got = getComputedStyle(p).color; p.remove(); return got; };
  const ink = v("--ink", "#fff"), soft = v("--ink-2", "#aaa"), accent = v("--amber", "#7b93ff"), font = css.fontFamily, T = (s) => SleekI18n.t(s);
  const fit = (text, wide) => { let t = text; while (t.length > 1 && g.measureText(t).width > wide) t = t.slice(0, -2) + "…"; return t; };
  const write = (text, x, y2, size, color = ink, weight = 700, wide = 940, align = "left") => { g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = align; g.fillText(fit(text, wide), x, y2); };
  g.fillStyle = v("--flyout", "#15161a"); g.fillRect(0, 0, 1080, 1350);
  // The hours of the day as a row of bars across the whole width, behind the first number.
  const most = Math.max(...y.hours, 1);
  g.fillStyle = accent;
  y.hours.forEach((n, h) => { const tall = 16 + (n / most) * 250; g.globalAlpha = 0.25 + 0.75 * (n / most); g.beginPath(); g.roundRect(70 + h * 39.4, 600 - tall, 27, tall, 8); g.fill(); });
  g.globalAlpha = 1;
  write(T("My year in sound") + " " + recapYear, 70, 130, 44, soft, 600);
  write(T(recapTime(y.secs)), 70, 245, 112);
  const columns = [["Apps", y.apps.map((a) => a.name || exeName(a.exe))], y.artists.length ? ["Artists", y.artists.map((a) => a.name)] : ["Scenes", y.scenes.map((s) => s.name)]].filter(([, l]) => l.length);
  columns.forEach(([title, list], i) => {
    const x = 70 + i * 490, wide = columns.length > 1 ? 440 : 940;
    write(T(title), x, 710, 32, accent, 700, wide);
    list.slice(0, 4).forEach((n, k) => write(`${k + 1}  ${n}`, x, 775 + k * 62, 42, ink, 600, wide));
  });
  const facts = [[rcNumber(y.days), T("days with sound")], [rcNumber(y.streak), T("days in a row")], y.soundCount ? [rcNumber(y.soundCount), T("sounds played")] : [rcNumber(y.appCount), T("different apps")]];
  facts.forEach(([n, text], i) => { write(n, 70 + i * 325, 1145, 74, ink, 700, 300); write(text, 70 + i * 325, 1190, 28, soft, 600, 300); });
  write(T(recapKind(y.hours)[0]), 70, 1290, 40, accent, 700, 600);
  write("Sleekmeeter", 1010, 1290, 32, soft, 600, 400, "right");
  c.setAttribute("role", "img"); c.setAttribute("aria-label", "Your year on one picture");
  return c;
}
function recapGo(at) {
  recapAt = Math.max(0, Math.min(recapCards.length - 1, at));
  const card = rcEl("section", "recap-card");
  if (recapCards.length) card.append(...recapCards[recapAt]());
  else card.append(recapHead("Your year in sound", "It's still early", "Carry on listening, playing and streaming with Sleekmeeter open. After half an hour of sound there's something to see here."));
  recapStage.replaceChildren(card);
  $("#recapNav").hidden = recapCards.length < 2;
  $("#recapBack").disabled = recapAt === 0;
  $("#recapNext").textContent = recapAt === recapCards.length - 1 ? "Start over" : "Next";
  $("#recapDots").replaceChildren(...recapCards.map((_, i) => rcEl("i", i === recapAt ? "on" : "")));
}
function showRecapYear(year) {
  recapYear = year;
  const y = recap?.years?.[year];
  recapCards = y && y.secs >= RECAP_ENOUGH ? buildRecap(y) : [];
  recapGo(0);
}
async function openRecap() {
  try { recap = await engine.recapGet(); } catch (e) { return fail(e); }
  const years = Object.keys(recap.years).sort().reverse(), pick = $("#recapYear");
  pick.replaceChildren(...years.map((y) => new Option(y, y)));
  pick.hidden = years.length < 2;
  // In January last year is the one to look at, until this one has something to say.
  const best = years.find((y) => recap.years[y].secs >= RECAP_ENOUGH) || recap.year;
  pick.value = best;
  $("#recapOn").checked = settings.recap !== false;
  $("#recapClearRow").hidden = !years.length;
  showRecapYear(best);
  if (!recapDlg.open) recapDlg.showModal();
}
$("#recapYear").addEventListener("change", (e) => showRecapYear(e.target.value));
$("#recapBack").addEventListener("click", () => recapGo(recapAt - 1));
$("#recapNext").addEventListener("click", () => recapGo(recapAt === recapCards.length - 1 ? 0 : recapAt + 1));
$("#recapOn").addEventListener("change", (e) => { settings.recap = e.target.checked; saveSettings(); });
$("#recapClearRow").append(confirmButton("Delete what was counted", "Delete what was counted", async () => { try { await engine.recapClear(); await openRecap(); } catch (e) { fail(e); } }));
recapDlg.addEventListener("keydown", (e) => { if (/^(INPUT|SELECT)$/.test(e.target.tagName)) return; if (e.key === "ArrowRight") recapGo(recapAt + 1); if (e.key === "ArrowLeft") recapGo(recapAt - 1); });
recapDlg.addEventListener("click", (e) => { if (e.target === recapDlg) recapDlg.close(); });
