"""Cut a recording of slow walking into one WAV file per footstep.

    python tools/cut-steps.py <input.wav> <output-folder> <name>
    e.g. python tools/cut-steps.py audio/park-walk.wav audio/steps park

writes <output-folder>/<name>-1.wav, <name>-2.wav, ... in the order the
steps occur, and prints what it found and what it discarded. The input
file is only read.

HOW A STEP IS FOUND: from the loudness envelope (RMS over 5 ms windows,
on the mono mix). The quiet floor between steps is the 10th percentile of
that envelope. A step STARTS where the level rises clearly above the
floor (on = floor + `--on` dB, default 18) and ENDS where it has decayed
back to near it (off = floor + `--off` dB, default 8) and stays there for
`--gap` ms (default 80) — so the heel and the toe of one footfall, a tenth
of a second apart, stay one step.

EACH CUT: from 5 ms before the onset (refined to the first sample that
crosses the onset level, so there is no audible silence before the
footfall) to where the tail has died away, at most 0.6 s; a 3 ms fade-in
and a 30 ms fade-out against clicks; mono; every kept step of one file
normalised to the same peak (-3 dBFS).

DISCARDED: anything shorter than 80 ms, and anything whose peak is more
than `--quiet` dB (default 12) under the median step's (scuffs).

Standard library + numpy. 16-bit or 24-bit PCM WAV in; 16-bit PCM out,
at the input's sample rate.
"""
import argparse
import os
import sys
import wave

import numpy as np

PRE = 0.005  # s before the onset
MAX_LEN = 0.6  # s
FADE_IN = 0.003
FADE_OUT = 0.030
MIN_LEN = 0.080
PEAK_DB = -3.0
HOP = 0.005  # envelope resolution, s


def read_mono(path):
    with wave.open(path, "rb") as w:
        sr, ch, width, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
        raw = w.readframes(n)
    if width == 2:
        x = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    elif width == 3:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        v = (b[:, 0].astype(np.int32) | (b[:, 1].astype(np.int32) << 8) | (b[:, 2].astype(np.int32) << 16))
        v = np.where(v & 0x800000, v - 0x1000000, v)
        x = v.astype(np.float64) / 8388608.0
    else:
        sys.exit("only 16- or 24-bit PCM WAV is supported (this one is %d-bit)" % (8 * width))
    return x.reshape(-1, ch).mean(axis=1), sr


def write_mono16(path, x, sr):
    pcm = np.clip(np.round(x * 32767.0), -32768, 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())


def db(v):
    return 20.0 * np.log10(np.maximum(v, 1e-12))


def find_steps(x, sr, on_db, off_db, gap_ms):
    hop = max(1, int(round(sr * HOP)))
    frames = len(x) // hop
    env = np.sqrt(np.mean(x[: frames * hop].reshape(frames, hop) ** 2, axis=1))
    env_db = db(env)
    floor = np.percentile(env_db, 10)
    on, off = floor + on_db, floor + off_db
    gap = max(1, int(round(gap_ms / 1000.0 / HOP)))
    steps = []  # (start_sample, end_sample)
    i = 0
    while i < frames:
        if env_db[i] < on:
            i += 1
            continue
        # The onset: back up to where it left the floor region, then to the
        # first SAMPLE in that frame that crosses the onset level.
        j = i
        while j > 0 and env_db[j - 1] > off:
            j -= 1
        level = 10 ** (on / 20.0)
        seg = np.abs(x[j * hop : (i + 1) * hop])
        hits = np.nonzero(seg > level)[0]
        onset = j * hop + (int(hits[0]) if len(hits) else 0)
        # The end: below `off` for `gap` frames in a row.
        k, quiet = i, 0
        last_loud = i
        while k < frames and quiet < gap:
            if env_db[k] > off:
                last_loud = k
                quiet = 0
            else:
                quiet += 1
            k += 1
        end = (last_loud + 1) * hop
        steps.append((onset, end))
        i = k
    return steps, floor


def main():
    ap = argparse.ArgumentParser(description="Cut a walking recording into single footstep WAVs.")
    ap.add_argument("input")
    ap.add_argument("outdir")
    ap.add_argument("name")
    ap.add_argument("--on", type=float, default=18.0, help="onset, dB above the floor (18)")
    ap.add_argument("--off", type=float, default=8.0, help="end, dB above the floor (8)")
    ap.add_argument("--gap", type=float, default=80.0, help="ms below `off` that ends a step (80)")
    ap.add_argument("--quiet", type=float, default=12.0, help="discard steps this many dB under the median peak (12)")
    a = ap.parse_args()

    x, sr = read_mono(a.input)
    found, floor = find_steps(x, sr, a.on, a.off, a.gap)

    cuts, discarded = [], []
    for onset, end in found:
        s = max(0, onset - int(round(PRE * sr)))
        e = min(len(x), end, s + int(round(MAX_LEN * sr)))
        seg = x[s:e].copy()
        dur = len(seg) / sr
        if dur < MIN_LEN:
            discarded.append((onset / sr, dur, float(db(np.abs(seg).max())), "shorter than 80 ms"))
            continue
        cuts.append((onset / sr, seg))
    if cuts:
        peaks = np.array([db(np.abs(c[1]).max()) for c in cuts])
        med = float(np.median(peaks))
        kept = []
        for (t, seg), p in zip(cuts, peaks):
            if p < med - a.quiet:
                discarded.append((t, len(seg) / sr, float(p), "%.1f dB under the median step" % (med - p)))
            else:
                kept.append((t, seg))
        cuts = kept

    os.makedirs(a.outdir, exist_ok=True)
    gain_to = 10 ** (PEAK_DB / 20.0)
    print("%s: floor %.1f dBFS, %d candidate(s), %d step(s) kept" % (a.input, floor, len(found), len(cuts)))
    for n, (t, seg) in enumerate(cuts, 1):
        seg = seg * (gain_to / np.abs(seg).max())
        fi, fo = int(round(FADE_IN * sr)), int(round(FADE_OUT * sr))
        seg[:fi] *= np.linspace(0.0, 1.0, fi, endpoint=False)
        seg[-fo:] *= np.linspace(1.0, 0.0, fo)
        out = os.path.join(a.outdir, "%s-%d.wav" % (a.name, n))
        write_mono16(out, seg, sr)
        written = np.abs(np.clip(np.round(seg * 32767.0), -32768, 32767)).max() / 32767.0
        print("  %-24s at %5.2f s  %4.0f ms  peak %5.1f dBFS" % (os.path.basename(out), t, 1000 * len(seg) / sr, db(written)))
    for t, dur, p, why in sorted(discarded):
        print("  discarded: at %5.2f s, %4.0f ms, peak %5.1f dBFS - %s" % (t, 1000 * dur, p, why))
    if not discarded:
        print("  discarded: nothing")


if __name__ == "__main__":
    main()
