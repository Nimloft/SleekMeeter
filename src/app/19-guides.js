/* Sleekmeeter mixer UI, part 19 of 20: Balance my mix, asking where a new app should play, and setting up the in-game mixer.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- Balance my mix ---------- */
// Listens to every input for a minute while you play as usual, then suggests fader levels that keep
// voices clear: each kind of sound sits a set distance under the loudest voice. Nothing changes
// until you try it, and trying it is one step to undo.
const mixCoachDlg = $("#mixCoachDlg");
const MIX_ROLES = { voice: ["Voices", 0], game: ["Game", -6], other: ["Other sound", -8], music: ["Music", -12], skip: ["Leave alone", null] };
const MIX_SECS = 60, MIX_MIN_SECS = 10;
let mixCoach = null; // { state, at, last, heard: Map(ch → { power, n, secs }), plan }
// What a channel is for, from its icon and name.
function channelKind(ch) {
  const name = displayName(ch), icon = look(ch).icon;
  if (isHw(ch) && /mic|mikro|micro/i.test(name)) return "mic";
  if (/discord|chat|voice|team ?speak|teams|call/i.test(name)) return "chat";
  if (/game|spiel|jeu|juego|jogo|ゲーム/i.test(name)) return "game";
  if (/music|musik|musique|música|spotify|音楽/i.test(name)) return "music";
  if (/browser|chrome|firefox|web/i.test(name)) return "browser";
  // The name says nothing: its icon might.
  return { mic: isHw(ch) ? "mic" : "", chat: "chat", phone: "chat", game: "game", music: "music", browser: "browser" }[icon] || "";
}
const mixRole = (ch) => (settings.mixRoles || {})[ch.prefix] || { chat: "voice", mic: "voice", game: "game", music: "music" }[channelKind(ch)] || "other";
const mixCoachInputs = () => strips().filter((c) => c.data && !look(c).hidden && (!isHw(c) || c.data.device));
// heard: [{ role, level (dB at the source, before its fader), gain }] → a new gain for each, or null.
function planMix(heard) {
  const known = heard.filter((h) => MIX_ROLES[h.role][1] != null);
  // Measured from the loudest voice; without one, from whatever there is, so it stays about as loud.
  for (const role of ["voice", "game", "other", "music"]) {
    const from = known.filter((h) => h.role === role);
    if (!from.length) continue;
    const anchor = Math.max(...from.map((h) => h.level + h.gain)) - MIX_ROLES[role][1];
    return heard.map((h) => (MIX_ROLES[h.role][1] == null ? null : Math.round(Math.max(-40, Math.min(6, anchor + MIX_ROLES[h.role][1] - h.level)) * 2) / 2));
  }
  return heard.map(() => null);
}
function mixCoachLevels(lv) {
  if (mixCoach?.state !== "listening") return;
  const now = performance.now(), dt = Math.min(0.5, (now - mixCoach.last) / 1000);
  mixCoach.last = now;
  for (const ch of mixCoachInputs()) {
    const pair = (lv.inputs || [])[ch.i];
    // Muted, or the fader all the way down: it isn't part of what you hear. While talk-over
    // ducking holds it down, it plays lower than its fader says, so that isn't its level.
    if (!pair || ch.data.mute || ch.data.ducked || ch.data.gain <= MIN_DB) continue;
    const level = Math.max(pair[0], pair[1]) - ch.data.gain;
    if (level < -50) continue; // silence, or only noise
    const h = mixCoach.heard.get(ch) || { power: 0, secs: 0 };
    h.power += Math.pow(10, level / 10) * dt; h.secs += dt;
    mixCoach.heard.set(ch, h);
  }
}
const mixHeard = () => mixCoachInputs().filter((c) => (mixCoach.heard.get(c)?.secs || 0) >= 2);
function paintMixCoach() {
  const c = mixCoach, state = c?.state || "ready";
  $("#mixCoachStart").hidden = state !== "ready" && state !== "nothing";
  $("#mixCoachStop").hidden = state !== "listening";
  $("#mixCoachTry").hidden = state !== "done";
  $("#mixCoachAgain").hidden = state !== "done";
  $("#mixCoachKeep").hidden = $("#mixCoachBack").hidden = state !== "trying";
  $("#mixCoachBar").hidden = state !== "listening";
  const secs = c ? (performance.now() - c.at) / 1000 : 0, left = Math.max(0, Math.ceil(MIX_SECS - secs));
  if (state === "listening") {
    $("#mixCoachFill").style.transform = `scaleX(${Math.min(1, secs / MIX_SECS).toFixed(3)})`;
    $("#mixCoachStop").disabled = secs < MIX_MIN_SECS;
  }
  $("#mixCoachStatus").textContent = state === "listening" ? `Listening, ${left} seconds left. Play, talk and have music on as usual.`
    : state === "done" ? "These levels keep voices clear. Nothing has changed yet."
    : state === "trying" ? "You're hearing the new levels now."
    : state === "nothing" ? "Nothing was playing long enough to measure. Have your game, music and chat going, then try again."
    : "Play as you usually do for a minute, with your game, music and voice chat going. Leave this window open behind the game.";
  const list = $("#mixCoachList");
  const key = JSON.stringify([state === "listening" ? "ready" : state, mixCoachInputs().map((ch) => [ch.key, displayName(ch), mixRole(ch)]), c?.plan?.map((p) => p.after)]);
  if (list.dataset.built !== key) {
    list.dataset.built = key;
    list.replaceChildren(...mixCoachInputs().map((ch) => {
      const li = document.createElement("li");
      const name = Object.assign(document.createElement("span"), { className: "mc-name", textContent: displayName(ch) });
      name.dataset.noI18n = "";
      li.append(name);
      if (state === "ready" || state === "listening" || state === "nothing") {
        const pick = document.createElement("select");
        pick.setAttribute("aria-label", `What ${displayName(ch)} is`);
        for (const [v, [label]] of Object.entries(MIX_ROLES)) { const o = new Option(label, v); o.dataset.i18n = ""; pick.append(o); }
        pick.value = mixRole(ch);
        pick.addEventListener("change", () => { settings.mixRoles = { ...(settings.mixRoles || {}), [ch.prefix]: pick.value }; if (LM().on) LM().roles = liveMixRoles(); saveSettings(); });
        li.append(pick, Object.assign(document.createElement("span"), { className: "mc-heard" }));
        li.lastChild.dataset.key = ch.key;
        return li;
      }
      const p = c.plan.find((x) => x.ch === ch);
      li.append(Object.assign(document.createElement("span"), { className: "mc-change", textContent: !p ? "Not heard, stays as it is" : p.after === null || Math.abs(p.after - p.before) < 0.5 ? "Fine as it is" : `${fmtDb(p.before)} → ${fmtDb(p.after)} dB` }));
      return li;
    }));
  }
  for (const s of list.querySelectorAll(".mc-heard")) {
    const ch = chans.find((x) => x.key === s.dataset.key), heard = state === "listening" && (c.heard.get(ch)?.secs || 0) >= 2;
    const live = state !== "listening" && liveMixNow?.on ? liveMixNow.channels[ch.prefix] : null;
    const text = live ? (!live.heard ? "Waiting…" : Math.abs(live.by) < 0.1 ? "In balance" : `${live.by > 0 ? "+" : "−"}${Math.abs(live.by).toFixed(1)} dB`) : heard ? "Heard" : state === "listening" ? "Waiting…" : "";
    if (s.textContent !== text) s.textContent = text;
    s.classList.toggle("on", heard || !!live?.moving);
  }
}
let mixCoachTimer = 0;
function startMixCoach() {
  if (!connected || oneMixOnly()) return;
  mixCoach = { state: "listening", at: performance.now(), last: performance.now(), heard: new Map(), plan: null };
  clearInterval(mixCoachTimer);
  mixCoachTimer = setInterval(() => { if (performance.now() - mixCoach.at >= MIX_SECS * 1000) finishMixCoach(); else paintMixCoach(); }, 500);
  paintMixCoach();
}
function finishMixCoach() {
  clearInterval(mixCoachTimer);
  const list = mixHeard();
  const plan = planMix(list.map((ch) => { const h = mixCoach.heard.get(ch); return { role: mixRole(ch), level: 10 * Math.log10(h.power / h.secs), gain: ch.data.gain }; }));
  mixCoach.plan = list.map((ch, i) => ({ ch, before: ch.data.gain, after: plan[i] }));
  mixCoach.state = list.length ? "done" : "nothing";
  paintMixCoach();
}
function tryMixCoach() {
  if (oneMixOnly()) return;
  const changes = mixCoach.plan.filter((p) => p.after !== null && Math.abs(p.after - p.ch.gain) >= 0.5).map(({ ch, after }) => ({ ch, param: "Gain", before: ch.gain, after, scope: -1 }));
  if (!changes.length) { toast("Your mix is already balanced"); return mixCoachDlg.close(); }
  recordMixerChange(changes);
  mixCoach.step = mixerUndo.at(-1);
  for (const { ch, after } of changes) if (fadesOn()) writeGlide(ch, after); else writeGain(ch, after);
  mixCoach.state = "trying";
  paintMixCoach();
}
async function undoMixCoach() {
  // Only if it's still the latest change: anything after it was the user's.
  if (mixerUndo.at(-1) === mixCoach.step) await stepMixer(false, true); else toast("The mixer has changed since that action");
  if (!mixCoach) return; // closed meanwhile
  mixCoach.state = "done";
  paintMixCoach();
}
function openMixCoach() {
  if (!connected) return;
  mixCoach = null;
  $("#mixCoachList").dataset.built = "";
  if (!mixCoachDlg.open) mixCoachDlg.showModal();
  syncLiveMix();
  paintMixCoach();
  pollLiveMix();
}

