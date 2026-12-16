"""Generate the three original alternate notification WAVs (no external audio)."""
import math
import struct
import wave
from pathlib import Path

RATE = 24_000
PEAK = 12_520
OUT = Path(__file__).resolve().parents[1] / "extension"


def tone(freq, duration, attack, release, harmonics, decay=0):
    result = []
    for i in range(round(RATE * duration)):
        t = i / RATE
        envelope = max(0, min(1, t / attack, (duration - t) / release))
        envelope = envelope * math.exp(-t * decay)
        value = sum(amp * math.sin(2 * math.pi * freq * multiple * t)
                    for multiple, amp in harmonics)
        result.append(envelope * value)
    return result


def gap(duration):
    return [0] * round(RATE * duration)


def write(name, samples):
    peak = max(abs(s) for s in samples)
    pcm = [round(s / peak * PEAK) for s in samples]
    with wave.open(str(OUT / (name + ".wav")), "wb") as f:
        f.setparams((1, 2, RATE, len(pcm), "NONE", "not compressed"))
        f.writeframes(struct.pack("<" + "h" * len(pcm), *pcm))


# Soft: warm single rounded tone, long gentle tail.
write("soft", tone(440, .42, .045, .20, [(1, 1), (2, .08)], 4.5) + gap(.03))
# Digital: two short staccato electronic pulses.
write("digital", tone(1120, .075, .005, .012, [(1, 1), (3, .20), (5, .06)]) +
      gap(.065) + tone(1480, .085, .005, .016, [(1, 1), (3, .20), (5, .06)]) + gap(.02))
# Chime: three rising, lightly metallic notes with overlapping decay.
out = [0.0] * round(RATE * .57)
for offset, freq in ((0, 523.25), (.12, 659.25), (.24, 783.99)):
    for i, value in enumerate(tone(freq, .31, .006, .1, [(1, 1), (2, .18), (3, .06)], 8)):
        out[round(offset * RATE) + i] += value
write("chime", out)
