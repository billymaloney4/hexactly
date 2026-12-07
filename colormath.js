// ColorMath — hex <-> RGB, sRGB <-> linear, RGB -> Lab (D65), CIEDE2000
// distance, distance -> score, and HSB -> RGB. Direct port of
// ColorMath.swift. Everything here works in the 0...1 RGB range.

const ColorMath = (() => {
  // ---- Hex <-> RGB ----

  function rgbFromHex(hex) {
    let cleaned = hex.trim();
    if (cleaned.startsWith('#')) cleaned = cleaned.slice(1);
    const value = parseInt(cleaned, 16);
    const didParse = !Number.isNaN(value) && cleaned.length === 6;
    if (!didParse) {
      console.warn(`[HEXact][ColorMath] malformed hex string: "${hex}" — falling back to black`);
    }
    const v = didParse ? value : 0;
    return {
      r: ((v & 0xff0000) >> 16) / 255,
      g: ((v & 0x00ff00) >> 8) / 255,
      b: (v & 0x0000ff) / 255,
    };
  }

  function hexFromRgb(rgb) {
    const r = Math.round(rgb.r * 255);
    const g = Math.round(rgb.g * 255);
    const b = Math.round(rgb.b * 255);
    const toHex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  // ---- HSB -> RGB ----

  function rgbFromHsb(hue, saturation, brightness) {
    let wrapped = hue % 360;
    if (wrapped < 0) wrapped += 360;
    const h = wrapped / 60;
    const c = brightness * saturation;
    const x = c * (1 - Math.abs((h % 2) - 1));
    const m = brightness - c;
    let r1 = 0, g1 = 0, b1 = 0;
    if (h < 1) { r1 = c; g1 = x; b1 = 0; }
    else if (h < 2) { r1 = x; g1 = c; b1 = 0; }
    else if (h < 3) { r1 = 0; g1 = c; b1 = x; }
    else if (h < 4) { r1 = 0; g1 = x; b1 = c; }
    else if (h < 5) { r1 = x; g1 = 0; b1 = c; }
    else { r1 = c; g1 = 0; b1 = x; }
    return { r: r1 + m, g: g1 + m, b: b1 + m };
  }

  // ---- sRGB <-> linear ----

  function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(c) {
    const clamped = Math.max(0, Math.min(1, c));
    return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  }

  // ---- RGB -> Lab (D65) ----

  function labFromRgb(rgb) {
    const r = srgbToLinear(rgb.r);
    const g = srgbToLinear(rgb.g);
    const b = srgbToLinear(rgb.b);

    const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
    const y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750;
    const z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041;

    const xn = x / 0.95047;
    const yn = y / 1.0;
    const zn = z / 1.08883;

    const delta = 6 / 29;
    const f = (t) => (t > Math.pow(delta, 3) ? Math.cbrt(t) : t / (3 * delta * delta) + 4 / 29);

    const fx = f(xn), fy = f(yn), fz = f(zn);
    const L = 116 * fy - 16;
    const a = 500 * (fx - fy);
    const bVal = 200 * (fy - fz);
    return { L, a, b: bVal };
  }

  // ---- CIEDE2000 ----

  function deltaE2000(lab1, lab2) {
    const L1 = lab1.L, a1 = lab1.a, b1 = lab1.b;
    const L2 = lab2.L, a2 = lab2.a, b2 = lab2.b;
    const kL = 1, kC = 1, kH = 1;

    const c1 = Math.sqrt(a1 * a1 + b1 * b1);
    const c2 = Math.sqrt(a2 * a2 + b2 * b2);
    const cBar = (c1 + c2) / 2;

    const g = 0.5 * (1 - Math.sqrt(Math.pow(cBar, 7) / (Math.pow(cBar, 7) + Math.pow(25, 7))));
    const a1p = a1 * (1 + g);
    const a2p = a2 * (1 + g);

    const c1p = Math.sqrt(a1p * a1p + b1 * b1);
    const c2p = Math.sqrt(a2p * a2p + b2 * b2);

    const hueAngle = (a, b) => {
      if (a === 0 && b === 0) return 0;
      let angle = Math.atan2(b, a) * 180 / Math.PI;
      if (angle < 0) angle += 360;
      return angle;
    };

    const h1p = hueAngle(a1p, b1);
    const h2p = hueAngle(a2p, b2);

    const deltaLp = L2 - L1;
    const deltaCp = c2p - c1p;

    let deltahp;
    if (c1p * c2p === 0) deltahp = 0;
    else if (Math.abs(h2p - h1p) <= 180) deltahp = h2p - h1p;
    else if (h2p - h1p > 180) deltahp = h2p - h1p - 360;
    else deltahp = h2p - h1p + 360;
    const deltaHp = 2 * Math.sqrt(c1p * c2p) * Math.sin((deltahp * Math.PI) / 360);

    const lBarP = (L1 + L2) / 2;
    const cBarP = (c1p + c2p) / 2;

    let hBarP;
    if (c1p * c2p === 0) hBarP = h1p + h2p;
    else if (Math.abs(h1p - h2p) <= 180) hBarP = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hBarP = (h1p + h2p + 360) / 2;
    else hBarP = (h1p + h2p - 360) / 2;

    const t =
      1 -
      0.17 * Math.cos(((hBarP - 30) * Math.PI) / 180) +
      0.24 * Math.cos(((2 * hBarP) * Math.PI) / 180) +
      0.32 * Math.cos(((3 * hBarP + 6) * Math.PI) / 180) -
      0.2 * Math.cos(((4 * hBarP - 63) * Math.PI) / 180);

    const deltaTheta = 30 * Math.exp(-Math.pow((hBarP - 275) / 25, 2));
    const rc = 2 * Math.sqrt(Math.pow(cBarP, 7) / (Math.pow(cBarP, 7) + Math.pow(25, 7)));
    const sl = 1 + (0.015 * Math.pow(lBarP - 50, 2)) / Math.sqrt(20 + Math.pow(lBarP - 50, 2));
    const sc = 1 + 0.045 * cBarP;
    const sh = 1 + 0.015 * cBarP * t;
    const rt = -Math.sin((2 * deltaTheta * Math.PI) / 180) * rc;

    const termL = deltaLp / (kL * sl);
    const termC = deltaCp / (kC * sc);
    const termH = deltaHp / (kH * sh);

    return Math.sqrt(termL * termL + termC * termC + termH * termH + rt * termC * termH);
  }

  function deltaE(hexA, hexB) {
    const labA = labFromRgb(rgbFromHex(hexA));
    const labB = labFromRgb(rgbFromHex(hexB));
    return deltaE2000(labA, labB);
  }

  // ---- Delta-E -> 0...100 score ----

  function scoreForDeltaE(deltaEValue, k = 20) {
    const raw = 100 * Math.exp(-deltaEValue / k);
    return Math.round(raw);
  }

  return {
    rgbFromHex,
    hexFromRgb,
    rgbFromHsb,
    srgbToLinear,
    linearToSrgb,
    labFromRgb,
    deltaE2000,
    deltaE,
    scoreForDeltaE,
  };
})();
