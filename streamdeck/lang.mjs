// The Stream Deck plugin's languages. The words live in the plugin's own de.json, fr.json,
// es.json and ja.json, in Elgato's format: the actions' names and tooltips, and everything on
// the keys and in the settings panel under "Localization" (# stands for a number on a key).
// This makes the two files the settings panel loads from them. package.ps1 runs it.
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), plugin = join(here, 'com.nimloft.sleekmeeter.sdPlugin');
const NAMES = { de: 'Deutsch', fr: 'Français', es: 'Español', ja: '日本語' };
let out = '/* Made by streamdeck/lang.mjs from ../de.json and the others. */\n';
for (const [code, name] of Object.entries(NAMES)) {
  const words = JSON.parse(readFileSync(join(plugin, `${code}.json`), 'utf8')).Localization;
  out += `SleekI18n.add(${JSON.stringify(code)}, ${JSON.stringify(name)}, ${JSON.stringify(words)});\n`;
}
writeFileSync(join(plugin, 'ui', 'lang.js'), out);
copyFileSync(join(here, '..', 'src', 'i18n.js'), join(plugin, 'ui', 'i18n.js'));
