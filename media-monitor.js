"use strict";

// Smooth short gaps between tracks and ignore very brief media sessions.
function createStabilizer(startDelay = 1200, stopDelay = 2250) {
  let candidate = false, since = null, playing = false;
  return {
    update(raw, now) {
      raw = !!raw;
      if (since === null || candidate !== raw) { candidate = raw; since = now; }
      if (candidate !== playing && now - since >= (candidate ? startDelay : stopDelay)) playing = candidate;
      return playing;
    },
    reset() { candidate = false; since = null; playing = false; },
  };
}

// A tempo estimate from one burst is not enough to start an automatic show.
function createBeatFallback() {
  let firstBeat = null, lastBeat = null, tempo = null, beatCount = 0, playing = false;

  function reset() {
    firstBeat = lastBeat = tempo = null;
    beatCount = 0;
    playing = false;
  }

  return {
    update(beat, time) {
      if (lastBeat !== null && (time < lastBeat || time - lastBeat >= 3200)) reset();
      if (!beat || beat.confidence < (playing ? 0.55 : 0.65)) return playing;
      if (!playing && (lastBeat === null || time - lastBeat > 1.7 * 60000 / tempo ||
          Math.abs(beat.bpm - tempo) > tempo * 0.18)) {
        firstBeat = time;
        beatCount = 0;
      }
      lastBeat = time;
      tempo = beat.bpm;
      if (!playing && ++beatCount >= 3 && time - firstBeat >= 1800) playing = true;
      return playing;
    },
    reset,
  };
}

function createMusicMonitor() {
  const media = createStabilizer();
  const fallback = createBeatFallback();
  let mediaAvailable = false, audioAvailable = false, mediaPlaying = false, audioPlaying = false;

  return {
    state() { return { available: mediaAvailable || audioAvailable, playing: mediaPlaying || audioPlaying }; },
    updateMedia(raw, time) {
      mediaAvailable = typeof raw === "boolean";
      if (!mediaAvailable) media.reset();
      mediaPlaying = mediaAvailable && media.update(raw, time);
    },
    updateAudio(beat, time) {
      if (Number.isFinite(time)) {
        audioAvailable = true;
        audioPlaying = fallback.update(beat, time);
      }
    },
    resetAudio() {
      fallback.reset();
      audioAvailable = audioPlaying = false;
    },
  };
}

module.exports = { createStabilizer, createMusicMonitor };
