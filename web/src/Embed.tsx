import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getUserDelayMs, setUserDelayMs, syncEngine, type EngineState } from "./sync/engine";
import {
  acknowledgeOutputChoice,
  chooseOutputProfile,
  currentOutputLabel,
  currentProfile,
  getChosenProfileId,
  OUTPUT_PROFILES,
  outputLooksLikeBluetooth,
  type OutputProfileId,
} from "./sync/output";
import { fetchNowPlaying, fetchTrackTags, isOnAir, type NowPlaying, type TrackTags } from "./show";

/**
 * Compact "tap to listen" bar for embedding in another page (the Remote
 * Falcon viewer page) via <iframe src="https://<host>/?embed=1">.
 *
 * The host page may carry two of these (top and bottom). Each iframe is its
 * own JS realm with its own engine, so they coordinate over a
 * BroadcastChannel (same origin + same top-level site → same storage
 * partition, so the channel connects them):
 *   - only one bar ever holds an audio session (the "owner"); a bar that
 *     starts listening announces a claim and any other owner leaves;
 *   - the owner broadcasts its state; other bars mirror it, and their
 *     stop / output controls are forwarded to the owner.
 */

const NOWPLAYING_POLL_MS = 5_000;
const OFFAIR_LEAVE_MS = 15_000;
const TIMING_STEP_MS = 25;
const CHANNEL = "falconbeat-embed";

interface BarState {
  listening: boolean;
  playing: boolean;
  title: string | null;
  status: string;
  ms: number;
}

type Msg =
  | ({ t: "state"; id: string } & BarState)
  | { t: "hello"; id: string }
  | { t: "claim"; id: string }
  | { t: "stop"; id: string }
  | { t: "offset"; id: string; ms: number; profile?: OutputProfileId };

const myId = Math.random().toString(36).slice(2);

function statusLine(s: EngineState): string {
  if (s.phase === "connecting") return "Connecting…";
  if (s.phase === "reconnecting") return "Reconnecting…";
  if (s.phase === "syncing") return "Syncing…";
  if (s.sourcesTotal > 0 && s.sourcesLoaded < s.sourcesTotal) return "Loading audio…";
  if (s.isPlaying) return "Live";
  return "Waiting for the next song";
}

const stemOf = (file: string): string => {
  const raw = file.split(/[\\/]/).pop()!;
  let stem = raw;
  try {
    stem = decodeURIComponent(raw);
  } catch {}
  return stem.replace(/\.[^.]+$/, "");
};

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
      <path d="M8 5.14v13.72c0 .8.87 1.3 1.56.88l11.2-6.86a1.03 1.03 0 0 0 0-1.76L9.56 4.26A1.03 1.03 0 0 0 8 5.14z" fill="currentColor" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
    </svg>
  );
}

function SpeakerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5L6 9H3v6h3l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  );
}

/** URL-param colour overrides (hex without '#', or "none" for bg). */
function themeFromUrl(): Record<string, string> {
  const q = new URLSearchParams(location.search);
  const hex = (v: string | null) => (v && /^[0-9a-f]{3,8}$/i.test(v) ? `#${v}` : null);
  const vars: Record<string, string> = {};
  const bg = q.get("bg");
  if (bg === "none") vars["--eb-bg"] = "transparent";
  else if (hex(bg)) vars["--eb-bg"] = hex(bg)!;
  if (hex(q.get("accent"))) vars["--eb-accent"] = hex(q.get("accent"))!;
  if (hex(q.get("text"))) vars["--eb-text"] = hex(q.get("text"))!;
  return vars;
}

