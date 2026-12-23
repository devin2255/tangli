"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { dayArc, resolve, previews } = require("../web/pond-light.js");

test("time presets follow the selected season, retaining the clear morning and noon", () => {
  const summer = dayArc(1);
  assert.ok(Math.abs(summer.afternoon - 15) < 0.01);
  assert.ok(Math.abs(summer.slant - 17) < 0.01);
  assert.ok(dayArc(-1).dusk < summer.dusk);
  for (const season of [-1, 0, 1]) {
    const arc = dayArc(season);
    const times = previews.filter(([key]) => !["auto", "fast"].includes(key)).map(([key]) => arc[key]);
    assert.ok(times.every((t, i) => Number.isFinite(t) && (i === 0 || t > times[i - 1])));
    for (const time of [arc.dawn, arc.noon]) {
      const light = resolve(arc, time, "clear", 0.5);
      assert.deepEqual(light.tint, [255, 255, 255]);
      assert.equal(light.wash, 0.68);
      assert.equal(light.sun, 1);
      assert.equal(light.daylight, 1);
    }
    for (const band of ["first", "afternoon", "slant", "dusk", "twilight"]) {
      assert.equal(resolve(arc, arc[band === "first" ? "firstLight" : band], "clear", 0.5)[band], 1);
    }
  }
});

test("rain, drizzle, snow, fog and overcast skies admit only diffuse light, including with strong wind", () => {
  const arc = dayArc(1);
  for (const effect of ["rain", "snow", "drizzle", "fog", "clear", "wind"]) {
    const overcast = effect === "clear" || effect === "wind";
    for (let minute = 0; minute < 1440; minute += 5) {
      const light = resolve(arc, minute / 60, effect, 0.5, overcast);
      assert.equal(light.open, false);
      assert.equal(light.moon, null);
      for (const key of ["daylight", "sun", "first", "dawn", "afternoon", "slant", "dusk", "twilight"]) {
        assert.equal(light[key], 0, effect + " at minute " + minute + " leaked " + key);
      }
      assert.equal(new Set(light.tint).size, 1);
    }
    assert.ok(resolve(arc, arc.noon, effect, 0.5, overcast).tint[0] >
      resolve(arc, arc.night, effect, 0.5, overcast).tint[0]);
  }
});

test("the sunlit bed fades at the horizon and stays off throughout the night", () => {
  const arc = dayArc(1);
  for (const effect of ["clear", "wind"]) {
    const exposure = hour => resolve(arc, hour, effect, 0.5).daylight;
    assert.equal(exposure(arc.rise), 0);
    assert.equal(exposure(arc.rise + 0.125), 0.5);
    assert.equal(exposure(arc.noon), 1);
    assert.equal(exposure(arc.set - 0.125), 0.5);
    assert.equal(exposure(arc.set), 0);
    assert.equal(exposure(arc.night), 0);
  }
});

test("sunset and sunrise have continuous exposure on both sides of the horizon", () => {
  for (const season of [-1, 0, 1]) {
    const arc = dayArc(season);
    for (const effect of ["clear", "rain", "snow"]) {
      for (const edge of [arc.rise, arc.set]) {
        const sample = (seconds) => resolve(arc, edge + seconds / 3600, effect, 0.5);
        const before = sample(-1), after = sample(1);
        for (const key of ["sun", "wash", "bed", "bedShade", "first", "dawn", "dusk", "twilight", "deep"]) {
          assert.ok(Math.abs(before[key] - after[key]) < 0.005, key + " jumped at horizon");
        }
        assert.ok(before.tint.every((channel, i) => Math.abs(channel - after.tint[i]) < 0.5));
      }
      const sunset = [-1, 0, 1].map(m => resolve(arc, arc.set + m / 60, effect, 0.5));
      // As amber fades, individual channels can recover while the water darkens.
      assert.ok(sunset[0].bedShade < sunset[1].bedShade && sunset[1].bedShade < sunset[2].bedShade);
      assert.ok(sunset[0].wash >= sunset[1].wash && sunset[1].wash >= sunset[2].wash);
    }
  }
});

test("moonlight follows the real phase, horizon and midnight crossing", () => {
  const arc = dayArc(1);
  assert.equal(resolve(arc, arc.noon, "clear", 0.5).moon, null);
  assert.equal(resolve(arc, arc.night, "clear", 0).moon, null);
  assert.equal(resolve(arc, arc.night, "clear", 0.13).moon, null);
  const full = resolve(arc, 0, "clear", 0.5);
  assert.equal(full.moon.illum, 1);
  assert.equal(full.moon.fade, 1);
  assert.deepEqual(resolve(arc, 24, "clear", 0.5).moon, full.moon);
  assert.ok(resolve(arc, arc.twilight, "clear", 0.5).moon.fade < full.moon.fade);
  assert.ok(resolve(arc, 20, "clear", 0.25).moon.illum < full.moon.illum);
});
