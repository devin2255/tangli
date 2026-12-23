(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PondLight = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  // The journal, saved preview and Dock all use the same time choices.
  const previews = [
    ["auto", "跟随时间"], ["firstLight", "黎明", 5], ["dawn", "清晨", 7], ["noon", "正午", 12],
    ["afternoon", "午后", 15], ["slant", "斜阳", 17], ["dusk", "傍晚", 18],
    ["twilight", "薄暮", 19], ["night", "深夜", 23], ["fast", "快进一夜"],
  ];

  function dayArc(season) {
    const rise = 6.2 - season * 0.85;
    const set = 18.15 + season * 0.95;
    const noon = (rise + set) / 2;
    return {
      rise, set, noon, firstLight: rise - 0.35, dawn: rise + 0.45,
      // 15:00 and 17:00 in summer. Shorter days move both earlier.
      afternoon: noon + (set - noon) * 0.404,
      slant: noon + (set - noon) * 0.695,
      dusk: set - 0.3, twilight: set + 0.2, night: set + 4,
    };
  }

  const unit = (n) => Math.min(1, Math.max(0, n));
  // Tint is the clear-sky multiplier. Ambient is the neutral multiplier
  // under cloud cover, independent of the direction of the sun.
  const dayWash = 0.68;
  const stages = {
    midnight: { wash: 0.32, tint: [137, 136, 147], ambient: 137 },
    first: { wash: 0.32, tint: [159, 166, 182], ambient: 166 },
    afternoon: { wash: 0.61, tint: [255, 246, 234], ambient: 245 },
    slant: { wash: 0.51, tint: [254, 226, 206], ambient: 230 },
    dusk: { wash: 0.43, tint: [245, 173, 161], ambient: 207 },
    twilight: { wash: 0.34, tint: [198, 187, 189], ambient: 187 },
  };
  function smooth(start, end, hour) {
    const t = unit((hour - start) / (end - start));
    return t * t * (3 - 2 * t);
  }

  // Full moon peaks at midnight. Fold the hour across midnight before checking the horizon.
  function moonAt(hour, phase, night) {
    const span = 6.2;
    let h = hour - (12 + phase * 24);
    h -= Math.round(h / 24) * 24;
    const illum = (1 - Math.cos(phase * Math.PI * 2)) / 2;
    if (Math.abs(h) >= span || illum < 0.025) return null;
    const q = (h + span) / (span * 2);
    const alt = Math.sin(q * Math.PI);
    const fade = unit(alt / 0.18) * unit(night * 1.5);
    return { phase, illum, q, alt, fade };
  }

  // Each band peaks at its preview time. Adjacent bands cross-fade even
  // across the horizon, where switching between two filters used to flash.
  function resolve(arc, hour, effect, phase, overcast = false) {
    const { rise, set, firstLight, dawn, noon, afternoon, slant, dusk, twilight } = arc;
    const p = unit((hour - rise) / (set - rise));
    const night = unit(Math.max(rise - hour, hour - set) / 0.7);
    const morning = smooth(rise - 0.7, firstLight, hour);
    const sunrise = smooth(firstLight, dawn, hour);
    const pm = smooth(noon, afternoon, hour);
    const low = smooth(afternoon, slant, hour);
    const gold = smooth(slant, dusk, hour);
    const after = smooth(dusk, twilight, hour);
    const dark = smooth(twilight, set + 0.7, hour);
    const deep = 1 - morning + dark;
    const first = morning - sunrise;
    const late = after - dark;
    const open = !overcast && (effect === "clear" || effect === "wind");
    const direct = open ? (effect === "wind" ? 0.65 : 1) : 0;
    // Wind can dim the reflections without changing which bed is visible.
    const daylight = open ? smooth(rise, rise + 0.25, hour) * (1 - smooth(set - 0.25, set, hour)) : 0;
    const sun = direct * daylight;
    const moon = open && effect === "clear" && night > 0 ? moonAt(hour, phase, night) : null;
    const moonlight = moon ? moon.illum * moon.fade : 0;
    const bands = {
      midnight: deep, first, afternoon: pm - low, slant: low - gold, dusk: gold - after, twilight: late,
    };
    let wash = dayWash;
    const tint = [255, 255, 255];
    for (const key in bands) {
      const weight = bands[key];
      if (weight <= 0) continue;
      const stage = stages[key];
      wash += (stage.wash - dayWash) * weight;
      for (let c = 0; c < 3; c++) {
        const value = stage.ambient + direct * (stage.tint[c] - stage.ambient);
        tint[c] += (value - 255) * weight;
      }
    }
    return {
      p, alt: Math.sin(p * Math.PI), night, open, daylight, sun, moon, deep, wash, tint,
      // Desaturate the water before dimming the fish. Without a moon,
      // lift just the pond bed enough to keep silhouettes legible.
      bed: 1 - sunrise + after,
      bedShade: (deep + first) * (0.86 + 0.14 * moonlight) + late * 0.67,
      first: direct * first,
      dawn: direct * sunrise * (1 - smooth(dawn, rise + 2.4, hour)),
      afternoon: direct * bands.afternoon,
      slant: direct * bands.slant,
      dusk: direct * bands.dusk,
      twilight: direct * late,
    };
  }

  return { previews, dayArc, resolve };
});
