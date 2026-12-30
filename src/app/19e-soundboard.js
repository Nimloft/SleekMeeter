/* Sleekmeeter mixer UI, part 19e: New soundboard buttons from your mic or an instant replay, and
   what a button looks like: its colour, an emoji or a picture.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- recording a sound (replay.rs) ---------- */
const soundRecDlg = $("#soundRecDlg"), soundRecGo = $("#soundRecGo"), soundRecIn = $("#soundRecIn");
let soundRecOn = false, soundRecTimer = 0;
async function openSoundRecorder() {
  let list = [];
  try { list = await engine.soundRecordDevices(); } catch (e) { return fail(e); }
  const mine = (chans.find((c) => c.prefix === "Strip[0]")?.data?.device || "").toLowerCase(), keep = SB().recordFrom || soundRecIn.value;
  soundRecIn.replaceChildren(...list.map((d) => { const o = new Option(d, d); o.dataset.noI18n = ""; return o; }));
  soundRecIn.value = list.includes(keep) ? keep : list.find((d) => mine && (d.toLowerCase().includes(mine) || mine.includes(d.toLowerCase()))) || list.find((d) => !/voicemeeter/i.test(d)) || list[0] || "";
  soundRecGo.disabled = !list.length;
  paintSoundRec(0, 0, list.length ? "" : "Windows has no recording devices");
  if (!soundRecDlg.open) soundRecDlg.showModal();
}
function paintSoundRec(secs, peak, note) {
  soundRecGo.classList.toggle("on", soundRecOn);
  soundRecGo.setAttribute("aria-pressed", String(soundRecOn));
  $("#soundRecLabel").textContent = soundRecOn ? "Stop" : "Record";
  $("#soundRecTime").textContent = fmtClip(secs);
  $("#soundRecLevel").style.transform = `scaleX(${Math.min(1, dbToPos(peak > 0 ? 20 * Math.log10(peak) : -200) / 0.84).toFixed(3)})`;
  soundRecIn.disabled = soundRecOn;
  if (note !== undefined) $("#soundRecNote").textContent = note;
}
async function startSoundRec() {
  soundRecGo.disabled = true;
  try {
    await engine.soundRecord(soundRecIn.value);
    if (!soundRecDlg.open) { engine.soundRecordStop(false).catch(() => {}); return; }
    soundRecOn = true;
    paintSoundRec(0, 0, "Recording. Up to a minute.");
    pollSoundRec();
  } catch (e) { paintSoundRec(0, 0, String(e?.message || e)); } finally { soundRecGo.disabled = false; }
}
async function pollSoundRec() {
  clearTimeout(soundRecTimer);
  if (!soundRecOn) return;
  const st = await engine.soundRecordStatus().catch(() => null);
  if (!soundRecOn || !st) return;
  paintSoundRec(st.secs, st.peak);
  if (st.full || st.lost) return stopSoundRec();
  soundRecTimer = setTimeout(pollSoundRec, 70);
}
async function stopSoundRec() {
  soundRecOn = false;
  clearTimeout(soundRecTimer);
  try {
    const take = await engine.soundRecordStop(true);
    paintSoundRec(0, 0, "");
    soundRecDlg.close();
    openTake(take, true);
  } catch (e) { paintSoundRec(0, 0, String(e?.message || e)); }
}
soundRecGo.addEventListener("click", () => (soundRecOn ? stopSoundRec() : startSoundRec()));
soundRecIn.addEventListener("change", () => { SB().recordFrom = soundRecIn.value; saveSettings(); });
soundRecDlg.addEventListener("click", (e) => { if (e.target === soundRecDlg) soundRecDlg.close(); });
soundRecDlg.addEventListener("close", () => { if (!soundRecOn) return; soundRecOn = false; clearTimeout(soundRecTimer); engine.soundRecordStop(false).catch(() => {}); });
$("#soundRecord").addEventListener("click", openSoundRecorder);

/* ---------- from a recording or a replay to a button ---------- */
$("#soundFromReplay").addEventListener("click", () => {
  if (RP().on) return openReplay();
  toast("Turn on Instant replay first: it keeps the last seconds of your stream", { label: "Turn it on", run: () => { RP().on = true; saveSettings(); syncReplay(); toast("Instant replay is on. Come back once something good has happened."); } });
});
const freeSoundName = (base) => {
  const list = SB().sounds || [];
  let name = base, n = 2;
  while (list.some((s) => s.name.toLowerCase() === name.toLowerCase())) name = `${base} ${n++}`;
  return name;
};
$("#replayToSound").addEventListener("click", async () => {
  const name = freeSoundName(($("#replayName").value.trim().replace(/\s+/g, " ") || SleekI18n.t(takeRecorded ? "My sound" : "Replay")).slice(0, 26));
  try {
    const path = await engine.heldToSound(name, replayWave.from, replayWave.to);
    const list = SB().sounds || (SB().sounds = []), s = Object.assign({ name, path, volume: 100 }, soundTab ? { tab: soundTab } : {});
    list.push(s);
    await saveNow();
    replayDlg.close();
    renderSounds();
    toast(`“${name}” is on the soundboard`, { label: "Give it a look…", run: () => openSoundEditor(s) });
  } catch (e) { fail(e); }
});