/* ---------- live balance (livemix.rs) ---------- */
const LM = () => (settings.liveMix = Object.assign({}, DEFAULT_SETTINGS.liveMix, settings.liveMix));
let liveMixNow = null, liveMixTimer = 0;
const liveMixRoles = () => Object.fromEntries(mixCoachInputs().map((ch) => [ch.prefix, mixRole(ch)]));
function syncLiveMix() {
  const l = LM();
  $("#liveMixOn").checked = !!l.on;
  $("#liveMixOpts").hidden = !l.on;
  $("#liveMixLimit").value = String([3, 6, 9].find((n) => l.limit <= n) || 9);
  $("#liveMixPill").hidden = SIDE || !l.on;
}
async function pollLiveMix() {
  clearTimeout(liveMixTimer);
  if (!mixCoachDlg.open) return;
  liveMixNow = LM().on ? await engine.liveMixStatus().catch(() => null) : null;
  if (!mixCoachDlg.open) return;
  paintMixCoach();
  liveMixTimer = setTimeout(pollLiveMix, 600);
}
$("#liveMixOn").addEventListener("change", (e) => {
  Object.assign(LM(), { on: e.target.checked, roles: liveMixRoles() });
  saveSettings(); syncLiveMix(); setTimeout(pollLiveMix, 250);
});
$("#liveMixLimit").addEventListener("change", (e) => { LM().limit = +e.target.value; saveSettings(); });
$("#liveMixPill").addEventListener("click", () => openMixCoach());
$("#mixCoachStart").addEventListener("click", startMixCoach);
$("#mixCoachAgain").addEventListener("click", startMixCoach);
$("#mixCoachStop").addEventListener("click", finishMixCoach);
$("#mixCoachTry").addEventListener("click", tryMixCoach);
$("#mixCoachBack").addEventListener("click", undoMixCoach);
$("#mixCoachKeep").addEventListener("click", () => { mixCoachDlg.close(); toast("Kept the new levels", { label: "Undo", run: () => stepMixer(false) }); });
mixCoachDlg.addEventListener("close", () => { clearInterval(mixCoachTimer); mixCoach = null; });
mixCoachDlg.addEventListener("click", (e) => { if (e.target === mixCoachDlg) mixCoachDlg.close(); });

