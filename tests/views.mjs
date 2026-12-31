// Every view of the mixer window, for the tests that visit them all (ui-contrast.mjs, ui-languages.mjs).
// These functions are sent to the page as text, so they can only use what the page has.

// The views: each opens something and names the part to check; long ones are scrolled through.
export async function open(view) {
  const sleep = ms => new Promise(ok => setTimeout(ok, ms));
  // As written, not as shown: some themes show labels in capitals.
  const txt = (e) => (e.textContent || '').trim();
  const bar = (n) => [...document.querySelectorAll('.bar button')].find((b) => (b.getAttribute('aria-label') || b.title || txt(b)).startsWith(n));
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.body.click();
  if (trayChipMenu.matches(':popover-open')) trayChipMenu.hidePopover();
  if (settings.appTray) { settings.appTray = false; applyTray(); }
  if (document.body.classList.contains('is-mini')) bar('Full mixer')?.click();
  await sleep(60);
  const within = (p, ms = 900) => Promise.race([Promise.resolve().then(p).catch(() => {}), sleep(ms)]);
  const [kind, arg] = view.split(':');
  if (kind === 'mixer') return 'body';
  if (kind === 'mini') { bar('Mini mode')?.click(); await sleep(150); return 'body'; }
  // The apps tray, with an app's channels or the saved apps open over it.
  if (kind === 'tray') {
    settings.appTray = true; applyTray();
    if (!settings.appRoutes?.['notepad.exe']) await saveAssignment('notepad.exe', virtualStrips()[0]);
    await pollTray(); await sleep(150);
    if (arg === 'apps') return '#appTray';
    (arg === 'saved' ? traySaved : document.querySelector('.app-chip[data-exe="spotify.exe"]')).click();
    await sleep(100);
    return '#trayChipMenu';
  }
  if (kind === 'menu') {
    const go = { about: () => document.querySelector('button.brand').click(), more: () => bar('More actions')?.click(), apps: () => bar('App volumes')?.click(), outputs: () => bar('Switch between saved output')?.click(), scenes: () => bar('Scenes')?.click(), stream: () => bar('Stream')?.click() };
    go[arg](); await sleep(150);
    const m = [...document.querySelectorAll('.menu, [popover], .about-pop')].find((e) => e.getBoundingClientRect().height > 10 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && !e.hidden);
    if (!m) return null;
    m.id ||= 'contrast-' + arg;
    return '#' + m.id;
  }
  if (kind === 'settings') {
    openSettings(); await sleep(100);
    const section = [...document.querySelectorAll('.settings-nav .btn')].find((b) => txt(b) === arg);
    if (!section) throw new Error(`Settings has no section called ${arg}`);
    section.click();
    document.querySelectorAll('#settingsDlg details').forEach((x) => { x.open = true; });
    await sleep(150);
    return '#settingsDlg';
  }
  if (kind === 'dialog') {
    const d = document.getElementById(arg);
    const how = {
      quickDlg: () => openQuickActions(), audioEventsDlg: () => openAudioEvents(), micTuneDlg: () => openMicTune(), mixViewDlg: () => mixViewBtn.click(),
      mixMonitorDlg: () => openMonitor(), balanceDlg: () => openBalance(), outBalDlg: () => openOutBal(), obsAudioDlg: () => openObsAudio(), outputsDlg: () => document.querySelector('#settingsContent [data-tool="outputs"]').click(),
      healthDlg: () => document.querySelector('#settingsContent [data-tool="health"]').click(), perfDlg: () => openPerf(), crackleDlg: () => openCrackle(), driversDlg: () => openDrivers(), winDevsDlg: () => openWinDevs(),
      coachDlg: () => openCoach(), goLiveDlg: () => document.getElementById('goLiveBtn').click(), setupDlg: () => openSetup(), optDlg: () => openOptions(), hearDlg: () => openHear(),
      eqDlg: () => openEq(), shareDlg: () => openShare(), patchDlg: () => openPatch(), obsDlg: () => openObsControls(),
      soundEditDlg: () => openSoundEditor({ name: 'Airhorn', path: 'C:\\Sounds\\airhorn.wav' }), replayDlg: async () => { RP().on = true; await saveNow(); return openReplay(); }, voiceDlg: () => openVoice(), chainDlg: () => openChain(), historyDlg: () => openHistory(), appsDlg: () => openAppVolumes(), recDlg: () => document.getElementById('recBtn').click(),
      whatsNewDlg: () => document.getElementById('whatsNewBtn').click(), spectrumDlg: () => openSpectrum(), vbanDlg: () => openVban(), templatesDlg: () => openTemplates(),
      viewsDlg: () => { if (!settings.mixerViews?.length) saveView('Gaming'); openViews(); }, mixCoachDlg: () => { openMixCoach(); startMixCoach(); },
      mixHistoryDlg: async () => { setToggles([[chans[2], 'Mute', !chans[2].data.mute]]); await sleep(150); openMixHistory(); },
      studioDlg: () => openStudio(), overlayDlg: () => openOverlayDesigner(), mapDlg: () => openSignalMap(), soundRecDlg: () => openSoundRecorder(),
      recapDlg: async () => { await openRecap(); recapGo(1); },
      showDlg: async () => { if (!showCues().length) $('#showStarter').click(); openShow(); await showGo('next'); document.querySelector('.cue .cue-head .btn').click(); },
      sleepDlg: () => openSleep(), reportDlg: () => openReports(), delayDlg: async () => { openDelay(); document.getElementById('delayGo').click(); await sleep(850); },
    }[arg];
    if (how) await within(how);
    await sleep(250);
    document.querySelectorAll('dialog[open]').forEach((x) => { if (x !== d) x.close(); });
    if (!d.open) d.showModal();
    d.querySelectorAll('details').forEach((x) => { x.open = true; });
    await sleep(120);
    return '#' + arg;
  }
  return null;
}

// The views there are, read from a loaded page through `run`.
export async function allViews(run) {
  const sections = await run(`[...document.querySelectorAll('.settings-nav .btn')].map(b => b.textContent.trim())`);
  const dialogs = await run(`[...document.querySelectorAll('dialog')].map(d => d.id).filter(id => id && id !== 'settingsDlg')`);
  return { sections, dialogs, views: ['mixer', 'mini', 'tray:apps', 'tray:app', 'tray:saved', ...['about', 'more', 'apps', 'outputs', 'scenes', 'stream'].map((m) => 'menu:' + m), ...sections.map((s) => 'settings:' + s), ...dialogs.map((d) => 'dialog:' + d)] };
}
