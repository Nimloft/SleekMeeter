/* Sleekmeeter mixer UI, part 19b: The OBS overlay designer.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others.
   overlay-view.js draws both this preview and the page OBS shows. */
"use strict";

const overlayDlg = $("#overlayDlg");
let overlayStage = null, overlayTimer = null, overlayPart = "badge";
const overlayDesign = () => SleekOverlay.clean(settings.obsOverlay);
function keepOverlay(change) {
  const d = overlayDesign();
  change(d);
  settings.obsOverlay = d;
  saveSettings();
  paintOverlay();
}
// Made-up things to show for every part, with your real mic and channels moving.
const ART_SAMPLE = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 76 76"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#ff7a59"/><stop offset="1" stop-color="#7a4dff"/></linearGradient></defs><rect width="76" height="76" fill="url(#a)"/><circle cx="38" cy="42" r="17" fill="#ffe9c9"/><path d="M0 56 24 36l18 16 12-9 22 16v17H0z" fill="#2a1450"/></svg>');
function overlaySample() {
  const t = performance.now(), wave = (n) => -34 + 22 * Math.abs(Math.sin(t / 310 + n * 1.7)) + 6 * Math.sin(t / 97 + n);
  const theme = document.body.dataset.theme, id = currentTheme();
  return {
    theme: theme === "custom" ? id : theme, look: customTheme(id), looks: Object.fromEntries(customThemes().map((l) => [l.id, l])),
    muted: true, brb: false, mic: [wave(0), wave(0)], song: { title: "Night Drive", artist: "The Midnight Band" }, art: ART_SAMPLE,
    sound: { name: SleekI18n.t("Air horn"), ageMs: 0 }, talk: [{ name: "Alex", on: Math.sin(t / 900) > -0.3 }, { name: "Sam", on: Math.sin(t / 700 + 2) > 0.2 }, { name: "Robin", on: false }],
    channels: chans.filter((c) => c.kind === "strip" && !look(c).hidden).map((c, i) => ({ name: displayName(c), color: ((settings.appearance || {})[c.key] || {}).color, mute: !!c.data?.mute, db: wave(i + 1) })),
  };
}
function paintOverlay() {
  const d = overlayDesign();
  for (const [k, p] of Object.entries(d.parts)) {
    const row = overlayDlg.querySelector(`[data-row="${k}"]`);
    row.querySelector("input[type=checkbox]").checked = p.on;
    row.querySelector("input[type=range]").value = p.size;
    row.querySelector("input[type=range]").disabled = !p.on;
    const box = overlayStage.parts[k];
    box.classList.toggle("picked", k === overlayPart);
  }
  $("#overlayTheme").value = d.theme;
  $("#overlaySecs").value = d.secs;
  $("#overlaySecsOut").textContent = `${d.secs} s`;
  $("#overlayArt").checked = d.art;
  $("#overlayEveryone").checked = d.everyone;
  $("#overlayDiscordNote").hidden = !d.parts.talk.on || !!(settings.discord && settings.discord.on);
  overlayStage.update(d, overlaySample());
}
function moveOverlayPart(k, x, y) {
  keepOverlay((d) => { d.parts[k].x = Math.round(Math.max(0, Math.min(100, x)) * 10) / 10; d.parts[k].y = Math.round(Math.max(0, Math.min(100, y)) * 10) / 10; });
}
function buildOverlayDesigner() {
  if (overlayStage) return;
  const stage = $("#overlayStage");
  overlayStage = SleekOverlay.create(stage);
  const sel = $("#overlayTheme");
  sel.append(new Option("Same as the mixer", "mixer"), new Option("Plain dark", ""));
  const list = $("#overlayParts");
  for (const [k, [name]] of Object.entries(SleekOverlay.PARTS)) {
    const row = document.createElement("div");
    row.className = "overlay-row"; row.dataset.row = k;
    row.innerHTML = '<label class="check"><input type="checkbox"><span></span></label><input type="range" min="50" max="200" step="5">';
    row.querySelector("span").textContent = name;
    const [on, size] = row.querySelectorAll("input");
    size.setAttribute("aria-label", `Size: ${name}`);
    on.addEventListener("change", () => { overlayPart = k; keepOverlay((d) => { d.parts[k].on = on.checked; }); });
    size.addEventListener("input", () => { overlayPart = k; keepOverlay((d) => { d.parts[k].size = +size.value; }); });
    list.append(row);
    const box = overlayStage.parts[k];
    box.tabIndex = 0; box.setAttribute("role", "button"); box.setAttribute("aria-label", `${name}: move with the arrow keys`);
    let from = null;
    box.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault(); box.focus();
      const p = overlayDesign().parts[k];
      overlayPart = k;
      from = { px: e.clientX, py: e.clientY, x: p.x, y: p.y };
      box.setPointerCapture(e.pointerId); paintOverlay();
    });
    box.addEventListener("pointermove", (e) => {
      if (!from) return;
      // The part's own size is left out of the way it can travel, so it follows the pointer exactly.
      const w = Math.max(40, stage.clientWidth - box.offsetWidth), h = Math.max(20, stage.clientHeight - box.offsetHeight);
      let x = from.x + (e.clientX - from.px) / w * 100, y = from.y + (e.clientY - from.py) / h * 100;
      // Alt lets go of the guides: the middle and a small margin at each edge.
      let gx = false, gy = false;
      if (!e.altKey) {
        for (const s of [0, 2, 50, 98, 100]) { if (Math.abs(x - s) < 1.2) { x = s; gx = s === 50; } if (Math.abs(y - s) < 1.6) { y = s; gy = s === 50; } }
      }
      stage.classList.toggle("guide-x", gx); stage.classList.toggle("guide-y", gy);
      moveOverlayPart(k, x, y);
    });
    const drop = () => { from = null; stage.classList.remove("guide-x", "guide-y"); };
    box.addEventListener("pointerup", drop); box.addEventListener("pointercancel", drop);
    box.addEventListener("keydown", (e) => {
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!by) return;
      e.preventDefault();
      const p = overlayDesign().parts[k], n = e.shiftKey ? 5 : 1;
      overlayPart = k; moveOverlayPart(k, p.x + by[0] * n, p.y + by[1] * n);
    });
  }
  const layouts = $("#overlayLayouts");
  for (const [, [name, at]] of Object.entries(SleekOverlay.LAYOUTS)) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn"; b.textContent = name;
    b.addEventListener("click", () => keepOverlay((d) => { for (const k in at) [d.parts[k].x, d.parts[k].y] = at[k]; }));
    layouts.append(b);
  }
  sel.addEventListener("change", () => keepOverlay((d) => { d.theme = sel.value; }));
  $("#overlaySecs").addEventListener("input", (e) => keepOverlay((d) => { d.secs = +e.target.value; }));
  $("#overlayArt").addEventListener("change", (e) => keepOverlay((d) => { d.art = e.target.checked; }));
  $("#overlayEveryone").addEventListener("change", (e) => keepOverlay((d) => { d.everyone = e.target.checked; }));
  $("#overlayPlain").addEventListener("click", () => {
    const was = settings.obsOverlay;
    delete settings.obsOverlay; saveSettings(); overlayDlg.close();
    toast("The overlay is the simple one again", { label: "Undo", run: () => { settings.obsOverlay = was; saveSettings(); } });
  });
  new ResizeObserver(() => overlayStage.resize()).observe(stage);
}
function openOverlayDesigner() {
  buildOverlayDesigner();
  const sel = $("#overlayTheme");
  while (sel.options.length > 2) sel.remove(2);
  for (const [id, name] of allThemes()) { const o = new Option(name, id); o.toggleAttribute("data-no-i18n", SleekLooks.okId(id)); sel.add(o); }
  // Starting out: what the overlay already shows.
  if (!settings.obsOverlay) { settings.obsOverlay = SleekOverlay.clean({ parts: { song: { on: !!SONG().on } } }); saveSettings(); }
  overlayDlg.showModal();
  overlayStage.resize();
  paintOverlay();
  clearInterval(overlayTimer);
  overlayTimer = setInterval(() => { if (!document.hidden) overlayStage.update(overlayDesign(), overlaySample()); }, 80);
}
overlayDlg.addEventListener("close", () => { clearInterval(overlayTimer); overlayTimer = null; });
$("#overlayDesign").addEventListener("click", openOverlayDesigner);
$("#overlayCopy2").addEventListener("click", () => {
  if (!$("#overlayUrlText").textContent) { toast("Turn on Sleekmeeter Remote first: the overlay’s address is there"); return; }
  $("#overlayCopy").click();
});
