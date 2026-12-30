/* The OBS overlay, drawn from its design: shared by the overlay page OBS loads (served by
   Sleekmeeter Remote) and the live preview in the overlay designer, so both always match.

   A design: { theme: "" (its own dark look) | "mixer" | a theme id, secs, art, everyone,
   parts: { badge: { on, x, y, size }, … } }. x and y are 0 to 100: a part on 0 sits against the
   left edge, on 100 against the right one and grows inwards, on 50 it stays centred. */
(() => {
  "use strict";
  // Each part: its name in the designer, and where it starts.
  const PARTS = {
    badge: ["Muted and BRB badge", 2, 4], meter: ["Mic meter", 2, 12], talk: ["Who’s talking in Discord", 2, 45],
    song: ["Song that’s playing", 2, 96], sound: ["Sound that just played", 50, 90], levels: ["Channel levels", 98, 96], clock: ["Clock", 98, 4],
  };
  const LAYOUTS = {
    corner: ["Corners", { badge: [2, 4], meter: [2, 12], talk: [2, 45], song: [2, 96], sound: [50, 90], levels: [98, 96], clock: [98, 4] }],
    bottom: ["Along the bottom", { badge: [50, 87], meter: [2, 97], talk: [2, 88], song: [50, 97], sound: [98, 88], levels: [98, 97], clock: [98, 4] }],
    side: ["Down the left", { badge: [2, 30], meter: [2, 38], talk: [2, 52], song: [2, 72], sound: [2, 82], levels: [2, 92], clock: [2, 20] }],
  };
  const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  function clean(raw) {
    const d = raw && typeof raw === "object" ? raw : {}, parts = {};
    for (const [k, [, x, y]] of Object.entries(PARTS)) {
      const p = (d.parts || {})[k] || {};
      parts[k] = { on: p.on === undefined ? k === "badge" || k === "meter" || k === "sound" : !!p.on, x: num(p.x, 0, 100, x), y: num(p.y, 0, 100, y), size: num(p.size, 50, 200, 100) };
    }
    return { theme: typeof d.theme === "string" ? d.theme : "mixer", secs: num(d.secs, 1, 30, 4), art: d.art !== false, everyone: !!d.everyone, parts };
  }

  const CSS = `
.ov { position: relative; overflow: hidden; font-weight: 600; line-height: 1.2; color: var(--ov-ink); font-family: var(--ov-font); --u: 1px; user-select: none;
  --ov-card: #14141cd9; --ov-ink: #fff; --ov-dim: #ffffffb0; --ov-accent: #ffb454; --ov-red: #d63a3a; --ov-on: #1b1300; --ov-track: #0000008c; --ov-r: 14; --ov-g: #36c46a; --ov-y: #e8c23a; --ov-hot: #e0503a; --ov-font: "Segoe UI", system-ui, sans-serif; }
.ov * { box-sizing: border-box; }
.ov-part { position: absolute; left: calc(var(--x) * 1%); top: calc(var(--y) * 1%); transform: translate(calc(var(--x) * -1%), calc(var(--y) * -1%)); --s: calc(var(--u) * var(--size)); font-size: calc(26 * var(--s)); white-space: nowrap; }
.ov-part[hidden], .ov [hidden] { display: none; }
.ov-card { background: var(--ov-card); border-radius: calc(var(--ov-r) * var(--s)); box-shadow: 0 calc(4 * var(--s)) calc(18 * var(--s)) #0006; }
.ov-in { animation: ov-in .28s cubic-bezier(.2, .9, .3, 1.2); }
@keyframes ov-in { from { transform: translateY(calc(12 * var(--s))) scale(.96); opacity: 0; } }
.ov-badge { padding: calc(9 * var(--s)) calc(22 * var(--s)); border-radius: calc(99 * var(--s)); letter-spacing: .08em; text-transform: uppercase; font-weight: 700; background: var(--ov-red); color: #fff; box-shadow: 0 calc(4 * var(--s)) calc(18 * var(--s)) #0006; }
.ov-badge.brb { background: var(--ov-accent); color: var(--ov-on); }
.ov-meter { width: calc(320 * var(--s)); height: calc(18 * var(--s)); border-radius: calc(9 * var(--s)); background: var(--ov-track); overflow: hidden; box-shadow: 0 calc(2 * var(--s)) calc(10 * var(--s)) #0005; }
.ov-meter i { display: block; height: 100%; background: linear-gradient(90deg, var(--ov-g) 0 70%, var(--ov-y) 70% 88%, var(--ov-hot) 88%); clip-path: inset(0 calc(100% - var(--l, 0) * 100%) 0 0); transition: clip-path 70ms linear; }
.ov-song { display: flex; align-items: center; gap: calc(14 * var(--s)); padding: calc(10 * var(--s)); max-width: calc(620 * var(--s)); }
.ov-song img, .ov-song .note { flex: none; width: calc(76 * var(--s)); height: calc(76 * var(--s)); border-radius: calc(var(--ov-r) * .6 * var(--s)); object-fit: cover; }
.ov-song .note { display: grid; place-items: center; background: var(--ov-accent); color: var(--ov-on); font-size: calc(40 * var(--s)); }
.ov-song div { min-width: 0; padding-right: calc(10 * var(--s)); }
.ov-song b, .ov-song span { display: block; overflow: hidden; text-overflow: ellipsis; }
.ov-song span { font-weight: 400; font-size: .8em; color: var(--ov-dim); }
.ov-sound { padding: calc(9 * var(--s)) calc(20 * var(--s)); }
.ov-sound::before { content: "♪ "; color: var(--ov-accent); }
.ov-talk { display: flex; flex-direction: column; gap: calc(8 * var(--s)); }
.ov-who { display: flex; align-items: center; gap: calc(10 * var(--s)); width: max-content; padding: calc(6 * var(--s)) calc(18 * var(--s)) calc(6 * var(--s)) calc(7 * var(--s)); border-radius: calc(99 * var(--s)); font-size: .85em; opacity: .55; transition: opacity .15s; }
.ov-who.on { opacity: 1; }
.ov-who i { width: calc(38 * var(--s)); height: calc(38 * var(--s)); border-radius: 50%; display: grid; place-items: center; font-style: normal; background: hsl(var(--h) 65% 62%); color: #101014; }
.ov-who.on i { box-shadow: 0 0 0 calc(3 * var(--s)) var(--ov-g); }
.ov-levels { display: flex; gap: calc(12 * var(--s)); padding: calc(12 * var(--s)) calc(14 * var(--s)); }
.ov-levels div { width: calc(64 * var(--s)); text-align: center; font-size: .55em; overflow: hidden; text-overflow: ellipsis; }
.ov-levels i { display: block; width: calc(16 * var(--s)); height: calc(110 * var(--s)); margin: 0 auto calc(6 * var(--s)); border-radius: calc(8 * var(--s)); background: linear-gradient(0deg, var(--c), var(--c)) no-repeat 0 100% / 100% calc(var(--l, 0) * 100%), var(--ov-track); }
.ov-levels .muted { opacity: .4; }
.ov-clock { padding: calc(8 * var(--s)) calc(18 * var(--s)); font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) { .ov-in { animation: none; } }`;

  const EXTRA = { lemon: "#ffe46c", lime: "#b8e866", mint: "#9af3cd", teal: "#28c1b2", indigo: "#8e94ff", magenta: "#ed71f7", ruby: "#fa616c", copper: "#cb996f" };
  /** Draws the overlay into `host`. Returns { update(design, data), parts, resize() }. */
  function create(host) {
    if (!document.getElementById("ov-css")) { const s = document.createElement("style"); s.id = "ov-css"; s.textContent = CSS; document.head.append(s); }
    host.classList.add("ov");
    const el = (tag, cls = "", ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids); return n; };
    const parts = {}, inner = {};
    for (const k of Object.keys(PARTS)) { parts[k] = el("div", "ov-part"); parts[k].dataset.part = k; host.append(parts[k]); }
    inner.badge = el("div", "ov-badge"); inner.meter = el("div", "ov-meter", el("i")); inner.sound = el("div", "ov-card ov-sound"); inner.talk = el("div", "ov-talk"); inner.levels = el("div", "ov-card ov-levels"); inner.clock = el("div", "ov-card ov-clock");
    const art = el("img"), note = el("div", "note", "♪"), title = el("b"), artist = el("span");
    art.alt = ""; art.hidden = true;
    inner.song = el("div", "ov-card ov-song", art, note, el("div", "", title, artist));
    for (const k in inner) { inner[k].hidden = true; inner[k].setAttribute("data-no-i18n", ""); parts[k].append(inner[k]); }
    const set = (n, t) => { if (n.textContent !== t) n.textContent = t; };
    // Shows or hides a part, sliding in when it appears.
    const show = (k, on) => { const n = inner[k]; if (n.hidden === !on) return; n.hidden = !on; n.classList.toggle("ov-in", on); };
    let colours = null, tokens = null, shown = -200;
    const place = (v) => Math.max(0, Math.min(1, (v + 60) / 66));

    function wear(design, data) {
      const L = globalThis.SleekLooks, id = design.theme === "mixer" ? data.theme : design.theme;
      const look = !design.theme || !L ? null : design.theme === "mixer" ? L.clean(data.look) || L.bundled(id) : L.clean((data.looks || {})[id]) || L.bundled(id);
      const want = JSON.stringify(look);
      if (want === colours) return;
      colours = want;
      for (const v of ["card", "ink", "dim", "accent", "red", "on", "track", "r", "g", "y", "hot", "font"]) host.style.removeProperty(`--ov-${v}`);
      tokens = look && L.tokens(look);
      if (!look) return;
      const own = (v) => (v.startsWith("var(") ? tokens["--amber"] : v), to = (k, v) => host.style.setProperty(`--ov-${k}`, v);
      to("card", tokens["--mod-a"] + "e6"); to("ink", tokens["--ink"]); to("dim", tokens["--ink-2"]); to("accent", tokens["--amber"]); to("red", tokens["--red"]); to("on", tokens["--on-ink"]);
      to("track", tokens["--track"]); to("r", look.corners); to("g", own(tokens["--led-g"])); to("y", own(tokens["--led-y"])); to("hot", tokens["--led-r"]); to("font", tokens["--font"]);
      inner.badge.style.color = tokens["--on-ink"];
    }
    function update(raw, data) {
      const d = clean(raw);
      wear(d, data);
      if (!d.theme) inner.badge.style.color = "";
      for (const [k, p] of Object.entries(d.parts)) {
        const s = parts[k].style;
        parts[k].hidden = !p.on;
        s.setProperty("--x", p.x); s.setProperty("--y", p.y); s.setProperty("--size", p.size / 100);
      }
      const text = data.brb ? "BRB" : data.muted ? "Muted" : "";
      if (text) set(inner.badge, text);
      inner.badge.classList.toggle("brb", !!data.brb);
      show("badge", !!text);
      const db = data.mic ? Math.max(data.mic[0], data.mic[1]) : -200;
      shown = db > shown ? db : Math.max(db, shown - 3);
      inner.meter.firstChild.style.setProperty("--l", place(shown).toFixed(3));
      show("meter", true);
      const sound = data.sound && data.sound.ageMs < d.secs * 1000;
      if (sound) set(inner.sound, data.sound.name);
      show("sound", !!sound);
      if (data.song) {
        set(title, data.song.title); set(artist, data.song.artist || ""); artist.hidden = !data.song.artist;
        const pic = d.art && data.art ? data.art : "";
        if ((art.getAttribute("src") || "") !== pic) { if (pic) art.src = pic; else art.removeAttribute("src"); }
        art.hidden = !pic; note.hidden = !!pic || !d.art;
      }
      show("song", !!data.song);
      const people = (data.talk || []).filter((w) => d.everyone || w.on).slice(0, 12), sig = people.map((w) => w.name).join("\n");
      if (inner.talk.dataset.sig !== sig) {
        inner.talk.dataset.sig = sig;
        inner.talk.replaceChildren(...people.map((w) => {
          const i = el("i", "", [...w.name.trim()][0]?.toUpperCase() || "?");
          i.style.setProperty("--h", [...w.name].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 7));
          return el("div", "ov-card ov-who", i, el("span", "", [...w.name].slice(0, 32).join("")));
        }));
      }
      people.forEach((w, i) => inner.talk.children[i].classList.toggle("on", !!w.on));
      show("talk", people.length > 0);
      const chans = data.channels || [], names = chans.map((c) => c.name + c.color).join("\n") + colours;
      if (inner.levels.dataset.sig !== names) {
        inner.levels.dataset.sig = names;
        inner.levels.replaceChildren(...chans.map((c) => {
          const n = el("div", "", el("i"), c.name);
          n.style.setProperty("--c", (tokens && tokens[`--c-${c.color}`]) || EXTRA[c.color] || "var(--ov-accent)");
          return n;
        }));
      }
      chans.forEach((c, i) => { const n = inner.levels.children[i]; n.classList.toggle("muted", !!c.mute); n.firstChild.style.setProperty("--l", place(c.db).toFixed(3)); });
      show("levels", chans.length > 0);
      set(inner.clock, new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
      show("clock", true);
    }
    const resize = () => host.style.setProperty("--u", host.clientWidth / 1920 + "px");
    resize();
    return { update, parts, resize };
  }
  globalThis.SleekOverlay = { PARTS, LAYOUTS, clean, create };
})();
