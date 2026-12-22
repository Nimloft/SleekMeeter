// Ends a test's headless Edge and deletes its browser profile (about 50 MB each, so they add up).
// Screenshots next to the profile stay; the run's folder goes too when nothing else is in it.
import { execFileSync } from 'node:child_process';
import { rm, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function endEdge(edge, profile, ownFolder = true) {
  // Edge's helper processes hold files in the profile, so end the whole tree.
  try { execFileSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already closed */ }
  try {
    await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
    if (ownFolder) await rmdir(dirname(profile)).catch(() => {});
  } catch (e) { console.warn(`Couldn't delete the test browser's profile ${profile}: ${e.message}`); }
}