export default function Embed() {
  const s = useSyncExternalStore(syncEngine.subscribe, syncEngine.getSnapshot);
  const [np, setNp] = useState<NowPlaying | null>(null);
  const [tags, setTags] = useState<TrackTags | null>(null);
  const [remote, setRemote] = useState<(BarState & { id: string }) | null>(null);
  const [panel, setPanel] = useState<null | "out" | "fine">(null);
  const [ms, setMs] = useState(getUserDelayMs());
  const chan = useRef<BroadcastChannel | null>(null);

  // ── Host-page integration: transparent page, theme vars ────────────
  useEffect(() => {
    document.documentElement.classList.add("fb-embed");
    for (const [k, v] of Object.entries(themeFromUrl())) {
      document.documentElement.style.setProperty(k, v);
    }
  }, []);

  // ── Now playing (on/off air + title) ───────────────────────────────
  useEffect(() => {
    let alive = true;
    const poll = () => fetchNowPlaying().then((n) => alive && setNp(n));
    void poll();
    const t = setInterval(poll, NOWPLAYING_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const onAir = isOnAir(np);
  const offAir = np !== null && !onAir;
  const trackFile = offAir ? null : (np?.filename ?? s.trackUrl);

  useEffect(() => {
    if (!trackFile) return setTags(null);
    let alive = true;
    void fetchTrackTags(trackFile).then((t) => alive && setTags(t));
    return () => {
      alive = false;
    };
  }, [trackFile]);

  const title = tags?.title ?? np?.title ?? (trackFile ? stemOf(trackFile) : null);

  // Off air for a while → drop the session, same as the full page.
  const offAirSince = useRef<number | null>(null);
  useEffect(() => {
    if (!offAir) {
      offAirSince.current = null;
      return;
    }
    offAirSince.current ??= Date.now();
    if (s.joined && Date.now() - offAirSince.current > OFFAIR_LEAVE_MS) syncEngine.leave();
  }, [offAir, np, s.joined]);

  // ── Cross-bar coordination ─────────────────────────────────────────
  const local: BarState = {
    listening: s.joined,
    playing: s.isPlaying,
    title,
    status: statusLine(s),
    ms,
  };
  const localRef = useRef(local);
  localRef.current = local;

  const post = (m: Msg) => {
    try {
      chan.current?.postMessage(m);
    } catch {}
  };

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel(CHANNEL);
    chan.current = c;
    c.onmessage = (e: MessageEvent<Msg>) => {
      const m = e.data;
      if (!m || m.id === myId) return;
      const iOwn = localRef.current.listening;
      switch (m.t) {
        case "state":
          setRemote(m.listening ? m : null);
          break;
        case "hello":
          if (iOwn) c.postMessage({ t: "state", id: myId, ...localRef.current } satisfies Msg);
          break;
        case "claim":
          if (iOwn) syncEngine.leave();
          break;
        case "stop":
          if (iOwn) syncEngine.leave();
          break;
        case "offset":
          if (!iOwn) break;
          if (m.profile) chooseOutputProfile(m.profile);
          else setUserDelayMs(m.ms);
          setMs(getUserDelayMs());
          break;
      }
    };
    c.postMessage({ t: "hello", id: myId } satisfies Msg);
    const bye = () => {
      if (localRef.current.listening) {
        c.postMessage({ t: "state", id: myId, ...localRef.current, listening: false } satisfies Msg);
      }
    };
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      c.close();
      chan.current = null;
    };
  }, []);

  // Owner: publish every change. Also publish the moment we stop owning, so
  // mirrors fall back to idle.
  const wasOwner = useRef(false);
  useEffect(() => {
    if (local.listening || wasOwner.current) post({ t: "state", id: myId, ...local });
    wasOwner.current = local.listening;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local.listening, local.playing, local.title, local.status, local.ms]);

  // ── Actions (work the same from the owner or a mirror) ─────────────
  const mirroring = !s.joined && remote !== null;
  const view: BarState = mirroring ? remote! : local;

  const listen = () => {
    setRemote(null);
    post({ t: "claim", id: myId });
    void syncEngine.join();
    if (!getChosenProfileId()) setPanel("out");
  };
  const stop = () => {
    setPanel(null);
    if (s.joined) syncEngine.leave();
    else post({ t: "stop", id: myId });
  };
  const pickProfile = (id: OutputProfileId) => {
    if (mirroring) {
      // The owner stores the choice (shared storage) and applies it live.
      const p = OUTPUT_PROFILES.find((x) => x.id === id)!;
      post({ t: "offset", id: myId, ms: p.ms, profile: id });
      setRemote((r) => (r ? { ...r, ms: p.ms } : r));
    } else {
      chooseOutputProfile(id);
      setMs(getUserDelayMs());
    }
  };
  const nudge = (delta: number) => {
    const next = Math.max(-1000, Math.min(1000, view.ms + delta));
    if (mirroring) {
      post({ t: "offset", id: myId, ms: next });
      setRemote((r) => (r ? { ...r, ms: next } : r));
    } else {
      setUserDelayMs(next);
      setMs(getUserDelayMs());
    }
  };
  const closePanel = () => {
    acknowledgeOutputChoice();
    setPanel(null);
  };

  const active = currentProfile(view.ms);
  const btHint = panel === "out" && !getChosenProfileId() && outputLooksLikeBluetooth();
  const fullPlayer = `${location.origin}/${location.search.includes("room=") ? `?room=${new URLSearchParams(location.search).get("room")}` : ""}`;

  // ── Render ─────────────────────────────────────────────────────────
  if (view.listening && panel === "out") {
    return (
      <div className="eb eb-panel" role="group" aria-label="What are you listening on?">
        <span className="eb-panel-q">{btHint ? "Bluetooth?" : "Listening on"}</span>
        <div className="eb-chips">
          {OUTPUT_PROFILES.map((p) => (
            <button
              key={p.id}
              className={`eb-chip${active?.id === p.id ? " on" : ""}`}
              onClick={() => pickProfile(p.id)}
              aria-pressed={active?.id === p.id}
            >
              {p.short}
            </button>
          ))}
          <button className="eb-chip" onClick={() => setPanel("fine")} aria-label="Fine-tune timing">
            ±
          </button>
        </div>
        <button className="eb-done" onClick={closePanel} aria-label="Done">
          ✓
        </button>
      </div>
    );
  }

  if (view.listening && panel === "fine") {
    return (
      <div className="eb eb-panel" role="group" aria-label="Fine-tune timing">
        <button className="eb-nudge" onClick={() => nudge(-TIMING_STEP_MS)}>
          <strong>Sounds late</strong>
          <span>play earlier</span>
        </button>
        <span className="eb-ms">
          {view.ms === 0 ? "On time" : `${Math.abs(view.ms)} ms ${view.ms < 0 ? "earlier" : "later"}`}
        </span>
        <button className="eb-nudge" onClick={() => nudge(TIMING_STEP_MS)}>
          <strong>Sounds early</strong>
          <span>play later</span>
        </button>
        <button className="eb-done" onClick={closePanel} aria-label="Done">
          ✓
        </button>
      </div>
    );
  }

  if (view.listening) {
    return (
      <div className="eb">
        <button className="eb-play on" onClick={stop} aria-label="Stop listening">
          <StopIcon />
        </button>
        <div className="eb-text" aria-live="polite">
          <span className="eb-small">
            {view.playing && <span className="eb-dot" aria-hidden />}
            {view.status}
          </span>
          <span className="eb-big">{view.title ?? "Phone audio"}</span>
        </div>
        <button className="eb-out" onClick={() => setPanel("out")} aria-label="Choose output and timing">
          <SpeakerIcon />
          <span>{currentOutputLabel(view.ms)}</span>
        </button>
      </div>
    );
  }

  return (
    <div className={`eb${offAir ? " off" : ""}`}>
      <button className="eb-play" onClick={listen} disabled={offAir} aria-label="Listen on your phone">
        <PlayIcon />
      </button>
      <button className="eb-text eb-text-btn" onClick={listen} disabled={offAir}>
        <span className="eb-small">{offAir ? "Phone audio" : "No radio?"}</span>
        <span className="eb-big">{offAir ? "Starts when the show does" : "Tap to listen on your phone"}</span>
      </button>
      <a className="eb-link" href={fullPlayer} target="_blank" rel="noopener" aria-label="Open the full player in a new tab">
        ↗
      </a>
    </div>
  );
}
