/* Sleekmeeter mixer UI, part 19a: The theme studio: making, changing and sharing your own themes.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others.
   theme-maker.js turns the choices into colours; the mixer behind the studio is the preview. */
"use strict";

const studioDlg = $("#studioDlg");
const MAX_THEMES = 40;
const customThemes = () => SleekLooks.list(settings.customThemes);
const customTheme = (id) => customThemes().find((l) => l.id === id) || null;
// The look being worked on, and what to go back to on Cancel.
let studioLook = null, studioNew = false, studioBack = false;

const STUDIO_COLOURS = [["bg", "Background"], ["card", "Channels"], ["accent", "Accent"], ["accent2", "Second accent"], ["mute", "Mute"]];
const STUDIO_PICKS = [["cap", "Fader"], ["meter", "Meter"], ["lights", "Meter colours"], ["surface", "Finish"], ["back", "Background pattern"], ["font", "Lettering"], ["colours", "Channel colours"]];

function studioPaint() {
  if (!studioLook) return;
  applyTheme();
  for (const [k] of STUDIO_COLOURS) $(`#studio-${k}`).value = studioLook[k];
  for (const [k] of STUDIO_PICKS) studioDlg.querySelectorAll(`[data-pick="${k}"]`).forEach((b) => { const on = b.dataset.value === studioLook[k]; b.setAttribute("aria-checked", String(on)); b.setAttribute("aria-pressed", String(on)); b.tabIndex = on ? 0 : -1; });
  $("#studioCorners").value = studioLook.corners;
  $("#studioCornersOut").textContent = studioLook.corners + " px";
  $("#studioGlow").checked = studioLook.glow;
  $("#studioDelete").hidden = studioNew;
}
function studioSet(key, value) {
  studioLook = SleekLooks.clean({ ...studioLook, [key]: value });
  studioPaint();
}
function buildStudio() {
  const colours = $("#studioColours"), picks = $("#studioPicks");
  if (colours.childElementCount) return;
  for (const [k, text] of STUDIO_COLOURS) {
    const l = document.createElement("label"), i = document.createElement("input"), s = document.createElement("span");
    i.type = "color"; i.id = `studio-${k}`; s.textContent = text;
    i.addEventListener("input", () => studioSet(k, i.value));
    l.append(i, s); colours.append(l);
  }
  for (const [k, text] of STUDIO_PICKS) {
    const h = document.createElement("h4"), row = document.createElement("div");
    h.textContent = text; h.id = `studio-h-${k}`;
    row.className = "studio-picks"; row.setAttribute("role", "radiogroup"); row.setAttribute("aria-labelledby", h.id);
    for (const [v, name] of SleekLooks.CHOICES[k]) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn"; b.textContent = name; b.dataset.pick = k; b.dataset.value = v;
      b.setAttribute("role", "radio");
      b.addEventListener("click", () => studioSet(k, v));
      row.append(b);
    }
    row.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const all = [...row.children], next = all[(all.indexOf(document.activeElement) + step + all.length) % all.length];
      next.focus(); next.click();
    });
    picks.append(h, row);
  }
  const from = $("#studioFrom");
  for (const [id, name] of THEMES) from.add(new Option(name, id));
  from.addEventListener("change", () => {
    if (!from.value) return;
    studioLook = SleekLooks.clean({ ...SleekLooks.bundled(from.value), id: studioLook.id, name: $("#studioName").value });
    studioPaint();
  });
}
/** Opens the studio on one of your themes, or on a new one that begins as the theme in use. */
function openStudio(id = "") {
  buildStudio();
  const was = currentTheme(), old = id && customTheme(id);
  if (!old && customThemes().length >= MAX_THEMES) { toast(`You can keep up to ${MAX_THEMES} themes of your own. Delete one first.`); return; }
  studioNew = !old; studioBack = settingsDlg.open;
  studioLook = old || SleekLooks.clean({ ...(customTheme(was) || SleekLooks.bundled(was)), id: SleekLooks.newId(), name: SleekI18n.t("My theme") });
  $("#studioName").value = studioLook.name;
  $("#studioFrom").value = "";
  $("#studioTitle").textContent = studioNew ? "Make a theme" : "Change your theme";
  if (settingsDlg.open) settingsDlg.close();
  studioDlg.showModal();
  studioDlg.querySelector(".studio-body").scrollTop = 0;
  studioPaint();
}
function keepLook(look) {
  const all = customThemes().filter((l) => l.id !== look.id), at = customThemes().findIndex((l) => l.id === look.id);
  all.splice(at < 0 ? all.length : at, 0, look);
  settings.customThemes = all;
}
$("#studioSave").addEventListener("click", () => {
  studioLook = SleekLooks.clean({ ...studioLook, name: $("#studioName").value });
  keepLook(studioLook);
  settings.theme = studioLook.id;
  settings.oled = false; // older versions read this
  saveSettings();
  studioDlg.close();
});
$("#studioDelete").addEventListener("click", () => {
  const b = $("#studioDelete");
  if (!b.dataset.sure) {
    b.dataset.sure = "1"; b.textContent = "Delete it?";
    setTimeout(() => { delete b.dataset.sure; b.textContent = "Delete"; }, 4000);
    return;
  }
  const gone = studioLook;
  settings.customThemes = customThemes().filter((l) => l.id !== gone.id);
  if (settings.theme === gone.id) settings.theme = "graphite";
  saveSettings();
  studioDlg.close();
  toast("Theme deleted", { label: "Undo", run: () => { keepLook(gone); settings.theme = gone.id; saveSettings(); applyTheme(); renderThemes(); } });
});
$("#studioSurprise").addEventListener("click", () => {
  studioLook = SleekLooks.clean({ ...SleekLooks.surprise(), id: studioLook.id });
  $("#studioFrom").value = "";
  studioPaint();
});
$("#studioCorners").addEventListener("input", (e) => studioSet("corners", +e.target.value));
$("#studioGlow").addEventListener("change", (e) => studioSet("glow", e.target.checked));
studioDlg.addEventListener("close", () => {
  studioLook = null;
  applyTheme();
  if (studioBack) openSettings("appearance");
  renderThemes();
});

/* ---------- sharing ---------- */
$("#studioShare").addEventListener("click", async () => {
  const look = SleekLooks.clean({ ...studioLook, name: $("#studioName").value });
  try { if (await engine.themeSave({ kind: "sleekmeeter-theme", v: 1, theme: look })) toast("Theme saved as a file"); } catch (e) { fail(e); }
});
async function openThemeFile() {
  try {
    const file = await engine.themeOpen();
    if (!file) return;
    if (customThemes().length >= MAX_THEMES) { toast(`You can keep up to ${MAX_THEMES} themes of your own. Delete one first.`); return; }
    const look = SleekLooks.clean(file.theme);
    if (!look) { toast("That isn’t a Sleekmeeter theme"); return; }
    look.id = SleekLooks.newId(); // Never replaces one you have.
    keepLook(look);
    settings.theme = look.id; settings.oled = false;
    themesOpen = true;
    saveSettings(); applyTheme(); renderThemes();
    toast("Theme added");
  } catch (e) { fail(e); }
}
$("#themeMake").addEventListener("click", () => openStudio());
$("#themeEdit").addEventListener("click", () => openStudio(currentTheme()));
$("#themeOpenFile").addEventListener("click", openThemeFile);
