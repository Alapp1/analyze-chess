// Short sounds for moves and puzzles, made in the browser: no files to download or license.
// On unless turned off in Settings, which is remembered per browser.

export type Sound = 'move' | 'capture' | 'right' | 'wrong';

const KEY = 'sound';

export function soundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // Storage is blocked: the choice can't be kept.
  }
}

const pieces = (fen: string) => fen.split(' ')[0]!.replace(/[^a-z]/gi, '').length;

/** What going from one position to the next sounds like: fewer pieces means something was taken. */
export const moveSound = (before: string, after: string): Sound => (pieces(after) < pieces(before) ? 'capture' : 'move');

let context: AudioContext | null = null;

/** Browsers allow sound only after a click, tap or key press, so the first one gets it ready. */
export function prepareSound(): void {
  const events = ['click', 'touchend', 'keydown'] as const;
  const ready = () => {
    for (const e of events) removeEventListener(e, ready, true);
    if (soundOn()) void audio()?.resume().catch(() => {});
  };
  for (const e of events) addEventListener(e, ready, true);
}

function audio(): AudioContext | null {
  if (!context && typeof AudioContext !== 'undefined') context = new AudioContext();
  return context;
}

export function playSound(sound: Sound): void {
  // Before the first click or key press a sound would be refused, or play late.
  if (!soundOn() || typeof navigator === 'undefined' || !navigator.userActivation?.hasBeenActive) return;
  const ctx = audio();
  if (!ctx) return;
  const play = () => SOUNDS[sound](ctx, ctx.currentTime);
  if (ctx.state === 'running') play();
  else ctx.resume().then(play, () => {});
}

/** A volume that starts at once and fades away. */
function fade(ctx: AudioContext, at: number, volume: number, seconds: number): GainNode {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  gain.connect(ctx.destination);
  return gain;
}

/** A piece set down on a wooden board: a click of filtered noise over a low thump. */
function knock(ctx: AudioContext, at: number, volume: number, pitch: number): void {
  const length = Math.ceil(ctx.sampleRate * 0.04);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = pitch * 7;
  noise.connect(filter).connect(fade(ctx, at, volume, 0.04));
  noise.start(at);
  const thump = ctx.createOscillator();
  thump.frequency.setValueAtTime(pitch, at);
  thump.frequency.exponentialRampToValueAtTime(pitch / 2, at + 0.08);
  thump.connect(fade(ctx, at, volume * 0.8, 0.09));
  thump.start(at);
  thump.stop(at + 0.1);
}

function note(ctx: AudioContext, at: number, type: OscillatorType, pitch: number, volume: number, seconds: number): void {
  const tone = ctx.createOscillator();
  tone.type = type;
  tone.frequency.value = pitch;
  tone.connect(fade(ctx, at, volume, seconds));
  tone.start(at);
  tone.stop(at + seconds);
}

const SOUNDS: Record<Sound, (ctx: AudioContext, at: number) => void> = {
  move: (ctx, at) => knock(ctx, at, 0.35, 220),
  // The taken piece, then the one replacing it.
  capture: (ctx, at) => {
    knock(ctx, at, 0.4, 330);
    knock(ctx, at + 0.055, 0.5, 190);
  },
  right: (ctx, at) => {
    note(ctx, at + 0.08, 'sine', 659, 0.14, 0.16);
    note(ctx, at + 0.19, 'sine', 988, 0.14, 0.32);
  },
  wrong: (ctx, at) => {
    note(ctx, at + 0.08, 'triangle', 233, 0.2, 0.18);
    note(ctx, at + 0.22, 'triangle', 175, 0.2, 0.3);
  },
};
