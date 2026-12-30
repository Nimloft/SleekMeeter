/* Your own themes: turns the handful of choices made in the theme studio into every colour and
   material token a theme needs. Shared by the mixer, the volume overlay, the in-game mixer, the
   phone page and the OBS overlay, so a theme looks the same everywhere.

   A look: { id: "my-ab12cd34", name, bg, card, accent, accent2, mute, cap, meter, lights, back,
   surface, corners, font, colours, glow }. Everything that comes in (settings, a file somebody
   shared) goes through clean(), so nothing but known words and #rrggbb colours reaches a style. */
(() => {
  "use strict";
  const HEX = /^#[0-9a-f]{6}$/i;
  // The choices, each with the name the studio shows. The first is the default.
  const CHOICES = {
    cap: [["pill", "Pill"], ["round", "Knob"], ["square", "Studio"], ["slim", "Slim"], ["chrome", "Chrome"], ["jelly", "Jelly"], ["heart", "Heart"], ["star", "Star"]],
    meter: [["smooth", "Smooth"], ["segments", "Segments"], ["blocks", "Blocks"], ["dots", "Dots"], ["stripes", "Stripes"]],
    lights: [["traffic", "Green, yellow, red"], ["channel", "Each channel’s colour"], ["accent", "Your two accents"]],
    back: [["plain", "Plain"], ["glow", "Glow"], ["sunset", "Sunset"], ["grid", "Grid"], ["dots", "Dots"], ["stripes", "Stripes"], ["rays", "Rays"], ["confetti", "Confetti"]],
    surface: [["soft", "Soft"], ["flat", "Flat"], ["outline", "Outline"], ["glass", "Glass"], ["gloss", "Glossy"], ["pop", "Pop-up"]],
    font: [["system", "Clean"], ["saira", "Console"], ["rounded", "Rounded"], ["mono", "Typewriter"], ["display", "Sci-fi"], ["pixel", "Pixel"]],
    colours: [["vivid", "Vivid"], ["pastel", "Pastel"], ["neon", "Neon"], ["earth", "Earthy"], ["mono", "All one colour"]],
  };
  const FONTS = {
    system: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
    saira: '"Saira SC", "Segoe UI", system-ui, sans-serif',
    rounded: '"Nunito", "Segoe UI", system-ui, sans-serif',
    mono: '"IBM Plex Mono", Consolas, monospace',
    display: '"Rajdhani", "Segoe UI", system-ui, sans-serif',
    pixel: '"VT323", Consolas, monospace',
  };
  const NAMES = ["slate", "amber", "coral", "rose", "violet", "blue", "cyan", "green"];
  const SETS = {
    vivid: ["#a4a9b8", "#ffb02e", "#ff7a45", "#ff4f8b", "#9a6bff", "#4d8dff", "#22c7e8", "#2fd07a"],
    pastel: ["#c3c6d1", "#ffd79a", "#ffbfa3", "#ffb3cb", "#cdbcff", "#afcbff", "#a5e6f0", "#b2e8c2"],
    neon: ["#b8bcd0", "#ffe600", "#ff6a00", "#ff2bd6", "#a35bff", "#2b7bff", "#00f0ff", "#39ff88"],
    earth: ["#a09a90", "#d9a441", "#c8704a", "#b8606e", "#8f7aa8", "#6d8fae", "#6aa6a0", "#8aa868"],
  };

  /* ---------- colour arithmetic ---------- */
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const hex = (c) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = (h) => { const [r, g, b] = rgb(h); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const alpha = (h, a) => h + Math.round(a * 255).toString(16).padStart(2, "0");
  // Moves a colour towards another, a little at a time, until it stands out enough from all of `from`.
  function until(colour, towards, from, ratio) {
    for (let t = 0; t <= 1; t += 0.04) {
      const c = mix(colour, towards, t);
      if (from.every((f) => contrast(c, f) >= ratio)) return c;
    }
    return towards;
  }

  const DEFAULT = {
    id: "", name: "My theme", bg: "#14121f", card: "#221d33", accent: "#ff8a5c", accent2: "#5ce1e6", mute: "#ff5470",
    cap: "pill", meter: "smooth", lights: "traffic", back: "glow", surface: "soft", corners: 16, font: "system", colours: "vivid", glow: true,
  };
  const okId = (id) => typeof id === "string" && /^my-[a-z0-9]{4,16}$/.test(id);
  const newId = () => "my-" + (Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 7)).padEnd(8, "0").slice(0, 10);

  /** A look with only known values in it, or null if there is nothing usable. */
  function clean(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const out = { ...DEFAULT };
    if (okId(raw.id)) out.id = raw.id;
    const name = typeof raw.name === "string" ? raw.name.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 40) : "";
    if (name) out.name = name;
    for (const k of ["bg", "card", "accent", "accent2", "mute"]) if (typeof raw[k] === "string" && HEX.test(raw[k])) out[k] = raw[k].toLowerCase();
    for (const k of Object.keys(CHOICES)) if (CHOICES[k].some(([v]) => v === raw[k])) out[k] = raw[k];
    if (Number.isFinite(raw.corners)) out.corners = Math.round(Math.max(0, Math.min(28, raw.corners)));
    if (typeof raw.glow === "boolean") out.glow = raw.glow;
    return out;
  }
  /** Every saved look that can be used, each id once. */
  function list(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).slice(0, 60).map(clean).filter((l) => l && l.id && !seen.has(l.id) && seen.add(l.id));
  }

  /** Every token for a look. Text is always readable: a colour too close to what it sits on is
      moved until it isn't, whatever was picked. */
  function tokens(raw) {
    const l = clean(raw) || DEFAULT;
    const dark = contrast("#ffffff", l.card) >= contrast("#101014", l.card);
    const pure = dark ? "#ffffff" : "#101014", other = dark ? "#000000" : "#ffffff";
    // The cards decide whether the text is light or dark; the window behind follows them.
    const card = until(l.card, other, [pure], 6.4);
    const bg = until(l.bg, other, [pure], 6.4);
    const cardB = mix(card, dark ? "#000000" : "#6b6f80", dark ? 0.16 : 0.07);
    const key = l.surface === "outline" ? mix(card, bg, 0.5) : mix(card, pure, dark ? 0.09 : 0.055);
    const keyHi = mix(key, pure, 0.08);
    const flyout = mix(card, bg, 0.25);
    const on = [card, cardB, bg, key, keyHi, flyout];
    const ink = until(mix(pure, l.accent, 0.05), pure, on, 6);
    const ink2 = until(mix(ink, card, 0.22), pure, on, 4.8), muted = until(mix(ink, card, 0.42), pure, on, 4.6);
    const far = dark ? 3.6 : 4.4; // Light themes also print the accent on a pale wash of itself.
    const accent = until(l.accent, pure, on, far), accent2 = until(l.accent2, pure, on, far), red = until(l.mute, pure, on, 3.4);
    const solo = until(dark ? "#ffb455" : "#8a4bd0", pure, on, 3.6);
    const onInk = dark ? "#0c0c10" : "#ffffff";
    const well = dark ? mix(bg, "#000000", 0.45) : mix(card, "#30343f", 0.16);
    const track = dark ? mix(card, "#000000", 0.35) : mix(card, "#30343f", 0.2);
    const line = alpha(pure, dark ? 0.1 : 0.14);
    const channels = l.colours === "mono" ? NAMES.map(() => accent) : SETS[l.colours].map((c) => (dark ? c : until(c, "#101014", [card, key, flyout], 3.3)));
    const led = l.lights === "traffic" ? (dark ? ["#3ddc97", "#f5c451", "#ff5c6c"] : ["#1f9d63", "#d99a14", "#d6394a"])
      : l.lights === "accent" ? [accent, mix(accent, accent2, 0.5), accent2]
        : ["var(--acc)", "var(--acc)", red];
    const r = l.corners;
    const caps = {
      pill: ["34px", "18px"], round: ["32px", "32px"], square: ["30px", "40px"], slim: ["40px", "10px"],
      chrome: ["32px", "38px"], jelly: ["36px", "28px"], heart: ["36px", "33px"], star: ["38px", "37px"],
    }[l.cap];
    const face = dark ? "#f6f6fa" : "#ffffff";
    const metal = {
      pill: face, round: `radial-gradient(circle at 34% 26%, #ffffff, ${mix(face, accent, 0.3)} 70%)`,
      square: `linear-gradient(180deg, ${mix(face, "#000000", 0.05)}, ${mix(face, "#000000", 0.28)} 48%, ${mix(face, "#000000", 0.42)} 52%, ${mix(face, "#000000", 0.12)})`,
      slim: accent, chrome: "linear-gradient(180deg, #ffffff, #b9bcc8 44%, #6d7080 50%, #cfd2dc 56%, #f4f5f9)",
      jelly: `linear-gradient(180deg, #ffffffb0, #ffffff10 46%, #ffffff00 50%, #ffffff40), ${accent}`,
      heart: `radial-gradient(circle at 30% 22%, #ffffffc0, transparent 32%), ${accent}`, star: `radial-gradient(circle at 40% 24%, #ffffffb0, transparent 36%), ${accent}`,
    }[l.cap];
    const backs = {
      plain: `linear-gradient(180deg, ${bg}, ${bg})`,
      glow: `radial-gradient(ellipse 70% 55% at 12% -8%, ${alpha(l.accent, 0.2)}, transparent 70%), radial-gradient(ellipse 60% 55% at 96% 108%, ${alpha(l.accent2, 0.17)}, transparent 70%), linear-gradient(180deg, ${bg}, ${bg})`,
      sunset: `radial-gradient(ellipse 90% 42% at 50% 112%, ${alpha(l.accent, 0.34)}, transparent 72%), linear-gradient(180deg, ${bg} 30%, ${mix(bg, l.accent, 0.12)})`,
      grid: `linear-gradient(${alpha(l.accent, 0.09)} 1px, transparent 1px) 0 0 / 34px 34px, linear-gradient(90deg, ${alpha(l.accent, 0.09)} 1px, transparent 1px) 0 0 / 34px 34px, linear-gradient(${bg}, ${bg})`,
      dots: `radial-gradient(circle, ${alpha(l.accent, 0.2)} 1.5px, transparent 2px) 0 0 / 22px 22px, linear-gradient(${bg}, ${bg})`,
      stripes: `repeating-linear-gradient(45deg, ${alpha(l.accent, 0.07)} 0 14px, transparent 14px 28px), linear-gradient(${bg}, ${bg})`,
      rays: `repeating-conic-gradient(from 0deg at 50% 115%, ${alpha(l.accent, 0.085)} 0 6deg, transparent 6deg 12deg), linear-gradient(${bg}, ${bg})`,
      confetti: `radial-gradient(circle, ${alpha(l.accent, 0.3)} 3px, transparent 3.5px) 6px 10px / 74px 74px, radial-gradient(circle, ${alpha(l.accent2, 0.3)} 2.5px, transparent 3px) 44px 52px / 92px 92px, radial-gradient(circle, ${alpha(l.mute, 0.24)} 2px, transparent 2.5px) 20px 40px / 58px 58px, linear-gradient(${bg}, ${bg})`,
    }[l.back];
    const out = {
      "--bg": bg, "--bay": alpha("#ffffff", dark ? 0.03 : 0.4), "--bay-edge": alpha(pure, 0.05), "--bay-shadow": "none",
      "--mod-a": card, "--mod-b": l.surface === "flat" ? card : cardB, "--mod-edge": alpha(pure, dark ? 0.09 : 0.1), "--mod-shadow": "none",
      "--key": key, "--key-hi": keyHi, "--key-edge": "transparent", "--key-ink": ink2, "--key-shadow": "none",
      "--well": well, "--flyout": flyout, "--line": line, "--ink": ink, "--ink-2": ink2, "--muted": muted,
      "--amber": accent, "--cyan": accent2, "--red": red, "--solo": solo, "--on-ink": onInk, "--focus": accent,
      "--panel-hi": key, "--track": track,
      "--led-g": led[0], "--led-y": led[1], "--led-r": led[2], "--led-g-off": track, "--led-y-off": track, "--led-r-off": track,
      "--glow": l.glow ? (dark ? "1" : ".4") : "0", "--scroll": mix(card, pure, 0.16), "--scroll-hi": mix(card, pure, 0.28),
      "--field": dark ? mix(bg, "#000000", 0.25) : mix(card, "#ffffff", 0.6), "--rail": track, "--switch": mix(card, pure, dark ? 0.14 : 0.2),
      "--knob-off": muted, "--cap-w": caps[0], "--cap-h": caps[1], "--cap-metal": metal, "--cap-ridge": "transparent",
      "--cap-shadow": dark ? "0 3px 9px #000b, 0 0 0 1px #0006" : "0 3px 8px #2a2d3c4d, 0 0 0 1px #2a2d3c2e", "--cap-ink": "#15161a",
      "--pop-shadow": `0 0 0 1px ${line}, 0 24px 50px ${dark ? "#000c" : "#2a2d3c55"}`,
      "--warning-ink": until(dark ? "#ffd27a" : "#8a4b12", pure, on, 4.5), "--font": FONTS[l.font],
      "--r": r + "px", "--my-r": r + "px", "--my-key-r": Math.min(r, 14) * 0.6 + "px", "--my-back": backs, "--my-edge": alpha(accent, 0.55),
      "--edge": alpha(pure, dark ? 0.09 : 0.1), // The volume overlay and the in-game mixer call it this.
      "color-scheme": dark ? "dark" : "light",
    };
    NAMES.forEach((n, i) => { out["--c-" + n] = channels[i]; });
    return out;
  }
  // What stylesheets match on, besides the tokens.
  const MARKS = { cap: "myCap", meter: "myMeter", lights: "myLights", surface: "mySurface", font: "myFont" };

  /** Dresses an element (the page's body, a card in the theme picker) in a look; null undresses it. */
  function dress(el, raw) {
    const l = raw && clean(raw), now = l ? JSON.stringify(l) : "";
    if ((el.dataset.myLook || "") === now) return; // The overlays ask many times a second.
    if (now) el.dataset.myLook = now;
    else { delete el.dataset.myLook; for (const p of Object.keys(tokens(DEFAULT))) el.style.removeProperty(p); }
    for (const [k, mark] of Object.entries(MARKS)) { if (l) el.dataset[mark] = l[k]; else delete el.dataset[mark]; }
    if (!l) return;
    for (const [k, v] of Object.entries(tokens(l))) el.style.setProperty(k, v);
  }
  /** Shows theme `id` on a page's body; `look` is the theme's own data if it's one of yours. */
  function show(body, id, look) {
    const mine = okId(id) && look ? look : null;
    body.dataset.theme = mine ? "custom" : okId(id) ? "graphite" : id || "graphite";
    dress(body, mine);
  }

  // The bundled themes in the studio's words: where "Start from" begins, and what the phone page and
  // the OBS overlay wear (they have no theme stylesheet). [bg, card, accent, accent2, mute, cap,
  // meter, lights, back, surface, corners, font, colours]
  const BUNDLED = {
    graphite: ["#111215", "#1d1e23", "#7b93ff", "#3ddc97", "#ff5c6c", "pill", "smooth", "traffic", "plain", "soft", 16, "system", "vivid"],
    oled: ["#000000", "#000000", "#ffb000", "#00d5ff", "#ff4d4d", "slim", "smooth", "channel", "plain", "outline", 10, "saira", "vivid"],
    holo: ["#0d0c13", "#17161f", "#b99bff", "#7df3ff", "#ff7a9c", "chrome", "smooth", "accent", "glow", "outline", 18, "system", "pastel"],
    abyss: ["#030a14", "#0b1c2c", "#3ff2d6", "#7fb8ff", "#ff6b81", "round", "dots", "accent", "glow", "soft", 20, "system", "neon"],
    totality: ["#0b0d20", "#14162c", "#ffb765", "#ff8fa8", "#ff5a6a", "round", "smooth", "accent", "sunset", "soft", 20, "system", "vivid"],
    glass: ["#1a1436", "#2b2450", "#b18bff", "#5fd8ff", "#ff6f91", "pill", "smooth", "channel", "glow", "glass", 22, "system", "pastel"],
    lacquer: ["#0c0c0f", "#1a1a1f", "#ff4a4a", "#ffd36b", "#ff4a4a", "chrome", "smooth", "traffic", "plain", "gloss", 14, "system", "vivid"],
    neon: ["#0c0716", "#170d28", "#ff2e97", "#19f0ff", "#ff4b5c", "pill", "blocks", "accent", "grid", "outline", 14, "display", "neon"],
    terminal: ["#010d05", "#031a0b", "#3dff7a", "#b6ff5c", "#ff6b5c", "square", "segments", "accent", "plain", "outline", 0, "pixel", "mono"],
    glitch: ["#08070d", "#120f1a", "#ff2bd6", "#00f0ff", "#ff2b5e", "slim", "blocks", "accent", "stripes", "outline", 0, "display", "neon"],
    arcade: ["#1a0b45", "#2c1268", "#ffe14a", "#3df0ff", "#ff3b6b", "square", "blocks", "traffic", "confetti", "pop", 0, "pixel", "neon"],
    ceramic: ["#e6e4df", "#fbfbf9", "#2448a8", "#3f7d67", "#c23e32", "round", "smooth", "channel", "plain", "gloss", 22, "system", "earth"],
    block: ["#ffe9b8", "#ffffff", "#c43d00", "#6a3fe0", "#d61f3c", "square", "blocks", "channel", "dots", "pop", 0, "rounded", "vivid"],
    transit: ["#e9e9e6", "#ffffff", "#c93a1c", "#0a62b5", "#c8102e", "round", "stripes", "channel", "plain", "flat", 6, "system", "vivid"],
    nordic: ["#ebe6de", "#fdfbf8", "#b3562c", "#4b5853", "#b8323f", "round", "smooth", "accent", "plain", "soft", 22, "rounded", "earth"],
    sakura: ["#f8e8ec", "#fffafb", "#c43a66", "#5d7d52", "#c8323a", "round", "smooth", "accent", "confetti", "soft", 20, "rounded", "pastel"],
    aero: ["#bfe6fb", "#f3fbff", "#0f7fc0", "#2c8f3a", "#cf3030", "jelly", "smooth", "traffic", "glow", "gloss", 18, "system", "vivid"],
    riso: ["#f1ebdd", "#f8f4eb", "#d61f86", "#0078bf", "#d8322a", "round", "dots", "channel", "dots", "outline", 2, "mono", "vivid"],
    bricks: ["#cfe3f5", "#ffffff", "#c8171e", "#1561ad", "#c8171e", "square", "blocks", "channel", "dots", "gloss", 6, "rounded", "vivid"],
    clay: ["#f3e3d3", "#fff4e8", "#b8482f", "#3f7f86", "#b8322e", "round", "smooth", "channel", "plain", "soft", 24, "rounded", "earth"],
    bubblegum: ["#ffe0f0", "#fff5fb", "#d11f7d", "#7a4be0", "#d62246", "heart", "smooth", "accent", "confetti", "soft", 24, "rounded", "pastel"],
  };
  const KEYS = ["bg", "card", "accent", "accent2", "mute", "cap", "meter", "lights", "back", "surface", "corners", "font", "colours"];
  /** A bundled theme as a look. */
  const bundled = (id) => clean(Object.fromEntries((BUNDLED[id] || BUNDLED.graphite).map((v, i) => [KEYS[i], v])));

  /** A random look whose colours go together: one hue for the desk, accents a pleasing way round. */
  function surprise() {
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const hsl = (h, s, v) => { // To #rrggbb.
      const f = (n) => { const k = (n + (((h % 360) + 360) % 360) / 30) % 12; return (v - s * Math.min(v, 1 - v) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; };
      return hex([f(0), f(8), f(4)]);
    };
    const h = Math.random() * 360, dark = Math.random() < 0.62, turn = pick([30, 150, 180, 210, 120]);
    const word = (k) => pick(CHOICES[k])[0];
    return clean({
      name: "My theme",
      bg: dark ? hsl(h, 0.35, 0.07) : hsl(h, 0.5, 0.9), card: dark ? hsl(h, 0.28, 0.14) : hsl(h, 0.6, 0.98),
      accent: hsl(h + turn, 0.85, dark ? 0.66 : 0.4), accent2: hsl(h + turn * 2 + 40, 0.75, dark ? 0.66 : 0.38), mute: hsl(352, 0.9, dark ? 0.66 : 0.45),
      cap: word("cap"), meter: word("meter"), lights: word("lights"), back: word("back"), surface: word("surface"),
      font: pick(["system", "system", "saira", "rounded", "display", "mono"]), colours: pick(["vivid", "vivid", "pastel", "neon", "earth"]),
      corners: pick([0, 6, 12, 16, 20, 26]), glow: Math.random() < 0.6,
    });
  }

  const api = { CHOICES, DEFAULT, BUNDLED, clean, list, tokens, dress, show, bundled, surprise, newId, okId, contrast };
  if (typeof module === "object" && module.exports) module.exports = api;
  else globalThis.SleekLooks = api;
})();