/* ---------- what a button looks like ---------- */
const SOUND_EMOJI = ["🎉", "😂", "👏", "🔥", "💀", "🚨", "📣", "🥁", "🎺", "🐸", "👻", "💥", "🦆", "❤️", "🏆", "😱"];
const soundPics = new Map(); // id → data address
let soundPicsAsked = new Set();
async function loadSoundPics() {
  const want = [...new Set((SB().sounds || []).map((s) => s.pic).filter((id) => id && !soundPics.has(id) && !soundPicsAsked.has(id)))];
  if (!want.length) return;
  for (const id of want) soundPicsAsked.add(id);
  const got = await engine.soundPictures(want).catch(() => ({}));
  for (const [id, data] of Object.entries(got || {})) soundPics.set(id, data);
  if (Object.keys(got || {}).length) document.querySelectorAll(`[data-pic]`).forEach((el) => { if (soundPics.has(el.dataset.pic)) el.style.backgroundImage = `url("${soundPics.get(el.dataset.pic)}")`; });
}
// The picture or emoji over a button's name.
function soundFace(s) {
  if (!s.pic && !s.emoji) return null;
  const el = Object.assign(document.createElement("span"), { className: "sound-face" });
  el.setAttribute("aria-hidden", "true");
  if (s.pic) {
    el.classList.add("pic"); el.dataset.pic = s.pic;
    if (soundPics.has(s.pic)) el.style.backgroundImage = `url("${soundPics.get(s.pic)}")`; else loadSoundPics();
  } else el.textContent = s.emoji;
  return el;
}
const soundLook = $("#soundLook");
function paintSoundLook() {
  const s = soundNow, colors = $("#soundColors"), faces = $("#soundFaces");
  if (!colors.childElementCount) {
    const plain = Object.assign(document.createElement("button"), { type: "button", className: "swatch none", title: "Automatic" });
    plain.dataset.value = ""; plain.setAttribute("aria-label", "Automatic");
    colors.append(plain, ...Object.entries(COLORS).map(([key, label]) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "swatch", title: label });
      b.dataset.color = b.dataset.value = key; b.setAttribute("aria-label", label);
      return b;
    }));
    faces.append(...SOUND_EMOJI.map((e) => { const b = Object.assign(document.createElement("button"), { type: "button", className: "face", textContent: e }); b.dataset.face = e; b.setAttribute("aria-label", e); return b; }));
  }
  for (const b of colors.children) b.setAttribute("aria-pressed", String((s.color || "") === b.dataset.value));
  for (const b of faces.children) b.setAttribute("aria-pressed", String(!s.pic && s.emoji === b.dataset.face));
  $("#soundEmoji").value = s.pic ? "" : s.emoji || "";
  $("#soundFaceNone").hidden = !s.pic && !s.emoji;
  const tile = Object.assign(document.createElement("div"), { className: "sound-play" });
  tile.append(...[soundFace(s), Object.assign(document.createElement("span"), { className: "sound-label", textContent: s.name })].filter(Boolean));
  soundLook.replaceChildren(tile);
  if (s.color) soundLook.dataset.color = s.color; else delete soundLook.dataset.color;
}
function setSoundLook(change) {
  for (const [k, v] of Object.entries(change)) if (v) soundNow[k] = v; else delete soundNow[k];
  saveSettings(); paintSoundLook(); renderSounds();
}
$("#soundColors").addEventListener("click", (e) => { const b = e.target.closest(".swatch"); if (b) setSoundLook({ color: b.dataset.value }); });
$("#soundFaces").addEventListener("click", (e) => { const b = e.target.closest(".face"); if (b) setSoundLook({ emoji: b.dataset.face, pic: "" }); });
// One emoji, or a couple of letters: whatever is typed first.
const firstFace = (text) => { const all = [...new Intl.Segmenter().segment(text.trim())].map((x) => x.segment); return /\p{Extended_Pictographic}/u.test(all[0] || "") ? all[0] : all.slice(0, 3).join(""); };
$("#soundEmoji").addEventListener("change", (e) => setSoundLook({ emoji: firstFace(e.target.value), pic: "" }));
$("#soundFaceNone").addEventListener("click", () => setSoundLook({ emoji: "", pic: "" }));
// Pictures are shrunk to a square here, so a photo doesn't end up in the settings.
async function useSoundPicture(blob) {
  try {
    const img = await createImageBitmap(blob), side = Math.min(img.width, img.height), size = 128;
    const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
    c.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
    img.close();
    const data = c.toDataURL("image/webp", 0.85), id = await engine.soundPictureSave(data);
    soundPics.set(id, data);
    setSoundLook({ pic: id, emoji: "" });
  } catch (_) { toast("That picture can't be used"); }
}
$("#soundPicture").addEventListener("click", () => $("#soundPictureFile").click());
$("#soundPictureFile").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) useSoundPicture(f); });
soundEditDlg.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); useSoundPicture(f); } });