/* ---------- a new app: where should it play? ---------- */
// The first time an app makes sound, a small card offers the channels apps can play through, with
// the likely one first. Apps already around when this arrives are taken as known.
const newAppCard = $("#newAppCard");
const APP_KINDS = [
  ["chat", /^(discord|discordcanary|discordptb|teamspeak|ts3client|teams|ms-teams|msteams|zoom|slack|telegram|skype|signal|whatsapp|mumble|guilded|element)/i],
  ["music", /^(spotify|itunes|applemusic|foobar2000|tidal|deezer|winamp|aimp|musicbee|amazon music|qobuz|cider|youtube music|plexamp|roon)/i],
  ["browser", /^(chrome|msedge(?!webview)|firefox|opera|brave|vivaldi|arc|zen|librewolf|waterfox|thorium)/i],
  ["game", /(-win64-shipping|-wingdk-shipping|-win32-shipping|_dx12|_vulkan)\.exe$|^(cs2|csgo|dota2|valorant|league of legends|fortniteclient|r5apex|overwatch|javaw|minecraft|rocketleague|gta5|eldenring|helldivers2|cyberpunk2077|bg3|destiny2|cod|robloxplayer|tslgame|rainbowsix|wow|genshinimpact|starfield|witcher3|warframe|deadlock|marvel)/i],
];
const appKind = (exe) => APP_KINDS.find(([, re]) => re.test(exe))?.[0] || "";
const asksNewApps = () => !SIDE && settings.askNewApps !== false;
let newApp = null;
const neverAsk = (exe) => !exe || exe === "system sounds" || /sleekmeeter|voicemeeter|vban|audiodg|svchost|shellexperiencehost|explorer|obs(64|32)?\.exe/i.test(exe);
function rememberApp(...exes) {
  settings.knownApps = [...new Set([...(settings.knownApps || []), ...exes])].slice(-400);
  saveSettings();
}
// Where the app plays now, if that's one of the channels.
const appChannelNow = (app) => {
  const at = app.activeEndpoints?.length ? app.activeEndpoints : app.endpoints || [];
  const id = typeof at[0] === "object" ? at[0]?.id : at[0];
  return channelForDevice(id || windowsDefault);
};
function suggestChannel(app, list) {
  const kind = appKind(app.exe), chat = settings.chatBalance || {};
  const by = (k) => list.find((c) => channelKind(c) === k);
  if (kind === "chat") return list.find((c) => c.prefix === chat.chat) || by("chat");
  if (kind === "game") return list.find((c) => c.prefix === chat.game) || by("game");
  return kind ? by(kind) : null;
}
// An app built on WebView2 says its own name a moment after its first sound. Until then it's
// listed as WebView2 itself, so that isn't asked about straight away.
const WEBVIEW_NAME_MS = 10000;
let webviewSince = 0, webviewTimer = 0;
function webviewStillUnnamed(seen) {
  if (!seen.some((a) => a.exe === WEBVIEW && a.active)) { webviewSince = 0; return true; }
  if (!webviewSince) {
    webviewSince = Date.now();
    clearTimeout(webviewTimer);
    webviewTimer = setTimeout(() => { if (webviewSince) pollTray(); }, WEBVIEW_NAME_MS + 200);
  }
  return Date.now() - webviewSince < WEBVIEW_NAME_MS;
}
function checkNewApps() {
  if (!asksNewApps() || !connected || settings.setupGuide === "pending" || !winDefCard.hidden) return;
  const seen = trayRunning.filter((a) => a.pids?.length && !neverAsk(a.exe));
  if (!Array.isArray(settings.knownApps)) return rememberApp(...seen.map((a) => a.exe));
  if (newApp && !seen.some((a) => a.exe === newApp.exe)) closeNewApp();
  const unnamed = webviewStillUnnamed(seen);
  if (newApp) return;
  const fresh = seen.find((a) => a.active && !(unnamed && a.exe === WEBVIEW) && !settings.knownApps.includes(a.exe) && !(a.exe in (settings.appRoutes || {})));
  if (!fresh) return;
  const list = strips().filter((c) => !look(c).hidden && deviceForChannel(c));
  if (list.length < 2) return;
  const best = suggestChannel(fresh, list), now = appChannelNow(fresh);
  // Already where it belongs: nothing to ask.
  if (best && best === now) return rememberApp(fresh.exe);
  newApp = { exe: fresh.exe, name: fresh.name || exeName(fresh.exe), pids: fresh.pids };
  const av = $("#newAppIcon");
  av.replaceChildren();
  fillAvatar(av, newApp.exe, newApp.name);
  $("#newAppText").textContent = `${newApp.name} is making sound for the first time. Where should it play?`;
  $("#newAppChannels").replaceChildren(...[...list].sort((a, b) => (b === best) - (a === best)).map((c) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: c === best ? "btn primary" : "btn", textContent: displayName(c) });
    b.dataset.noI18n = "";
    if (c === now) b.title = "Plays here now";
    b.addEventListener("click", async () => {
      const app = newApp;
      closeNewApp(true);
      await dropAppAssignment(app, c);
    });
    return b;
  }));
  newAppCard.hidden = false;
}
function closeNewApp(known = false) {
  if (known && newApp) rememberApp(newApp.exe);
  newApp = null;
  newAppCard.hidden = true;
}
$("#newAppLeave").addEventListener("click", () => { closeNewApp(true); setTimeout(checkNewApps, 300); });
$("#newAppNever").addEventListener("click", () => {
  settings.askNewApps = false;
  closeNewApp(true);
  toast("New apps won't be asked about. Settings → Mixer layout turns it back on", { label: "Undo", run: () => { settings.askNewApps = true; saveSettings(); } });
});
newAppCard.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closeNewApp(true); } });

/* ---------- the in-game mixer's settings ---------- */
$("#gameMixAdd").addEventListener("click", () => {
  settings.hotkeys = settings.hotkeys || [];
  const taken = settings.hotkeys.some((h) => h.keys === "Ctrl+Alt+G");
  settings.hotkeys.push({ keys: taken ? "" : "Ctrl+Alt+G", action: "gamemixer", target: "" });
  saveSettings();
  renderHotkeys();
  paintGameMix();
  const row = $("#hotkeyList").lastElementChild;
  row.scrollIntoView({ block: "nearest" });
  if (taken) $(".keys", row).click(); else $(".keys", row).focus();
});
$("#gameMixTry").addEventListener("click", () => engine.gameMixerTry().catch(fail));
$("#gameMixCards").addEventListener("change", (e) => { settings.gameMixCards = e.target.checked; saveSettings(); });
function paintGameMix() {
  $("#gameMixCards").checked = settings.gameMixCards !== false;
  const h = (settings.hotkeys || []).find((x) => x.action === "gamemixer" && x.keys);
  $("#gameMixAdd").hidden = !!h;
  $("#gameMixKeys").textContent = h ? `Hold ${keysText(h.keys)} to show it.` : "";
  $("#gameMixKeys").hidden = !h;
}
