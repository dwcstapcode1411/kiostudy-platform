/**
 * Bộ tạo âm thanh tương tác nhẹ bằng Web Audio API (không cần file MP3 ngoài).
 */
function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    return new AudioCtx();
  } catch {
    return null;
  }
}

function playTone(
  freq: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  gainValue = 0.08,
  delaySec = 0
) {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + delaySec);
    gain.gain.setValueAtTime(gainValue, ctx.currentTime + delaySec);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delaySec + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + delaySec);
    osc.stop(ctx.currentTime + delaySec + durationSec);
  } catch {
    // ignore autoplay restriction
  }
}

export function playPomodoroChime(muted: boolean) {
  if (muted) return;
  playTone(587.33, 0.25, 'sine', 0.07, 0); // D5
  playTone(880, 0.4, 'sine', 0.07, 0.2); // A5
}

export function playCorrectSound(muted: boolean) {
  if (muted) return;
  playTone(523.25, 0.14, 'triangle', 0.08, 0); // C5
  playTone(659.25, 0.14, 'triangle', 0.08, 0.1); // E5
  playTone(783.99, 0.22, 'triangle', 0.08, 0.2); // G5
}

export function playWrongSound(muted: boolean) {
  if (muted) return;
  playTone(260, 0.22, 'sawtooth', 0.05, 0);
  playTone(210, 0.28, 'sawtooth', 0.05, 0.14);
}

export function playFanfareSound(muted: boolean) {
  if (muted) return;
  playTone(523.25, 0.15, 'triangle', 0.08, 0);
  playTone(659.25, 0.15, 'triangle', 0.08, 0.12);
  playTone(783.99, 0.15, 'triangle', 0.08, 0.24);
  playTone(1046.5, 0.45, 'triangle', 0.09, 0.36);
}
