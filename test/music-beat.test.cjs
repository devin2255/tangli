"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createBeatTracker } = require("../music-beat");
const { createMusicMonitor } = require("../media-monitor");

test("tracks different actual pulse rates without relying on song metadata", () => {
  for (const bpm of [60, 90, 120, 150]) {
    const detector = createBeatTracker(), found = [];
    for (let t = 0; t < 30000; t += 50) {
      const phase = t % (60000 / bpm), level = phase < 65 ? 0.12 : 0.003;
      const event = detector.update(level, level, t);
      if (event) found.push(event);
    }
    assert.ok(found.length > 10, `not enough beats at ${bpm} BPM`);
    assert.ok(Math.abs(found.at(-1).bpm - bpm) <= 5, `incorrect tempo at ${bpm} BPM`);
  }
});

test("steady audio and silence do not invent a beat", () => {
  const detector = createBeatTracker();
  for (let t = 0; t < 30000; t += 50) assert.equal(detector.update(0.02, 0.01, t), null);
  for (let t = 30000; t < 35000; t += 50) assert.equal(detector.update(0, 0, t), null);
});

test("quick offbeats do not double the emitted beat rate", () => {
  const detector = createBeatTracker(), events = [];
  for (let t = 0; t < 12000; t += 50) {
    const level = t % 250 === 0 ? 0.12 : 0.002;
    const event = detector.update(level, level, t);
    if (event) events.push({ ...event, time: t });
  }
  assert.ok(events.length > 8);
  assert.ok(events.every((event) => Math.abs(event.bpm - 120) < 1));
  for (let i = 1; i < events.length; i++) assert.ok(events[i].time - events[i - 1].time >= 450);
});

test("stable audio starts a show without a media session and silence ends it", () => {
  for (const bpm of [60, 120, 150]) {
    const tracker = createBeatTracker(), monitor = createMusicMonitor();
    let started;
    monitor.updateMedia(null, 0);
    for (let t = 0; t < 10000; t += 50) {
      const level = t % (60000 / bpm) < 65 ? 0.12 : 0.003;
      monitor.updateAudio(tracker.update(level, level, t), t);
      if (monitor.state().playing) started ??= t;
    }
    assert.ok(started >= 3000 && started <= 8500, `unexpected fallback start at ${started} ms for ${bpm} BPM`);
    assert.deepEqual(monitor.state(), { available: true, playing: true });
    for (let t = 10000; t <= 13600; t += 50) monitor.updateAudio(tracker.update(0, 0, t), t);
    assert.deepEqual(monitor.state(), { available: true, playing: false });
  }
});

test("steady sound, short bursts and separated estimates do not start an automatic show", () => {
  const tracker = createBeatTracker(), monitor = createMusicMonitor();
  for (let t = 0; t < 15000; t += 50) {
    const inBurst = t % 5000 < 1500;
    const level = inBurst && t % 350 < 65 ? 0.12 : 0.015;
    monitor.updateAudio(tracker.update(level, level, t), t);
    assert.equal(monitor.state().playing, false);
  }
  const beat = { bpm: 120, confidence: 0.9 };
  for (const t of [20000, 20500, 22000, 22500, 23000, 24100]) monitor.updateAudio(beat, t);
  assert.equal(monitor.state().playing, false);
});

test("media and fallback hand off independently and stopping capture clears its evidence", () => {
  const monitor = createMusicMonitor();
  monitor.updateMedia(true, 0);
  monitor.updateMedia(true, 1500);
  assert.equal(monitor.state().playing, true);
  const beat = { bpm: 120, confidence: 0.9 };
  for (const t of [0, 500, 1000, 1500, 2000]) monitor.updateAudio(beat, t);
  monitor.updateMedia(null, 2200);
  assert.equal(monitor.state().playing, true, "a media watcher failure must preserve an active fallback");
  monitor.resetAudio();
  assert.deepEqual(monitor.state(), { available: false, playing: false });
  monitor.updateAudio(beat, 2600);
  assert.equal(monitor.state().playing, false, "reenabling audio requires fresh beat evidence");
  monitor.updateMedia(true, 2600);
  monitor.updateMedia(true, 4100);
  monitor.resetAudio();
  assert.equal(monitor.state().playing, true, "an audio helper failure must preserve reported playback");
});
