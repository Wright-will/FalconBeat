import { audioEngine } from "./audio";
import { getUserDelayMs, setUserDelayMs } from "./engine";

/**
 * One-tap output choices. Bluetooth adds codec + A2DP buffering the browser
 * won't report (iOS Safari says ~10ms even on AirPods), so each profile
 * advances playback (−ms) by a fixed guess.
 *
 * The guesses sit at the LOW end of typical Bluetooth delay (≈150–300ms):
 * audio trailing the lights a little reads as natural (sound travels
 * slower than light), audio leading them reads as broken. Under-compensate.
 */
export type OutputProfileId = "speaker" | "earbuds" | "btspeaker" | "car";

export interface OutputProfile {
  id: OutputProfileId;
  label: string;
  short: string;
  ms: number;
}

export const OUTPUT_PROFILES: OutputProfile[] = [
  { id: "speaker", label: "Phone speaker / wired", short: "Phone", ms: 0 },
  { id: "earbuds", label: "Bluetooth earbuds / AirPods", short: "Earbuds", ms: -150 },
  { id: "btspeaker", label: "Bluetooth speaker", short: "BT speaker", ms: -150 },
  { id: "car", label: "Car Bluetooth", short: "Car BT", ms: -200 },
];

const PROFILE_KEY = "falconbeat.outputProfile";

const isProfileId = (v: unknown): v is OutputProfileId =>
  OUTPUT_PROFILES.some((p) => p.id === v);

/** The listener's last explicit choice; null = never asked yet. */
export function getChosenProfileId(): OutputProfileId | null {
  try {
    const v = localStorage.getItem(PROFILE_KEY);
    return isProfileId(v) ? v : null;
  } catch {
    return null;
  }
}

/** Pick a profile: remembers the choice and applies its offset live. */
export function chooseOutputProfile(id: OutputProfileId): void {
  const p = OUTPUT_PROFILES.find((x) => x.id === id);
  if (!p) return;
  try {
    localStorage.setItem(PROFILE_KEY, id);
  } catch {}
  setUserDelayMs(p.ms);
}

/**
 * Remember that the listener dismissed the chooser without picking, so it
 * doesn't pop open on every join. Keeps whatever offset is set.
 */
export function acknowledgeOutputChoice(): void {
  if (getChosenProfileId()) return;
  try {
    localStorage.setItem(PROFILE_KEY, "speaker");
  } catch {}
}

/**
 * The profile matching the current offset, preferring the stored choice when
 * two profiles share a value. null = a custom (nudged) offset.
 */
export function currentProfile(ms = getUserDelayMs()): OutputProfile | null {
  const chosen = getChosenProfileId();
  const matches = OUTPUT_PROFILES.filter((p) => p.ms === ms);
  return matches.find((p) => p.id === chosen) ?? matches[0] ?? null;
}

/** Short label for the current output, e.g. "Phone", "Car BT", "−175 ms". */
export function currentOutputLabel(ms = getUserDelayMs()): string {
  const p = currentProfile(ms);
  if (p) return p.short;
  return `${ms < 0 ? "−" : "+"}${Math.abs(ms)} ms`;
}

/**
 * Android Chrome can report real Bluetooth latency through outputLatency
 * (the engine distrusts anything ≥100ms for compensation, since some
 * devices report nonsense). We only use a high reading as a hint to point
 * the listener at the Bluetooth choices — never as an applied value.
 * Unverified on real Android hardware; iOS always reads ~10ms.
 */
export function outputLooksLikeBluetooth(): boolean {
  return audioEngine.getRawOutputLatencyMs() >= 100;
}
