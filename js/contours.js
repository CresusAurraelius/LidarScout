// ---------- contour lines, drawn on the graphics card ----------
// Shared by index.html and ridgeline.html. Any interval costs the same, so a slider only sets a number.
// Where lines would crowd (far or steep ground) they thin out by fives and every fifth line is heavier.
const CONTOUR_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];   // metres
const CONTOUR_GLSL = `
    float inkLine(float e, float w){ return 1. - min(abs(fract(e - .5) - .5) / max(w, 1e-5), 1.); }
    float contourInkW(float e, float w){         // e = elevation / interval, w = intervals crossed by one pixel; returns 0..1
      w = max(w, 1e-5);
      float k = max(0., log(w * 7.) / log(5.)), a = pow(5., floor(k)), f = fract(k);
      return max(inkLine(e / a, w / a) * (1. - f) * .55, inkLine(e / (a * 5.), 1.5 * w / (a * 5.)) * .8); }
    float contourInk(float e){ return contourInkW(e, fwidth(e)); }
`;

