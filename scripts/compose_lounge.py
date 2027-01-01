"""Compose a seamless, smoky underground casino jazz-lounge loop for 《空膛加注 / DEAD SPIN》.

Output: client/public/sound/lounge.mp3 (~48s seamless 16-bar swing loop at 80 BPM)
Instrumentation:
  - Warm acoustic upright bass walking line (Fm9 -> Bb13 -> DbMaj9 -> C7#9)
  - Velvet Fender Rhodes electric piano voicings with gentle stereo tremolo
  - Whisper-soft jazz brush groove (warm lowpassed)
  - Subtle dark-velvet room reverb
"""
from __future__ import annotations

import math
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt, sosfiltfilt

ROOT = Path(__file__).resolve().parents[1]
OUT_MP3 = ROOT / "client" / "public" / "sound" / "lounge.mp3"
SR = 44100


def find_ffmpeg() -> str:
    for cand in [
        shutil.which("ffmpeg"),
        str(Path.home() / "Library/Application Support/bilibili/ffmpeg/ffmpeg"),
        "/opt/homebrew/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
    ]:
        if cand and Path(cand).exists():
            return str(cand)
    raise RuntimeError("No ffmpeg binary with libmp3lame found")


def midi_hz(m: float) -> float:
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def note_num(name: str) -> int:
    table = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5,
             "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}
    if len(name) == 3:
        return (int(name[2]) + 1) * 12 + table[name[:2]]
    return (int(name[1]) + 1) * 12 + table[name[0]]


def add_wrap(buf: np.ndarray, mono: np.ndarray, start_s: float, pan: float = 0.0, gain: float = 1.0) -> None:
    """Add stereo-panned signal with seamless circular loop wraparound."""
    angle = (pan + 1.0) * math.pi * 0.25
    gl, gr = math.cos(angle) * gain, math.sin(angle) * gain
    total = len(buf)
    i0 = int(round(start_s * SR)) % total
    n = len(mono)
    first = min(n, total - i0)
    buf[i0 : i0 + first, 0] += mono[:first] * gl
    buf[i0 : i0 + first, 1] += mono[:first] * gr
    rem = n - first
    if rem > 0:
        buf[:rem, 0] += mono[first:] * gl
        buf[:rem, 1] += mono[first:] * gr


