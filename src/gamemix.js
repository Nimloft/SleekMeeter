/* The in-game mixer: draws what gamemix.rs sends. The window takes no clicks or keys itself. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  // Same taper as the mixer faders.
  const TAPER = [[-60, 0], [-40, 0.17], [-20, 0.44], [-10, 0.64], [0, 0.84], [12, 1]];
  function dbToPos(db) {
    if (!(db > -60)) return 0;
    if (db >= 12) return 1;
    for (let i = 1; i < TAPER.length; i++) {
      const [d1, p1] = TAPER[i], [d0, p0] = TAPER[i - 1];
      if (db <= d1) return p0 + ((db - d0) / (d1 - d0)) * (p1 - p0);
    }
    return 1;
  }
  const fmt = (db) => (db <= -60 ? "−∞" : (db > 0.04 ? "+" : db < -0.04 ? "−" : "") + Math.abs(db).toFixed(1)) + " dB";
  let language = null, langFiles = null, built = "", tiles = [];
  // The language chosen in Settings, with any lang folder corrections.
  function useLanguage(code) {
    const i18n = window.SleekI18n;
    if (!i18n || code === language) return;
    language = code;
    if (!langFiles && window.__TAURI__) {
      langFiles = window.__TAURI__.core.invoke("lang_files")
        .then((files) => { for (const [c, w] of Object.entries(files || {})) i18n.extend(c, w); i18n.use(language || ""); })
        .catch(() => {});
    }
    i18n.use(code || "");
  }
  const el = (cls, tag = "div") => Object.assign(document.createElement(tag), { className: cls });
  function show({ theme = "graphite", look, language: lang = "", channels = [], cards = [], chosen = 0 }) {
    SleekLooks.show(document.body, theme, look);
    useLanguage(lang);
    const key = JSON.stringify(channels.map((c) => [c.kind, c.i, c.name, c.own, c.icon, c.color]));
    // An app's volume in Windows is in percent, not dB.
    const at = (c) => c.kind === "app" ? (+c.volume || 0) / 100 : dbToPos(+c.gain || 0);
    if (key !== built) {
      built = key;
      const first = ["bus", "app"].map((k) => channels.findIndex((c) => c.kind === k));
      tiles = channels.map((c, n) => {
        const box = el("ch"), icon = el("icon"), name = el("name"), track = el("track"), fill = el("fill"), meter = el("meter"), value = el("value");
        if (n && first.includes(n)) box.classList.add("first-out");
        box.dataset.color = c.color || "slate";
        icon.innerHTML = window.SleekIcons.svg(c.icon || (c.kind === "bus" ? "speaker" : "wave"), 20);
        name.toggleAttribute("data-no-i18n", !!c.own);
        name.textContent = c.name || "";
        track.append(fill, meter);
        box.append(icon, name, track, value);
        return { c, box, fill, meter, value };
      });
      $("channels").replaceChildren(...tiles.map((t) => t.box));
    }
    channels.forEach((c, n) => {
      const t = tiles[n], text = c.mute ? "Muted" : c.kind === "app" ? `${c.volume}%` : fmt(+c.gain || 0);
      t.box.classList.toggle("on", n === chosen);
      t.box.classList.toggle("muted", !!c.mute);
      t.fill.style.transform = `scaleY(${at(c).toFixed(3)})`;
      if (t.value.textContent !== text) t.value.textContent = text;
    });
    const on = cards[chosen - channels.length];
    showCards(cards, on);
    const hint = HINTS[on ? on.kind : "level"];
    if ($("hint").dataset.of !== hint) { $("hint").dataset.of = hint; $("hint").textContent = hint; }
    $("panel").hidden = !channels.length && !cards.length;
  }
  const HINTS = {
    level: "Wheel: level · Left and right click: channel · Middle click: mute",
    scene: "Wheel: choose a scene · Let go: load it", output: "Wheel: choose outputs · Let go: switch",
    music: "Wheel: previous or next track · Middle click: play or pause",
  };
  const CARDS = { scene: ["Scene", "sliders", "violet"], output: ["Outputs", "headphones", "cyan"], music: ["Music", "music", "green"] };
  // The scene, the outputs and the music, under the channels.
  let builtCards = "";
  function showCards(cards, on) {
    const key = JSON.stringify([cards, on && on.kind]);
    if (key === builtCards) return;
    builtCards = key;
    $("cards").hidden = !cards.length;
    $("cards").replaceChildren(...cards.map((c) => {
      const [label, icon, color] = CARDS[c.kind], box = el("card"), pic = el("icon"), name = el("", "b"), more = el("", "small");
      box.dataset.color = color;
      box.classList.toggle("on", c === on);
      box.classList.toggle("picked", !!c.picked);
      pic.innerHTML = window.SleekIcons.svg(icon, 20);
      name.textContent = c.text || "None yet";
      name.toggleAttribute("data-no-i18n", !!c.text);
      more.textContent = c.more || label;
      more.toggleAttribute("data-no-i18n", !!c.more);
      box.append(pic, name, more);
      if (c.of > 1) box.append(Object.assign(el("of", "span"), { textContent: `${c.at || "–"}/${c.of}` }));
      return box;
    }));
  }
  function levels(lv) {
    for (const t of tiles) {
      const pair = { strip: lv.inputs, bus: lv.outputs }[t.c.kind]?.[t.c.i];
      t.meter.style.transform = `scaleY(${(pair ? dbToPos(Math.max(pair[0], pair[1])) : 0).toFixed(3)})`;
    }
  }
  window.showGameMix = show;
  window.gameMixLevels = levels;
  if (window.__TAURI__) {
    window.__TAURI__.event.listen("gamemix", (e) => show(e.payload)).catch(() => {});
    window.__TAURI__.event.listen("vm-levels", (e) => levels(e.payload)).catch(() => {});
  } else {
    show({ chosen: 1, channels: [
      { kind: "strip", i: 0, name: "Mic", icon: "mic", color: "amber", gain: 0 }, { kind: "strip", i: 5, name: "Game", icon: "game", color: "violet", gain: -6 },
      { kind: "strip", i: 6, name: "Discord", icon: "chat", color: "blue", gain: -3, own: true }, { kind: "strip", i: 7, name: "Music", icon: "music", color: "green", gain: -14, mute: true },
      { kind: "bus", i: 0, name: "Headphones", icon: "headphones", color: "cyan", gain: -4.5 },
      { kind: "app", i: 0, name: "Elden Ring", icon: "game", color: "slate", volume: 80, own: true }],
      cards: [{ kind: "scene", text: "Gaming", at: 2, of: 5 }, { kind: "output", text: "Headset", at: 1, of: 2, picked: true }, { kind: "music", text: "Midnight City", more: "M83" }] });
    levels({ inputs: { 0: [-22, -20], 5: [-14, -12], 6: [-30, -28] }, outputs: [[-12, -10]] });
  }
})();