def upright_bass(midi: float, dur: float, vel: float = 0.72, rng: np.random.Generator | None = None) -> np.ndarray:
    """Woody plucked acoustic upright bass (warm fundamental + gentle 2nd/3rd body thump)."""
    if rng is None:
        rng = np.random.default_rng(7)
    f0 = midi_hz(midi)
    n = int((dur + 0.45) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    # Tiny upward pitch settle like finger pluck on gut string
    freq = f0 * (1.0 + 0.012 * np.exp(-t / 0.025))
    ph = np.cumsum(math.tau * freq / SR)
    sig = (
        1.0 * np.sin(ph) * np.exp(-t * 2.0)
        + 0.44 * np.sin(2.0 * ph + 0.2) * np.exp(-t * 3.8)
        + 0.16 * np.sin(3.0 * ph + 0.5) * np.exp(-t * 6.5)
        + 0.06 * np.sin(4.0 * ph) * np.exp(-t * 9.0)
    )
    # Soft finger-wood thump at attack
    th_n = min(n, int(0.035 * SR))
    th = rng.normal(0.0, 1.0, th_n) * np.exp(-np.arange(th_n) / (0.007 * SR))
    sos_th = butter(2, 320.0, btype="low", fs=SR, output="sos")
    sig[:th_n] += sosfilt(sos_th, th) * 0.12
    # Smooth 7ms attack + damper after dur
    atk = min(n, int(0.007 * SR))
    sig[:atk] *= np.linspace(0.0, 1.0, atk)
    rel_i = min(n - 1, int(dur * SR))
    rt = np.arange(n - rel_i, dtype=np.float64) / SR
    sig[rel_i:] *= np.exp(-rt * 7.5)
    fade = min(n, int(0.04 * SR))
    sig[-fade:] *= np.linspace(1.0, 0.0, fade)
    sos = butter(2, 680.0, btype="low", fs=SR, output="sos")
    sig = sosfilt(sos, sig)
    return (sig * vel * 0.52).astype(np.float32)


def rhodes_note(midi: float, dur: float, vel: float = 0.5) -> np.ndarray:
    """Silky Fender Rhodes electric piano (pure bell-like tine attack + warm sine sustain)."""
    f0 = midi_hz(midi)
    n = int((dur + 1.4) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    # Warm fundamental + subtle 2nd + fleeting tine bell overtone (7th/3rd harmonics decaying quickly)
    sig = (
        1.0 * np.sin(math.tau * f0 * t) * np.exp(-t * 0.72)
        + 0.24 * np.sin(math.tau * f0 * 2.0 * t + 0.3) * np.exp(-t * 1.45)
        + 0.11 * np.sin(math.tau * f0 * 3.0 * t) * np.exp(-t * 2.8)
        + 0.06 * np.sin(math.tau * f0 * 5.0 * t) * np.exp(-t * 9.5) * vel
    )
    # Soft Rhodes tremolo (3.6 Hz gentle breathe)
    sig *= 0.90 + 0.10 * np.sin(math.tau * 3.6 * t)
    atk = min(n, int(0.012 * SR))
    sig[:atk] *= np.linspace(0.0, 1.0, atk)
    rel_i = min(n - 1, int(dur * SR))
    rt = np.arange(n - rel_i, dtype=np.float64) / SR
    sig[rel_i:] *= np.exp(-rt * 3.2)
    fade = min(n, int(0.06 * SR))
    sig[-fade:] *= np.linspace(1.0, 0.0, fade)
    sos = butter(2, 2200.0, btype="low", fs=SR, output="sos")
    sig = sosfilt(sos, sig)
    return (sig * vel * 0.26).astype(np.float32)


def brush_hit(accent: float, rng: np.random.Generator) -> np.ndarray:
    """Whisper-soft brushed snare/hi-hat shimmer (warm mid-band, zero piercing hiss)."""
    dur = 0.095 if accent > 0.7 else 0.055
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    noise = rng.normal(0.0, 1.0, n) * np.exp(-t / (dur * 0.38))
    sos = butter(2, [1100.0, 3200.0], btype="bandpass", fs=SR, output="sos")
    sig = sosfilt(sos, noise)
    atk = min(n, int(0.006 * SR))
    sig[:atk] *= np.linspace(0.0, 1.0, atk)
    return (sig * accent * 0.048).astype(np.float32)


def lounge_reverb(stereo: np.ndarray) -> np.ndarray:
    """Intimate late-night jazz lounge reverb (1.5s warm dark wood decay)."""
    rng = np.random.default_rng(77)
    ir_len = int(1.5 * SR)
    t = np.arange(ir_len, dtype=np.float64) / SR
    ir = np.zeros((ir_len, 2), dtype=np.float64)
    sos = butter(2, 1800.0, btype="low", fs=SR, output="sos")
    for ch in range(2):
        tail = sosfilt(sos, rng.normal(0.0, 1.0, ir_len)) * np.exp(-t / 0.42)
        pd = int((0.014 + ch * 0.002) * SR)
        tail[:pd] = 0.0
        tail /= math.sqrt(float(np.sum(tail * tail)) + 1e-12)
        ir[:, ch] = tail

    # Circular convolution by tiling 2x and keeping the second half for a 100% seamless reverb tail!
    tiled = np.concatenate([stereo, stereo], axis=0).astype(np.float64)
    out = np.empty_like(stereo, dtype=np.float64)
    n = len(stereo)
    for ch in range(2):
        conv = fftconvolve(tiled[:, ch], ir[:, ch], mode="full")
        wet_seg = conv[n : 2 * n]
        out[:, ch] = stereo[:, ch] * 0.86 + wet_seg * 0.28
    return out.astype(np.float32)


def compose_lounge() -> np.ndarray:
    # 16 bars of 4/4 at 80 BPM -> 1 beat = 0.75s, 1 bar = 3.0s -> exact 48.0s seamless loop!
    beat = 0.75
    bar = beat * 4.0
    total_s = 16 * bar
    buf = np.zeros((int(round(total_s * SR)), 2), dtype=np.float32)
    rng = np.random.default_rng(202612)

    # Cool noir jazz chord loop (4 bars repeated 4x with Rhodes melodic variations):
    # Bar 0: Fm9  | Bar 1: Bb13 | Bar 2: DbMaj9 | Bar 3: C7#5b9
    prog = [
        (["F2", "Ab2", "C3", "G2"], ["Ab3", "C4", "Eb4", "G4"]),
        (["Bb1", "D2", "F2", "Ab2"], ["Ab3", "D4", "G4", "C4"]),
        (["Db2", "F2", "Ab2", "C3"], ["C4", "Eb4", "F4", "Ab4"]),
        (["C2", "E2", "G2", "Bb2"], ["Bb3", "E4", "Ab4", "D4"]),
    ]

    # Sparse smoky Rhodes hook lines across the 16 bars (breathing space so it's NEVER busy)
    motifs = [
        (1, 2.66, "G4", 1.1, 0.44), (2, 0.0, "F4", 1.6, 0.46), (2, 2.66, "Eb4", 0.9, 0.40), (3, 0.0, "E4", 1.8, 0.44),
        (5, 2.66, "Bb4", 1.0, 0.46), (6, 0.0, "Ab4", 1.4, 0.45), (6, 2.0, "F4", 1.2, 0.42), (7, 0.0, "G4", 2.0, 0.45),
        (9, 1.5, "C5", 0.9, 0.46), (9, 2.66, "Bb4", 0.9, 0.44), (10, 0.0, "Ab4", 1.8, 0.48), (11, 0.5, "G4", 2.1, 0.45),
        (13, 2.66, "F4", 1.0, 0.42), (14, 0.0, "Eb4", 1.6, 0.44), (15, 0.0, "E4", 1.4, 0.42), (15, 2.0, "G4", 1.4, 0.40),
    ]

    for b in range(16):
        t_bar = b * bar
        walk, chord = prog[b % 4]

        # 1. Warm acoustic walking bass on beats 0, 1, 2, 3 (subtle human swing & velocity)
        for beat_i, bn in enumerate(walk):
            vel = 0.78 if beat_i in (0, 2) else 0.64
            swing = float(rng.uniform(-0.008, 0.008))
            add_wrap(buf, upright_bass(note_num(bn), beat * 0.92, vel, rng), t_bar + beat_i * beat + swing, pan=-0.12)

        # 2. Silky Rhodes comping voicings (laid-back jazz rhythm on beat 0 & swung 2.66)
        hits = [(0.0, 2.1, 0.42), (2.66, 1.2, 0.34)] if b % 2 == 0 else [(0.66, 1.7, 0.36), (2.0, 1.6, 0.38)]
        for off, dur_b, vel in hits:
            for k, cn in enumerate(chord):
                pan = -0.22 + k * 0.16
                strum = k * 0.018
                add_wrap(buf, rhodes_note(note_num(cn), dur_b * beat, vel * (0.92 + 0.04 * k)), t_bar + off * beat + strum, pan=pan)

        # 3. Whisper-soft brushed jazz swing (beats 0, 1, 1.66, 2, 3, 3.66)
        for off, acc in [(0.0, 0.55), (1.0, 0.85), (1.66, 0.48), (2.0, 0.58), (3.0, 0.88), (3.66, 0.50)]:
            add_wrap(buf, brush_hit(acc, rng), t_bar + off * beat, pan=0.22 if off in (1.0, 3.0) else -0.18)

    for b, off, nname, dur_b, vel in motifs:
        add_wrap(buf, rhodes_note(note_num(nname), dur_b * beat, vel), b * bar + off * beat, pan=0.18)

    buf = lounge_reverb(buf)

    # Velvet mastering: warm LP @ 4.8kHz, gentle HP @ 32Hz, polite -18.5 dBFS RMS
    x = buf.astype(np.float64)
    sos_hp = butter(2, 32.0, btype="high", fs=SR, output="sos")
    sos_lp = butter(2, 4800.0, btype="low", fs=SR, output="sos")
    for ch in range(2):
        x[:, ch] = sosfiltfilt(sos_hp, x[:, ch])
        x[:, ch] = sosfiltfilt(sos_lp, x[:, ch])
    rms = math.sqrt(float(np.mean(x * x)) + 1e-12)
    x *= (10.0 ** (-18.5 / 20.0)) / rms
    x = np.tanh(x * 0.9) / 0.9 * 0.84
    return np.clip(x, -0.95, 0.95).astype(np.float32)


if __name__ == "__main__":
    OUT_MP3.parent.mkdir(parents=True, exist_ok=True)
    stereo = compose_lounge()
    pcm = np.clip(np.round(stereo * 32767.0), -32768, 32767).astype("<i2")
    ffmpeg_bin = find_ffmpeg()
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as tmp:
        with wave.open(tmp.name, "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm.tobytes())
        subprocess.run(
            [
                ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error",
                "-i", tmp.name,
                "-c:a", "libmp3lame", "-b:a", "144k", "-ar", str(SR), "-ac", "2",
                str(OUT_MP3),
            ],
            check=True,
        )
    print(f"[DEAD SPIN] Composed lounge BGM -> {OUT_MP3} ({OUT_MP3.stat().st_size:,} bytes)")
