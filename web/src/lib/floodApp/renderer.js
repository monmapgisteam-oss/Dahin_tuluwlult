// View-side water rendering, shared by the 2D ArcGIS layer view and the 3D SceneView render node.
//
// The solver runs in its own WebGL context. Each frame it packs the visible window of the grid into an
// RGB8 image on its canvas (depth 12 bit + flow vector 2×6 bit, or max depth + arrival time); this module
// uploads that canvas into the view's context and draws coloured water, flow tracers and (2D) hillshade.
import { program } from './solver.js';

const DECODE = `
uniform sampler2D uEnc;      // packed window image
uniform vec4 uWin;           // window in grid cells: x0, y0, x1, y1
uniform vec2 uEncSize;       // used pixels of the packed image
uniform vec2 uEncTex;        // full texture size
uniform int uMode;           // 0 depth, 1 speed, 2 hazard, 3 max depth, 4 arrival
uniform float uThr, uOpacity, uTmax;
uniform float uCell;         // mercator metres per grid cell
uniform int uStyle;          // depth mode look: 0 analysis colours, 1 realistic water, 2 animated (game-like) water
uniform float uTime;         // seconds, drives ripples
uniform vec3 uSun;           // direction towards the sun
uniform int uArrows;         // 1 = draw flow-direction arrows on the water
uniform usampler2D uFB;      // fine (10 m) building raster
uniform vec3 uFB3;           // window origin on the fine grid x, y; cells per solver cell
uniform usampler2D uB;       // solver-cell building mask (walls — depth there is always 0)
uniform vec2 uGrid;
ivec3 raw(ivec2 p){ return ivec3(round(texelFetch(uEnc, clamp(p, ivec2(0), ivec2(uEncSize) - 1), 0).rgb * 255.0)); }
float depthOf(ivec3 r){ return float((r.x << 4) | (r.y >> 4)) / 100.0; }
vec2 velOf(ivec3 r){
  vec2 q = (vec2(float(((r.y & 15) << 2) | (r.z >> 6)), float(r.z & 63)) - 32.0) / 31.0;
  return sign(q) * q * q * 8.0;
}
float arrOf(ivec3 r){ return float(((r.y & 15) << 8) | r.z); }   // minutes, 4095 = never
vec2 encPos(vec2 g){ return (g - uWin.xy) / (uWin.zw - uWin.xy) * uEncSize; }
float depthAt(vec2 g){                     // bilinear depth
  vec2 p = encPos(g) - 0.5; ivec2 i = ivec2(floor(p)); vec2 t = p - vec2(i);
  return mix(mix(depthOf(raw(i)), depthOf(raw(i + ivec2(1, 0))), t.x),
             mix(depthOf(raw(i + ivec2(0, 1))), depthOf(raw(i + ivec2(1, 1))), t.x), t.y);
}
ivec3 rawAt(vec2 g){ return raw(ivec2(floor(encPos(g)))); }
// Барилгыг тооцсон гүн (хэрэглэгч 2026-10-09: "байшингийн гадна тал хайрцаглагдаад бн"). Барилгын нүдэнд
// (хана) гүн үргэлж 0 тул энгийн билинейр нь усыг бүтэн нэг нүдээр фасад руу аажим 0 болгож, ирмэг нь
// нүд нүдээрээ шатлагдаж байв. Барилгын нүдэн дээрх булангуудыг холилтоос ХАСНА — ус гүнээ фасад хүртэл
// хадгална; барилгын дотор (бүх булан хана) 0 — тэнд Esri-ийн барилгын олон өнцөгт усыг дардаг.
float bldEnc(ivec2 i){
  vec2 g = uWin.xy + (vec2(i) + 0.5) * (uWin.zw - uWin.xy) / uEncSize;
  return texelFetch(uB, clamp(ivec2(floor(g)), ivec2(0), ivec2(uGrid) - 1), 0).r > 0u ? 1.0 : 0.0;
}
float depthAtW(vec2 g){
  vec2 p = encPos(g) - 0.5; ivec2 i = ivec2(floor(p)); vec2 t = p - vec2(i);
  vec4 w = vec4((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y);
  w *= 1.0 - vec4(bldEnc(i), bldEnc(i + ivec2(1, 0)), bldEnc(i + ivec2(0, 1)), bldEnc(i + ivec2(1, 1)));
  float sw = w.x + w.y + w.z + w.w;
  if (sw <= 1e-4) return 0.0;
  return (w.x * depthOf(raw(i)) + w.y * depthOf(raw(i + ivec2(1, 0))) + w.z * depthOf(raw(i + ivec2(0, 1))) + w.w * depthOf(raw(i + ivec2(1, 1)))) / sw;
}
vec2 velAt(vec2 g){                        // bilinear flow vector
  vec2 p = encPos(g) - 0.5; ivec2 i = ivec2(floor(p)); vec2 t = p - vec2(i);
  return mix(mix(velOf(raw(i)), velOf(raw(i + ivec2(1, 0))), t.x), mix(velOf(raw(i + ivec2(0, 1))), velOf(raw(i + ivec2(1, 1))), t.x), t.y);
}
bool inWin(vec2 g){ return all(greaterThanEqual(g, uWin.xy)) && all(lessThan(g, uWin.zw)); }

vec3 ramp(float x, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, vec4 s){
  if (x < s.x) return mix(a, b, clamp(x / s.x, 0.0, 1.0));
  if (x < s.y) return mix(b, c, (x - s.x) / (s.y - s.x));
  if (x < s.z) return mix(c, d, (x - s.y) / (s.z - s.y));
  return mix(d, e, clamp((x - s.z) / (s.w - s.z), 0.0, 1.0));
}
// Бөөрөлжүүт: «Дээд гүн» — шатлалтай ангилал, «Үерт өртсөн барилга»-ийн хилтэй ижил (impact.js CLASSES):
// 0.1–0.3 гудамж, хашаа · 0.3–0.5 орцоор ус орно · 0.5–1 нэгдүгээр давхар · > 1 м ноцтой. Цэнхэр — бүсийн улбар шар хилтэй давхцахгүй.
vec3 maxDepthCol(float d){
  return d < 0.3 ? vec3(0.62, 0.83, 1.0) : d < 0.5 ? vec3(0.29, 0.62, 0.94) : d < 1.0 ? vec3(0.12, 0.37, 0.82) : vec3(0.17, 0.10, 0.55);
}
vec3 depthCol(float d){ return ramp(d, vec3(0.62, 0.92, 1.0), vec3(0.25, 0.68, 1.0), vec3(0.08, 0.40, 0.90), vec3(0.05, 0.18, 0.65), vec3(0.22, 0.05, 0.45), vec4(0.3, 1.0, 2.0, 4.0)); }
vec3 speedCol(float v){ return ramp(v, vec3(0.25, 0.60, 1.0), vec3(0.20, 0.85, 0.55), vec3(1.0, 0.86, 0.2), vec3(1.0, 0.35, 0.15), vec3(0.70, 0.0, 0.35), vec4(0.5, 1.5, 3.0, 5.0)); }
vec3 hazardCol(float hr){
  if (hr < 0.75) return vec3(1.0, 0.92, 0.35);
  if (hr < 1.25) return vec3(1.0, 0.60, 0.15);
  if (hr < 2.0) return vec3(0.93, 0.20, 0.15);
  return vec3(0.55, 0.04, 0.28);
}
vec3 timeCol(float t){ float x = clamp(t / max(uTmax, 1.0), 0.0, 1.0);
  return ramp(x, vec3(0.85, 0.05, 0.25), vec3(1.0, 0.45, 0.1), vec3(1.0, 0.9, 0.3), vec3(0.3, 0.8, 0.9), vec3(0.2, 0.3, 0.9), vec4(0.15, 0.35, 0.6, 1.0)); }
float hash2(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
#if defined(BANK_SKY) || (defined(FLOOD_RAPIDS) && defined(WATER_3D))
// One daylight field for the low horizon and the water reflecting it.
vec3 bankSky(vec3 ray, vec3 sun) {
  float altitude = max(ray.z, 0.0);
  float warmth = pow(max(0.0, dot(ray, sun)), 5.0);
  vec3 horizon = mix(vec3(0.66, 0.755, 0.83), vec3(0.97, 0.83, 0.67), warmth);
  vec3 zenith = vec3(0.065, 0.205, 0.41);
  vec3 sky = mix(horizon, zenith, 1.0 - exp(-3.1*altitude));
  vec2 p = ray.xy * 2.55 / (altitude + 0.105);
  float cloud = 0.53*vnoise(p) + 0.29*vnoise(p*2.17 + 8.6) + 0.18*vnoise(p*5.31);
  sky = mix(sky, vec3(0.87, 0.88, 0.89), 0.73*smoothstep(0.42, 0.76, cloud)*smoothstep(0.0, 0.15, altitude));
  return sky + vec3(1.0, 0.89, 0.69) * (0.25*warmth + 0.65*pow(max(0.0, dot(ray, sun)), 95.0));
}
#endif
vec2 ripple(vec2 m){ float a = vnoise(m); return vec2(vnoise(m + vec2(0.5, 0.0)) - a, vnoise(m + vec2(0.0, 0.5)) - a) * 2.0; }
// realistic water: depth-tinted body, sky reflection (Fresnel), sun glint, ripples advected by the flow, foam on fast water
vec4 realWater(vec2 g, float d, vec2 v, vec3 V){
  vec2 m = vec2(g.x, -g.y) * uCell;
  vec2 drift = v * uTime;
  float sp = length(v);
  vec2 grad = ripple(m * 0.25 - drift * 0.25) * 0.7 + ripple(m * 0.8 + vec2(uTime * 0.35, uTime * 0.21)) * 0.3;
  vec3 N = normalize(vec3(-grad * (0.18 + clamp(sp * 0.25, 0.0, 0.6)), 1.0));
  vec3 shallow = vec3(0.20, 0.36, 0.44), deep = vec3(0.03, 0.08, 0.21);
  vec3 body = mix(shallow, deep, smoothstep(0.0, 1.6, d));
  vec3 sky = vec3(0.58, 0.68, 0.80);
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 H = normalize(normalize(uSun) + V);
  float spec = pow(max(dot(N, H), 0.0), 140.0) * 1.6;
  vec3 c = mix(body, sky, F * 0.75) + spec * vec3(1.0, 0.96, 0.86);
  float foam = smoothstep(1.2, 3.5, sp) * smoothstep(0.45, 0.8, vnoise(m * 0.9 - drift * 0.6));
  c = mix(c, vec3(0.92, 0.94, 0.95), foam * 0.6);
  float al = smoothstep(uThr, uThr * 2.0 + 0.02, d) * mix(0.78, 0.96, clamp(d / 0.8, 0.0, 1.0)) * uOpacity;
  return vec4(c * al, al);
}
// screen-space derivatives only exist in fragment shaders (DECODE is also compiled into vertex shaders)
float gPx = -1.0;                // 3D: metres per pixel from camera distance (set in FS_3D main)
#ifdef FRAG
// 2D: screen derivative. 3D: isotropic size from distance, so grazing angles don't smear the pattern
float pxSize(vec2 m){ return gPx > 0.0 ? gPx : max(length(fwidth(m)), 1e-3); }
#else
float pxSize(vec2 m){ return 1.0; }
#endif
// animated, game-like water: bright turquoise body, white foam streaks stretched along the flow and moving
// with it, ripples on still water, foam along the shore. Feature sizes grow with the
// on-screen pixel size, so zoomed-out views don't turn into noise.
// share of building under grid position g, smoothed over the fine cells (water is never drawn on a footprint)
float bldMask(vec2 g){
  vec2 f = uFB3.xy + g * uFB3.z - 0.5;
  ivec2 i = ivec2(floor(f)); vec2 t = smoothstep(0.25, 0.75, f - vec2(i));
  ivec2 s = textureSize(uFB, 0) - 1;
  float a = texelFetch(uFB, clamp(i, ivec2(0), s), 0).r > 0u ? 1.0 : 0.0;
  float b = texelFetch(uFB, clamp(i + ivec2(1, 0), ivec2(0), s), 0).r > 0u ? 1.0 : 0.0;
  float c = texelFetch(uFB, clamp(i + ivec2(0, 1), ivec2(0), s), 0).r > 0u ? 1.0 : 0.0;
  float d = texelFetch(uFB, clamp(i + ivec2(1, 1), ivec2(0), s), 0).r > 0u ? 1.0 : 0.0;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
// Flow as drawn: the solver's velocity (one value per 10-20 m cell) bent around the 10 m building footprints.
// Near a wall the component pointing into the building is removed and the speed kept, so streaks and arrows
// slide along facades and turn round corners instead of running through them.
vec2 bendFlow(vec2 g, vec2 v){
  if (uFB3.z <= 0.0) return v;
  float sp = length(v);
  if (sp < 1e-4) return v;
  vec2 n = vec2(0.0);
  for (int k = 1; k <= 2; k++) {               // building gradient at two radii (10 m, 20 m): smooth, reaches further
    float r = float(k) / uFB3.z;
    n += vec2(bldMask(g + vec2(r, 0.0)) - bldMask(g - vec2(r, 0.0)), bldMask(g + vec2(0.0, r)) - bldMask(g - vec2(0.0, r))) / float(k);
  }
  float ln = length(n);
  if (ln < 0.05) return v;
  n /= ln;                                    // points into the building
  float into = dot(v, n);
  if (into <= 0.0) return v;                  // already moving away from the wall
  vec2 t = v - n * into;
  float lt = length(t);
  vec2 tang = lt > 1e-4 ? t / lt : vec2(-n.y, n.x);
  float w = clamp(ln * 1.5, 0.0, 1.0);        // full effect right at the facade, fading over ~20 m
  return mix(v, tang * sp, w);
}
vec2 flowAt(vec2 g){ return bendFlow(g, velAt(g)); }
// value noise with its analytic gradient (x: value, yz: d/dp) — one evaluation gives a surface normal
vec3 vnoiseD(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
  float a = hash2(i), b = hash2(i + vec2(1, 0)), c = hash2(i + vec2(0, 1)), d = hash2(i + vec2(1, 1));
  float k1 = b - a, k2 = c - a, k4 = a - b - c + d;
  return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
}
#ifdef FLOOD_RAPIDS
// Гидравликийн торыг өөрчлөхгүй. Ойроос харах үед нэг том давалгааг
// эрэг рүү намсган торон дээр өргөнө. Орой, гэрэл, хөөс нэг фазтай.
uniform float uAtBank; // 1 at human height, fading to 0 in aerial and analysis views
const float WAVE_M = 6.4;
float riverMotion(float speed) { return smoothstep(0.004, 0.085, speed); }

// Газарт бэхэлсэн дөрвөн чиглэлийн жинг урсгалын вектороор сонгоно.
// Тохойд чиглэл өөрчлөгдөхөд фаз тасрахгүй. x = өндөр, yz = налуу.
vec3 riverWave(vec2 p, vec2 dir) {
  const vec4 east  = vec4(1.0, 0.707107, 0.0, -0.707107);
  const vec4 north = vec4(0.0, 0.707107, 1.0,  0.707107);
  vec4 projection = east*dir.x + north*dir.y;
  vec4 weight = projection * projection;
  weight = weight * weight * (2.0/3.0);
  vec3 bend = vnoiseD(p * 0.82);
  vec3 eddy = vnoiseD(p * 1.31 + vec2(2.7, 9.1));
  vec4 k = vec4(6.28, 7.64, 5.78, 8.15) * sign(projection);
  vec4 x = (p.x*east + p.y*north)*k;
  vec4 across = (p.y*east - p.x*north)*k;
  vec4 phase = x + 3.85*bend.x + 1.7*eddy.x - 6.2831853*fract(uTime*vec4(0.55, 0.64, 0.48, 0.69));
  // The shorter swell crosses the main crest at an angle. Evaluate both
  // heights and derivatives so the surface and moving reflections agree.
  vec4 shoulder = 1.47*x + 0.79*across + 2.8*eddy.x - 6.2831853*fract(uTime*vec4(0.83, 0.94, 0.72, 1.04));
  vec4 s = sin(phase), ds = weight * cos(phase) * (0.82 + 0.52*s);
  vec4 ds2 = weight * 0.32 * cos(shoulder);
  float rise = dot(weight, 0.82*s + 0.26*(s*s - 0.5) + 0.32*sin(shoulder));
  vec4 slope = k*(ds + 1.47*ds2);
  vec2 grad = vec2(dot(slope,east),dot(slope,north))
            + 0.79*vec2(-dot(k*ds2,north),dot(k*ds2,east))
            + 3.157*bend.yz*dot(ds,vec4(1.0))
            + 1.31*eddy.yz*dot(1.7*ds + 2.8*ds2, vec4(1.0));
  return vec3(rise, grad / 6.2831853);
}
#endif
#if defined(WATER_3D) || defined(FLOOD_RAPIDS)
uniform float uGroundScale; // physical metres / Mercator metre
uniform int uFlowValid;     // max-depth/arrival encodings do not contain a velocity
#endif
#ifdef FLOOD_RAPIDS
// A cubic B-spline softens the staircase along 10–20 m cells. Weight direction
// by flow depth so opposing bank runoff feeds into the main current. The original
// wet mask and mesh elevation still use depthAtW, including at buildings.
vec4 streamWeights(float t) {
  float s = 1.0 - t;
  return vec4(s*s*s, 4.0 - 6.0*t*t + 3.0*t*t*t, 4.0 - 6.0*s*s + 3.0*s*s*s, t*t*t) / 6.0;
}
vec4 streamDerivative(float t) {
  float s = 1.0 - t;
  return vec4(-0.5*s*s, 1.5*t*t - 2.0*t, 2.0*s - 1.5*s*s, 0.5*t*t);
}
vec3 streamSample(vec2 g, out float curvature) {
  vec2 p = encPos(g) - 0.5;
  ivec2 base = ivec2(floor(p)) - 1;
  vec4 wx = streamWeights(fract(p.x)), wy = streamWeights(fract(p.y));
  vec4 dx = streamDerivative(fract(p.x)), dy = streamDerivative(fract(p.y));
  vec3 sum = vec3(0.0);
  mat2 grad = mat2(0.0);
  for (int j=0; j<4; j++) for (int i=0; i<4; i++) {
    ivec3 r = raw(base + ivec2(i,j));
    float h = min(depthOf(r), 0.065);
    vec2 flux = h * velOf(r);
    sum += wx[i]*wy[j] * vec3(flux, h);
    grad += mat2(flux * (dx[i]*wy[j]), flux * (wx[i]*dy[j]));
  }
  // Directional derivative of the unit tangent. The grid Y axis points south.
  float magnitude = max(length(sum.xy), 1e-6);
  vec2 tangent = sum.xy / magnitude;
  vec2 metres = uCell * uGroundScale * (uWin.zw - uWin.xy) / uEncSize;
  curvature = dot(vec2(tangent.y, -tangent.x), grad * (tangent/metres)) / magnitude;
  return vec3(sum.xy / max(sum.z, 1e-5), sum.z);
}

float shoreDetail(float px) {
  return uStyle == 1 && uFlowValid == 1 ? 1.0 - smoothstep(0.42, 2.1, px) : 0.0;
}

// Sample the same current at a mesh vertex and at a fragment, including
// bends and the wall mask. Depth used by the solver is never displaced.
vec2 surfaceVelocity(vec2 g, float d, vec2 velocity, float shore, out float streamDepth, out float curvature) {
  streamDepth = d;
  curvature = 0.0;
  if (d < 0.14 && (shore > 0.0 || dot(velocity, velocity) > 0.0)) {
    vec3 stream = streamSample(g, curvature);
    float shallow = 1.0 - smoothstep(0.065, 0.14, d);
    float weight = shallow * smoothstep(0.0, 0.025, length(velocity));
    velocity = mix(velocity, stream.xy, weight);
    // Keep the visual depth continuous across the centimetre-encoded
    // cells even where flow slows down. The wet mask still uses d.
    float depthWeight = mix(weight, 0.85*shallow, shore);
    streamDepth = mix(d, stream.z, depthWeight);
    curvature *= weight;
  }
  return bendFlow(g, velocity) * vec2(1.0, -1.0);
}

// Use one gradual optical transition for body colour, normal detail,
// and wave relief. It affects neither the water level nor its extent.
float waterFill(float depth) {
  return 1.0 - exp(-65.0*max(0.0, depth-uThr));
}

// Signed distance on the wet side of the bilinear waterline. A shallow
// sheet and a steep bore have the same narrow contact with the ground.
// Only velocity into the bank piles water up, not flow along the channel.
struct Waterline {
  float distanceM;
  float film;
  float width;
  float push;
  float roll;
  float slope;
};

Waterline waterline(vec2 g, vec2 m, float d, vec2 velocity) {
  Waterline edge = Waterline(100.0, 1.0, 0.4, 0.0, 0.0, 0.0);
  if (d >= 0.32) return edge;
  // The gradient of a bilinear patch jumps at a cell boundary. Sample
  // across the join in metres and check that the profile reaches dry land.
  const float radius = 2.45;
  vec2 stepG = vec2(radius / (uCell*uGroundScale), 0.0);
  float w = depthAtW(g-stepG), e = depthAtW(g+stepG);
  float n = depthAtW(g-stepG.yx), s = depthAtW(g+stepG.yx);
  float low = min(min(w,e), min(n,s));
  vec2 grad = vec2(w-e, s-n) / (2.0*radius);
  float slope = length(grad);
  float fadeDepth = max(0.005, slope*1.15);
  if (slope < 1e-7 || low > uThr + fadeDepth) return edge;
  // Favour the downhill side on shelves below a steep bank.
  vec2 fall = max(vec2(0.0), d-vec2(min(w,e), min(s,n))) / radius;
  vec2 outward = normalize(grad + sign(grad)*min(fall, abs(grad)*3.0));
  // Bracket the actual wet contour on the outside of the slope. A
  // deeper cell behind a very shallow shelf would otherwise pull that
  // shelf off the crest. Refine only the first two metres of shore.
  vec2 across = vec2(outward.x, -outward.y) / (uCell*uGroundScale);
  float offset = (d-uThr)/slope;
  if (offset < 3.25) {
    float lo = 0.0, hi = 2.0, wet = d;
    float dry = depthAtW(g + hi*across);
    if (dry <= uThr) {
      for (int i=0; i<2; ++i) {
        float mid = 0.5*(lo+hi);
        float h = depthAtW(g + mid*across);
        if (h > uThr) { lo = mid; wet = h; }
        else { hi = mid; dry = h; }
      }
      offset = mix(lo, hi, (wet-uThr)/max(wet-dry, 1e-7));
    } else {
      offset = 2.0 + min((dry-uThr)/slope, 3.0);
    }
  }
  float dist = offset + 4.0*smoothstep(uThr, uThr+fadeDepth, low);
  if (dist > 5.0) return edge;
  // Anchor the irregular toe to the ground. Only changes in the depth
  // field can move it. Neither the flow vector nor the clock sets coverage.
  float broad = vnoise(m*0.40 + vec2(2.1, 8.2));
  float fine = vnoise(m*1.06 + vec2(4.7, 1.3));
  float inlet = smoothstep(0.16, 0.86, 0.79*broad + 0.21*fine);
  float inset = 0.025 + 0.87*inlet;
  edge.distanceM = dist - inset;
  edge.film = smoothstep(0.0, inset+0.09, dist);
  edge.slope = slope;
  float drop = smoothstep(0.0005, 0.024, slope);
  edge.width = (0.39 + 0.55*drop) * (1.16 - 0.34*inlet);

  // Sample the incoming current on the wet side of the front.
  vec2 feed = velAt(g - across*max(0.0, 1.85-offset)) * vec2(1.0, -1.0);
  float forward = dot(feed, outward);
  float moving = riverMotion(length(feed)) * smoothstep(0.0, 0.004, length(velocity));
  float advance = moving * smoothstep(0.015, 0.38, forward);
  float push = advance * (0.44 + 0.56*smoothstep(0.15, 1.45, forward));

  // The bank is at x = 0. Both crests travel from positive x to zero,
  // breaking there. Offset their arrival along the bank in world metres.
  vec2 foot = m + outward*offset;
  vec2 delay = vec2(vnoise(foot*0.43 + vec2(3.1, 7.2)), vnoise(foot*0.91));
  float x = edge.distanceM / edge.width;
  vec2 phase = fract(uTime*vec2(0.48, 0.73)) + x*vec2(0.34, 0.56)
             + vec2(1.1*delay.x + 0.19*delay.y, 0.86*delay.y + 0.37*delay.x);
  vec2 crests = smoothstep(vec2(-0.12), vec2(1.0), sin(6.2831853*phase));
  float surge = crests.x + (1.0-crests.x)*0.60*crests.y;
  edge.push = min(1.0, push*(0.35 + 0.74*surge) + moving*surge*(0.34 - 0.12*inlet));
  float envelope = smoothstep(0.0, 0.62, x) * (1.0-smoothstep(0.92, 2.85, x));
  edge.roll = envelope * (0.24 + 0.76*moving*surge);
  return edge;
}

// World-anchored octaves. Both passes use the undisplaced camera distance.
float waveLength(float px, float depth) {
  return max(mix(WAVE_M, 1.85, uAtBank), 51.2*px) * (1.0 + 0.48*smoothstep(0.09, 0.55, depth));
}
vec2 waveScale(float wavelength) {
  float level = log2(wavelength / WAVE_M);
  return vec2(WAVE_M * exp2(floor(level)), smoothstep(0.0, 1.0, fract(level)));
}
vec3 waveProfile(vec2 p, vec2 dir, float blend) {
  vec3 wave = riverWave(p, dir);
  if (blend > 0.0)
    wave = mix(wave, riverWave(p*0.5, dir), blend) * inversesqrt(1.0 - 2.0*blend*(1.0-blend));
  return wave;
}
#ifdef WATER_3D
in vec4 vRelative;
in vec2 vRelief;
in float vThickness;
vec2 gMeshSlope;
float gFootprint;
float gRange;
uniform sampler2D uScene;
uniform vec4 uViewport;
uniform mat4 uMVP;
#else
out vec4 vRelative;
out vec2 vRelief;
out float vThickness;
#endif
#endif
#ifdef WATER_3D
vec3 gSurfaceNormal = vec3(0.0, 0.0, 1.0);

#ifdef FLOOD_RAPIDS
// Sample along the flow tangent to stretch the
// small bubbles into broken, elongated streaks without rotating world UVs.
vec4 riverNoise(vec2 p, vec2 dir) {
  vec3 swell = vnoiseD(p * 0.49);
  p += 0.28 * swell.yz;
  float a = vnoise(p);
  mat2 rot = mat2(1.72, 1.36, -1.36, 1.72);
  vec2 q = rot * p + 0.68*a;
  float b = vnoise(q);
  vec2 fine = 1.85*q + 0.73*b + 3.7;
  float c = vnoise(fine);
  vec2 tangent = rot * dir * 0.32;
  float ribbon = 0.42*c + 0.29*(vnoise(fine - tangent) + vnoise(fine + tangent));
  float fleck = vnoise(2.07*fine + 0.77*c);
  return vec4(0.32*swell.x + 0.51*a + 0.17*b, 0.62*b + 0.38*c,
              0.56*c + 0.44*fleck, 0.72*ribbon + 0.28*b);
}

// Centered, curved backtrace. Positive and negative ages keep transport
// short at bends. Both texture resolutions see exactly the same distance.
vec2 streamOffset(vec2 dir, float distanceM, float curvature) {
  float arc = clamp(distanceM * curvature, -1.2, 1.2);
  return distanceM * ((1.0 - arc*arc/6.0)*dir - 0.5*arc*vec2(-dir.y, dir.x));
}

vec4 riverBand(vec2 p, vec2 dir, vec2 shiftA, vec2 shiftB, vec2 seedA, vec2 seedB, vec2 weights) {
  vec4 a = riverNoise(p - shiftA + seedA, dir);
  vec4 b = riverNoise(p - shiftB + seedB, dir);
  return 0.5 + weights.x*(a - 0.5) + weights.y*(b - 0.5);
}

// Centimetre-scale ripples travel in short, overlapping patches. Limit
// the backtrace in bends so the pattern never stretches with elapsed time.
vec4 bankRipples(vec2 m, vec2 velocity, vec2 dir, float fine) {
  vec2 tick = uTime * 0.58 + vec2(0.0, 0.5);
  vec2 age = fract(tick) - 0.5;
  vec2 w = normalize(0.5 + 0.5*cos(age*6.2831853));
  vec4 detail = vec4(0.0);
  for (int i = 0; i < 2; i++) {
    vec2 p = (m - velocity * (age[i]/0.58)) * 3.85 + mod(floor(tick[i])*vec2(7.0, 13.0), 121.0) + 17.0*float(i);
    // Distort only the local noise, since rotating absolute map coordinates
    // as flow turns would move the pattern kilometres away.
    p += 0.38 * dir * (vnoise(p*0.63) - 0.5);
    vec3 broad = vnoiseD(p);
    mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
    vec3 small = vnoiseD(turn*p*2.86 + 0.55*broad.x);
    vec2 q = p*8.63 + vec2(broad.x, small.x) * 1.2;
    vec3 speck = vnoiseD(q);
    float fleck = 0.6*speck.x + 0.4*vnoise(turn*q*2.85);
    vec2 slope = broad.yz + fine*(0.74*(small.yz*turn) + 0.44*speck.yz);
    detail += w[i]*vec4(0.47*broad.x + 0.53*small.x - 0.5,
                       slope - 0.34*dir*dot(slope, dir), fleck - 0.5);
  }
  return detail;
}

// Compact wet contact, a translucent leading face and broken whitewater.
// Render inside the original mask. Fade subpixel detail in grazing views.
vec4 washEdge(vec3 color, float density, Waterline edge, vec2 m, float d, vec4 band, float speed, float resolved, float fill) {
  float motion = riverMotion(speed);
  float dist = edge.distanceM;
  float influence = resolved * (1.0 - smoothstep(0.028, 0.12, d));
  color *= mix(vec3(1.0), vec3(0.50, 0.64, 0.78), (1.0 - uAtBank) * influence);
  float x = dist / edge.width;
  float rim = 1.0 - smoothstep(0.7, 3.0, x);
  float toe = 1.0 - smoothstep(0.09, 0.65, x);
  float push = edge.push;
  float foam = 0.0;
  if (dist < 5.0 && resolved > 0.0) {
    float detail = 1.0 - smoothstep(0.06, 0.85, gFootprint);
    float roughness = vnoise(3.4*m + 1.9*band.xy);
    float spray = vnoise(12.8*m + 2.1*band.yz + roughness);
    float lobe = x + (0.5-roughness)*0.81 + 0.52*(band.y-band.w);
    float lace = 1.0-smoothstep(0.035, 0.19, abs(lobe-0.63));
    float froth = smoothstep(0.48, 0.69, 0.44*band.y + 0.35*spray + 0.21*roughness);
    foam = (0.17*motion + 0.72*push) * (lace*(0.34 + 0.77*froth) + edge.roll*(0.04 + 0.67*froth));
    foam *= mix(0.25, 1.0, detail);
  }
  // Optical absorption at the toe, with a small glint running across the
  // crest. The wash stays transparent enough to reveal the bed below it.
  vec3 wet = mix(color, vec3(0.009, 0.101, 0.154), 0.16 + 0.14*toe);
  wet += vec3(0.036, 0.109, 0.138)*edge.roll*(0.4+0.8*push)*band.x;
  wet *= 1.0 - 0.25*toe + edge.roll*(0.14 + 0.30*push);
  color = mix(color, wet, resolved*rim);
  // Small reflected streaks follow the lip even where the current runs
  // along a bank and the wave is too weak to break into whitecaps.
  float shine = smoothstep(0.47, 0.71, 0.51*band.y + 0.49*band.z);
  color += vec3(0.15, 0.26, 0.31)*edge.roll*shine*motion*resolved;
  color = mix(color, vec3(0.81, 0.96, 1.0), resolved*min(foam, 0.91));
  float aa = clamp(0.86*gFootprint, 0.025, 1.1);
  float coverage = smoothstep(0.0, aa + 0.085, dist);
  // The lip and the water behind it share opacity, so a crest can
  // brighten the surface without leaving a transparent trough behind.
  // At eye level the light travels farther through the sheet.
  float top = 0.28 + 0.72*fill*(0.22 + 0.78*fill);
  float sheet = mix(top, 0.41 + 0.59*fill*(2.0-fill), uAtBank);
  float body = mix(min(1.0, density + min(0.12, foam)*coverage), sheet, influence);
  float filmAmount = (1.0-coverage) * resolved;
  color = mix(color, vec3(0.012, 0.019, 0.021), 0.88*filmAmount);
  float contact = mix(0.15*edge.film, sheet, coverage);
  float toeMask = resolved * (1.0-smoothstep(aa+0.09, aa+0.32, dist));
  return vec4(color, mix(body, contact, toeMask));
}

// Shoreline optics in linear light. Only d controls wet coverage. The
// suspended sediment below is a visual cue, not a simulated concentration.
vec4 bankWater(vec3 V, vec3 L, vec2 m, vec2 velocity, vec2 dir, float d,
               vec2 slope, vec2 chop, float energy, float height, float foam,
               float breaking, float bend, vec4 band, float wavelength, Waterline edge, float detail, float fill) {
  float bodyNoise = band.x;
  float sp = length(velocity);
  float moving = riverMotion(sp);
  float rough = smoothstep(0.18, 1.65, sp);
  float rush = moving * clamp(0.62*breaking + 0.37*rough + 0.25*bend, 0.0, 1.0);
  float h = max(0.0, d + vThickness);
  float shore = 0.18 + 0.82*fill*(2.0-fill);
  float micro = 1.0 - smoothstep(0.035, 0.195, gFootprint);
  float resolved = 1.0 - smoothstep(0.065, 0.46, gFootprint / wavelength);
  float fine = 1.0 - smoothstep(0.008, 0.045, gFootprint);
  vec4 ripples = vec4(0.0);
  if (moving * micro > 0.0) {
    vec2 drift = dir * (0.065 + min(1.65, sp));
    ripples = bankRipples(m, drift, dir, fine);
  }
  vec2 tilt = (0.38*slope + 0.21*gMeshSlope*vRelief.y)*resolved
            + 0.39*chop*mix(micro, resolved, 0.46);
  tilt += ripples.yz * (0.072 + 0.085*rush) * micro * moving;
  tilt *= 0.29 + 0.71*shore;
  vec3 base = normalize(vec3(gSurfaceNormal.xy * mix(0.40, 0.70, rush), gSurfaceNormal.z));
  vec3 N = normalize(base + vec3(tilt, 0.0));
  float nv = clamp(dot(N, V), 0.0, 1.0);
  vec3 R = reflect(-V, N);
  vec3 sky = bankSky(R, L);
  vec3 bank = vec3(0.052, 0.079, 0.099);
  vec3 bed = vec3(0.21, 0.18, 0.11);
  if (uViewport.z > 0.0) {
    // Project a refracted view ray onto the bed; blend at screen edges.
    vec2 uv = (gl_FragCoord.xy - uViewport.xy) / uViewport.zw;
    vec3 T = refract(-V, N, 0.751);
    vec3 ray = -V * gRange + T * (min(h, 0.85) / max(0.4, -T.z));
    vec4 hit = uMVP * vec4(ray.xy / uGroundScale, ray.z, 0.0);
    vec2 shift = clamp(0.5 + 0.5*hit.xy/max(0.001,hit.w) - uv, vec2(-0.042), vec2(0.042));
    vec3 bottom = textureLod(uScene, clamp(uv + shift, 0.0, 1.0), 0.0).rgb;
    bed = pow(bottom, vec3(2.2));

    // Reflect the opposite bank and distant relief where they are visible.
    // Use the shared sky radiance for directions outside the viewport.
    vec4 projected = uMVP * vec4(R.xy / uGroundScale, R.z, 0.0);
    vec2 st = 0.5 + 0.5*projected.xy/max(0.001, projected.w);
    vec2 border = min(st, 1.0 - st);
    float valid = smoothstep(0.01, 0.08, min(border.x, border.y));
    vec3 distant = pow(textureLod(uScene, clamp(st, 0.0, 1.0), 0.0).rgb, vec3(2.2));
    bank = mix(bank, distant, 0.18*valid);
    sky = mix(sky, distant, valid * (1.0 - smoothstep(0.02, 0.17, R.z)) * 0.77);
  }
  // A facet reflecting below the horizon sees adjacent water between the
  // viewer and the bank. Keep that reflection blue on the leeward face.
  bank = mix(vec3(0.012, 0.049, 0.073), bank, smoothstep(-0.195, 0.0, R.z));
  float horizon = smoothstep(-0.063, 0.115, R.z);
  vec3 reflection = mix(bank, sky, horizon);
  // Fast floodwater carries an earthy tint. Quieter areas retain the blue
  // body and a view of the bed, getting darker with optical thickness.
  float silt = smoothstep(0.25, 1.68, sp) * (0.37 + 0.56*rush) * (0.74 + 0.5*bodyNoise);
  vec3 body = mix(vec3(0.020, 0.124, 0.218), vec3(0.004, 0.038, 0.089), smoothstep(0.07, 1.0, h));
  body = mix(body, vec3(0.195, 0.127, 0.062), min(silt, 0.84));
  float path = h / max(0.32, dot(V, gSurfaceNormal));
  float trans = exp(-path * (5.8 + 4.6*silt));
  trans *= 1.0 - (0.12 + 0.34*moving)*shore;
  float light = dot(N,L) - dot(base,L);
  float caustic = clamp(1.0 + micro*moving*0.38*ripples.x + 0.25*energy*height*resolved
                       + 0.76*light + 0.48*dot(tilt,dir), 0.52, 1.62);
  // Let the same blue body tint show through the thinning sheet.
  vec3 transmitted = mix(body, bed*vec3(0.43, 0.56, 0.70), trans) * caustic;
  transmitted = mix(transmitted, vec3(0.014, 0.116, 0.218), 0.30*trans*moving*(1.0-fill));
  float fresnel = 0.021 + 0.86 * pow(1.0 - nv, 5.0);
  fresnel *= (0.62 + 0.38*shore) * (1.0 - 0.20*rush);
  vec3 col = mix(transmitted, reflection*vec3(0.79, 0.91, 1.0), fresnel);
  float sparkle = pow(max(0.0, dot(R, L)), 220.0);
  col += vec3(1.0, 0.93, 0.79) * sparkle * (0.48 + 1.87*micro);
  col += vec3(0.018, 0.053, 0.067) * max(0.0, height) * energy * resolved;
  // Broken flecks collect on the advancing crest, including shallow riffles.
  float flecks = ripples.x + 0.19*(bodyNoise-0.5) + fine*ripples.w*0.85;
  float bubble = smoothstep(0.095, 0.265, flecks);
  float lace = 1.0 - smoothstep(0.006, 0.074, abs(flecks - 0.105));
  float froth = foam * (0.25 + 0.61*rush) * mix(0.34, 0.08 + 1.09*bubble + 0.42*lace, micro) * resolved;
  float whitecaps = smoothstep(0.05, 0.77, height + 0.56*(bodyNoise - 0.5));
  froth += (bubble + 0.25*lace) * micro * rush * (0.10 + whitecaps*0.89);
  froth += micro * smoothstep(0.18, 0.35, ripples.w) * (rush*0.42 + 0.33*foam);
  froth *= 0.40 + 0.60*shore;
  col = mix(col, vec3(0.88, 0.94, 0.97), clamp(froth, 0.0, 0.92));
  float cover = smoothstep(uThr, uThr + 0.006, d);
  cover *= 0.41 + 0.59*smoothstep(uThr, uThr + 0.017, d);
  vec4 wash = washEdge(col, cover, edge, m, d, band, sp, detail, fill);
  col = wash.rgb;
  float alpha = wash.a * uOpacity;
  vec3 rgb = max(vec3(0.0), 1.055 * pow(max(col, vec3(0.0)), vec3(1.0/2.4)) - 0.055);
  return vec4(min(rgb, vec3(1.0))*alpha, alpha);
}

// Холын урсгалыг ойрынх шиг уншигдахаар хээг дэлгэцийн хэмжээнд тааруулна.
// Торын гүн ба өртөлтийн үзүүлэлтүүдэд энэ дүрслэлийн хурдыг ашиглахгүй.
vec4 rapidsWater(vec2 g, vec2 m, float d, vec2 velocity, float px, vec3 V) {
  float streamDepth, curvature;
  float detail = shoreDetail(px);
  velocity = surfaceVelocity(g, d, velocity, detail, streamDepth, curvature);
  float sp = length(velocity);
  vec2 dir = velocity / max(sp, 0.001);
  float moving = riverMotion(sp);
  float fast = smoothstep(0.07, 1.65, sp);
  bool realistic = uStyle == 1 && uFlowValid == 1;
  float fill = detail > 0.0 ? waterFill(streamDepth) : 1.0;
  float bodyDepth = smoothstep(0.012, 0.33, d);
  // Жалгын ус хэдхэн см гүн. Урсацтай голдирлыг нимгэн борооны уснаас ялгана.
  float runoff = smoothstep(0.14, 0.44, sp) * (1.0 - smoothstep(0.010, 0.022, streamDepth));
  float channel = smoothstep(0.006, 0.024, streamDepth + 0.007*runoff) * (1.0 - smoothstep(0.055, 0.30, d));
  float current = channel * moving;
  // Keep the ripple length and transport in metres through every zoom transition.
  float wavelength = waveLength(px, d);
  vec2 scale = waveScale(wavelength);
  float span = scale.x, blend = scale.y;
  vec2 p = m / span;
  float pace = 0.19 + 0.48*sqrt(min(1.0, sp/0.86)) + 0.14*fast;
  float travel = waveLength(px, 0.0) * moving * pace;
  travel = mix(travel, moving * (0.065 + min(1.65, sp)), uAtBank);
  float frequency = 2.45 / span;
  vec4 band;
  vec3 wave = vec3(0.0);
  if (moving > 0.0) {
    // A new patch enters only at zero weight. Soft, equal-power transitions
    // avoid replaying the same foam and preserve contrast through the handoff.
    vec2 phase = uTime*0.5 + vec2(0.0, 0.5);
    vec2 age = fract(phase) * 2.0 - 1.0;
    vec2 weights = normalize(0.5 + 0.5*cos(age*3.14159265));
    vec2 seedA = mod(floor(phase.x)*vec2(17.0, 37.0), vec2(120.0, 72.0));
    vec2 seedB = mod(floor(phase.y)*vec2(47.0, 29.0), vec2(72.0, 120.0)) + vec2(4.8, 6.6);
    vec2 a = streamOffset(dir, travel*age.x, curvature) * frequency;
    vec2 b = streamOffset(dir, travel*age.y, curvature) * frequency;
    band = riverBand(m*frequency, dir, a, b, seedA, seedB, weights);
    wave = waveProfile(p, dir, blend);
    if (blend > 0.0) {
      vec4 farBand = riverBand(m*(0.5*frequency), dir, a*0.5, b*0.5, seedA, seedB, weights);
      float norm = inversesqrt(1.0 - 2.0*blend*(1.0-blend));
      band = 0.5 + (mix(band, farBand, blend) - 0.5) * norm;
    }
  } else {
    band = vec4(0.5);
  }
  band = mix(vec4(0.5), band, smoothstep(0.0, 0.32, moving));
  float energy = moving * (0.36 + 0.64*fast) * (0.35 + 0.65*bodyDepth);
  energy = max(energy, current * (0.69 + 0.28*smoothstep(0.08, 0.53, sp)));
  energy *= mix(1.0, 0.46 + 0.54*fill, detail);
  // Small, faster ripples cross the long heave. Their reflected light travels
  // independently of the foam carried by the surface.
  vec2 chop = (band.xy - 0.5) * (0.20 + 0.36*energy);
  chop += (band.z - 0.5) * vec2(0.10, -0.15);
  mat2 ripple = mat2(14.0, -4.0, 6.0, 13.0);
  vec2 alignment = ripple * dir;
  vec2 phase = 6.2831853*fract(uTime*vec2(0.85, 1.14))*sign(alignment);
  vec2 swell = mix(sin(ripple*p - phase), sin(ripple*(p*0.5) - phase), blend);
  chop += 0.055*energy * smoothstep(vec2(0.0), vec2(7.0), abs(alignment)) * swell;
  chop += 0.26 * energy * (band.x-0.5) * dir;
  // Carry the actual raised crest into thickness, lighting and foam. The
  // analytic gradient preserves the short waves between mesh vertices.
  float height = wave.x*(1.0 - 0.65*vRelief.y) + 0.65*vRelief.x;
  vec2 slope = -0.213 * energy * wave.yz + 0.45*vRelief.y*gMeshSlope;
  vec3 N = normalize(gSurfaceNormal + vec3(chop*0.85 + slope, 0.0));
  vec3 L = normalize(uSun);
  vec3 R = reflect(-V, N);
  vec3 body = mix(vec3(0.048, 0.235, 0.315), vec3(0.002, 0.074, 0.142), smoothstep(0.05, 0.64, d));
  vec3 streamColor = mix(vec3(0.024, 0.148, 0.226), vec3(0.002, 0.054, 0.112), smoothstep(0.010, 0.045, streamDepth));
  body = mix(body, streamColor, channel);
  // The optical path through a crest is longer than through a thin bank.
  // Use the actual vertex displacement while keeping the wet mask on d.
  float path = max(0.0, streamDepth + vThickness) / max(0.38, dot(V, gSurfaceNormal));
  float absorption = moving * (1.0 - exp(-path * mix(2.2, 11.0, channel)));
  body = mix(body, vec3(0.002, 0.031, 0.078), 0.58*absorption);
  float skyMix = smoothstep(-0.06, 0.28, R.z);
  vec3 sky = mix(vec3(0.29, 0.85, 1.0), vec3(0.10, 0.54, 0.99), clamp(R.z, 0.0, 1.0));
  vec3 bank = mix(vec3(0.030, 0.065, 0.021), vec3(0.041, 0.125, 0.140), moving);
  vec3 env = mix(bank, sky, skyMix);
  float fresnel = pow(1.0 - clamp(dot(N,V), 0.0, 1.0), 3.0);
  vec3 col = mix(body, env * vec3(0.52, 0.88, 0.81), 0.055 + min(0.74, 1.32*fresnel));
  col *= 0.18 + 0.86 * band.x + 0.40 * band.y + 0.22 * max(dot(N,L), 0.0);
  float face = dot(slope, dir);
  float crest = smoothstep(0.18, 1.07, height) * energy;
  float trough = smoothstep(0.05, 0.78, -height) * energy;
  col *= clamp(1.0 + 0.93*face + 0.22*crest - 0.34*trough, 0.58, 1.65);
  col += vec3(0.016, 0.143, 0.182)*crest*(0.38 + 0.62*band.y);
  // Oblique sky reflections run down the leading faces of ripples.
  float sheen = smoothstep(0.06, 0.38, dot(N.xy - gSurfaceNormal.xy, dir));
  col = mix(col, sky * vec3(0.40, 0.70, 0.72), 0.20 * sheen * energy * skyMix);
  float glint = pow(max(0.0, dot(R, L)), 127.0);
  // Fade subpixel sun reflections in the overview. The foam still
  // follows the current and retains its own colour and coverage.
  if (realistic) glint *= mix(0.24 + 0.76*fill, 0.055, smoothstep(0.18, 1.4, px));
  col += vec3(1.0, 0.94, 0.81) * glint * 1.52;
  // Түрэлттэй хэсэгт хөөс нь давалгааны оройгоор хөвж, доошоо тасарч сарнина.
  float downhill = max(0.0, dot(gSurfaceNormal.xy, dir));
  float breaking = max(smoothstep(0.28, 0.96, sp / sqrt(9.81 * max(d, 0.025))),
                       smoothstep(0.025, 0.20, downhill));
  // Хөндлөн эргийг бүхэлд нь цайруулахгүй. Урсгалын урд гүн огцом
  // буурсан хэсэгт түрэлтийн ирмэгийг даган хөөс хуралдана.
  float front = 0.0;
  if (sp > 0.05 && d < 0.65) {
    vec2 stepG = 0.65 * vec2(dir.x, -dir.y);
    float ahead = depthAt(g + stepG);
    float behind = depthAt(g - stepG);
    front = smoothstep(0.045, 0.35, behind-ahead) *
            (1.0 - smoothstep(0.03, 0.15, ahead)) * (1.0 - smoothstep(0.12, 0.65, d));
  }
  // The current carries the foam. Crests and bends expose short-lived
  // whitecaps, with open water between the turbulent patches.
  float bend = smoothstep(0.05, 0.48, abs(curvature) * uCell * uGroundScale);
  float peak = smoothstep(0.18, 1.05, height + 0.58*(band.x - 0.5));
  float lace = 1.0 - smoothstep(0.002, 0.040, abs(0.58*band.y + 0.42*band.x - 0.63));
  float white = smoothstep(0.61, 0.79, 0.41*band.w + 0.35*band.z + 0.24*band.y);
  float power = moving * (0.29 + 0.71*bodyDepth) * (0.23 + 0.47*fast + 0.72*breaking);
  power = max(power, current * (0.20 + 0.48*breaking + 0.22*bend));
  float surge = smoothstep(0.43, 0.70, band.x + 0.15*height);
  float foam = (white + 0.46*lace) * power * (0.10 + 0.42*surge + 1.36*peak);
  foam += peak * power * smoothstep(0.40, 0.77, band.w) * (0.18 + 0.25*breaking);
  foam += smoothstep(0.65, 0.82, band.w) * power * (0.08 + 0.25*band.z);
  foam += front * smoothstep(0.12, 1.0, sp) * (0.10 + 0.78*white + 0.42*lace + 0.20*peak);
  foam = clamp(foam * (uStyle == 2 ? 1.4 : 1.0), 0.0, 1.0);
  col = mix(col, vec3(0.89, 0.99, 1.0), 0.93 * foam);
  float wet = smoothstep(uThr, uThr + 0.008, d) * smoothstep(uThr, uThr + 0.013, streamDepth + 0.004*runoff);
  float density = mix(0.40 + 0.60*bodyDepth, 0.68 + 0.30*moving, channel);
  density = mix(density, 1.0, 0.65*absorption);
  Waterline edge = Waterline(100.0, 1.0, 0.4, 0.0, 0.0, 0.0);
  bool liveEdge = detail > 0.0;
  if (liveEdge) edge = waterline(g, m, d, velocity);
  float cover = wet * min(1.0, density + 0.38*foam);
  float alpha = cover * uOpacity;
  if (liveEdge && uAtBank < 1.0) {
    vec4 wash = washEdge(col, cover, edge, m, d, band, sp, detail, fill);
    col = wash.rgb;
    alpha = wash.a * uOpacity;
  }
  vec3 rgb = max(vec3(0.0), 1.055 * pow(max(col, vec3(0.0)), vec3(1.0/2.4)) - 0.055);
  vec4 aerial = vec4(min(rgb, vec3(1.0)) * alpha, alpha);
  if (uAtBank <= 0.0) return aerial;
  vec4 closeUp = bankWater(V, L, m, velocity, dir, d, slope, chop, energy, height,
                           foam, breaking, bend, band, wavelength, edge, detail, fill);
  return mix(aerial, closeUp, uAtBank);
}
#endif

// Two cross-faded flow-map phases keep a changing velocity field from stretching forever.
// All coordinates are anchored to the whole grid, including the near and main mesh passes.
// Noise derivatives provide normals without neighbouring fragment/height texture samples.
vec4 currentSurface(vec2 m, vec2 dir, float speed, float wavelength, float stretch){
  vec2 across = vec2(-dir.y, dir.x);
  vec2 p = vec2(dot(m, dir) / stretch, dot(m, across)) / wavelength;
  vec2 drift = vec2(speed / (wavelength * stretch), 0.0);
  const float period = 4.8;
  float phase = speed > 0.0001 ? fract(uTime / period) : 0.0;
  float phaseB = fract(phase + 0.5);
  float blend = 1.0 - abs(2.0 * phase - 1.0);
  vec2 a = p - drift * phase * period, b = p - drift * phaseB * period;
  vec3 wide = mix(vnoiseD(b), vnoiseD(a), blend);
  vec3 fine = mix(vnoiseD(b * 2.1 + 17.3), vnoiseD(a * 2.1 + 17.3), blend);
  vec2 grad = wide.yz + fine.yz * 0.34;
  return vec4(dir * grad.x / stretch + across * grad.y, wide.x, fine.x);
}

vec4 water3D(vec2 g, float d, vec3 V){
  // Solver rows increase SOUTH; material coordinates increase NORTH. Use ground metres
  // for both the slope and physical velocity, not Mercator metres (1.47x larger here).
  vec2 m = vec2(g.x, -g.y) * uCell * uGroundScale;
  float px = max(gPx * uGroundScale, 0.025);
#ifdef FLOOD_RAPIDS
  if (uStyle != 0) return rapidsWater(g, m, d, uFlowValid == 1 ? velAt(g) : vec2(0.0), px, V);
#endif
  vec2 velocity = uFlowValid == 1 ? flowAt(g) : vec2(0.0);
  float sp = length(velocity), moving = smoothstep(0.03, 0.20, sp);
  float flow = clamp(sp / 3.0, 0.0, 1.0);
  vec2 dir = sp > 0.02 ? vec2(velocity.x, -velocity.y) / sp : vec2(0.8, 0.6);
  float wavelength = max(1.8, px * 5.5);
  // At overview scales these are readable directional cues, not travelling metres of
  // simulated water. The bounded ~1-2 px/s pattern never alters depth, extent or velocity.
  // Close views use the hydraulic speed. A zero velocity leaves the surface stationary.
  float visualSpeed = max(sp, wavelength * (0.16 + 0.24 * flow)) * moving;
  vec4 field = currentSurface(m, dir, visualSpeed, wavelength, 1.0 + 1.8 * moving);
  vec3 base = gSurfaceNormal;
  vec3 N = normalize(base - vec3(field.xy, 0.0) * (0.025 + 0.17 * moving));
  vec3 L = normalize(uSun);
  float wet = smoothstep(uThr, uThr + 0.018, d);
  float downhill = max(dot(base.xy, dir), 0.0);
  float froude = sp / sqrt(9.81 * max(d, 0.08));
  float breaking = smoothstep(0.75, 2.8, sp) * smoothstep(0.05, 0.22, d)
    * mix(0.25, 1.0, max(smoothstep(0.6, 1.5, froude), smoothstep(0.02, 0.22, downhill)));
  // Sparse, broken crests share exactly the ripple advection. There is no white bank
  // outline and no foam generated from slope alone in a stationary pool.
  float crest = smoothstep(0.57, 0.78, field.z) * smoothstep(0.58, 0.78, field.w);
  float foam = breaking * crest;
  float facet = clamp(dot(N, L) - dot(base, L), -0.3, 0.3);

  if (uStyle == 0) {
    // Keep the depth legend and its existing opacity: subtle same-hue facets supply
    // direction in the default 3D view without painting a second colour classification.
    vec3 c = depthCol(d) * (1.0 + moving * (0.40 * facet + 0.16 * (field.z - 0.5)));
    c = mix(c, vec3(0.75, 0.88, 0.91), foam * 0.12);
    float al = smoothstep(uThr, uThr + 0.03, d) * mix(0.42, 0.82, clamp(d / 2.0, 0.0, 1.0)) * uOpacity;
    return vec4(c * al, al);
  }

  vec3 shallow = vec3(0.32, 0.43, 0.42), mid = vec3(0.08, 0.26, 0.31), deep = vec3(0.025, 0.11, 0.18);
  vec3 body = mix(shallow, mid, 1.0 - exp(-d * 1.8));
  body = mix(body, deep, 1.0 - exp(-d * 0.32));
  vec3 R = reflect(-V, N);
  vec3 sky = mix(vec3(0.73, 0.80, 0.84), vec3(0.32, 0.49, 0.65), clamp(R.z, 0.0, 1.0));
  float fresnel = 0.035 + 0.965 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  vec3 c = mix(body, sky, min(0.72, fresnel));
  c *= 0.94 + 0.16 * max(dot(base, L), 0.0) + facet * 1.1;
  // A broad, energy-limited glint remains stable at regional zoom instead of sparkling
  // sub-pixel white points. Foam is limited even in the faster illustrative style.
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), mix(70.0, 26.0, smoothstep(1.0, 12.0, px))) * 0.16;
  c += vec3(1.0, 0.96, 0.86) * spec;
  c = mix(c, vec3(0.76, 0.84, 0.83), foam * (uStyle == 2 ? 0.42 : 0.30));
  if (uStyle == 2) c *= 1.0 + moving * 0.16 * (field.z - 0.5);
  float al = wet * (0.25 + 0.69 * (1.0 - exp(-d * 0.9))) * uOpacity;
  return vec4(clamp(c, 0.0, 1.0) * al, al);
}
#endif
// Animated water that reads as WATER (2026-10-09, хэрэглэгч: "eniig us shig haragduulay"). The previous look
// was an opaque turquoise sheet with big white paint-like streaks. Now:
//  · transparent in shallow places (the ground shows through), darker and denser with depth;
//  · the surface is a rippled height field advected along the flow (flow-map, three cross-faded layers,
//    ripples stretched along the current), lit from a fixed sky: light/dark facets + sky reflection + sun glints;
//  · foam only where the flow is really fast, thin and broken, plus a faint wet rim at the shore.
// Өнгөт (гүн): Pro-гийн Flood Simulation шиг усны гадарга дээрх ЦАЛГИА (хэрэглэгч 2026-10-09, зургаар:
// "gol ni iim tsulhentei ursah") — "Хөдөлгөөнт"-ын урсгалын дагуу зөөгдөх долгионы талбар (vnoiseD), гэхдээ
// өнгө солихгүй, зөвхөн ГЭРЭЛТЭЛТ: гүн, хурдан усанд тод, гүехэн тогтоол усанд бараг алга.
float rippleShade(vec2 g, float d, vec2 v){
  vec2 m = vec2(g.x, -g.y) * uCell;
  float px = pxSize(m);
  float sp = length(v), flow = clamp(sp / 1.5, 0.0, 1.0);
  float moving = smoothstep(0.02, 0.2, sp);
  vec2 dir = sp > 0.03 ? normalize(vec2(v.x, -v.y)) : normalize(vec2(0.8, 0.6));
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 ml = (g - uWin.xy) * vec2(1.0, -1.0) * uCell;
  float S = max(3.0, px * 5.0);                           // Pro-гийн нарийн цалгиа: ~5 px
  float stretch = 1.0 + 2.0 * moving;                     // долгионы НУРУУ урсгалд ХӨНДЛӨН сунана (Pro шиг)
  float spd = mix(0.1, 0.6 + 1.2 * flow, moving) * S;
  const float P = 2.4;
  vec2 grad = vec2(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float ph = fract(uTime / P + float(layer) / 3.0);
    float wgt = sin(3.14159265 * ph); wgt *= wgt * (2.0 / 3.0);
    vec2 q = ml - dir * spd * ph * P + float(layer) * vec2(37.1, 91.7);
    vec2 qa = vec2(dot(q, dir), dot(q, perp) / stretch);
    vec3 n1 = vnoiseD(qa / S);
    vec3 n2 = vnoiseD(qa / (S * 0.45) + 7.3);
    vec2 gq = n1.yz / S + n2.yz * 0.6 / (S * 0.45);
    grad += wgt * (dir * gq.x + perp * gq.y / stretch);
  }
  float amp = S * (0.14 + 0.18 * flow);
  vec3 N = normalize(vec3(-grad * amp, 1.0));
  vec3 L = normalize(vec3(-0.5, 0.6, 0.62));
  float k = smoothstep(0.15, 1.2, d) * (0.35 + 0.65 * flow);   // гүехэн, зогсонги усанд цалгиа бараг үгүй
  // Цалгиа ЗӨВХӨН ЦАГААН гялбаа (хэрэглэгч 2026-10-09: "хар биш цагаан"): гэрэл рүү харсан нуруу л
  // цайрна, сүүдэртэй тал нь усны өнгөө хэвээр үлдээнэ — бараан судал ОГТ гарахгүй.
  return clamp(k * max(dot(N, L) - L.z, 0.0) * 3.0, 0.0, 0.55);
}
vec4 gameWater(vec2 g, float d, vec2 v, vec3 V){
  vec2 m = vec2(g.x, -g.y) * uCell;                       // mercator metres, north up
  float px = pxSize(m);                                   // metres per screen pixel
  float sp = length(v), flow = clamp(sp / 1.5, 0.0, 1.0);
  float moving = smoothstep(0.02, 0.2, sp);               // 0 = standing pond, 1 = clearly flowing
  vec2 dir = sp > 0.03 ? normalize(vec2(v.x, -v.y)) : normalize(vec2(0.8, 0.6));   // ponds: slow wind drift
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 ml = (g - uWin.xy) * vec2(1.0, -1.0) * uCell;      // window-local metres (stable under small turns)
  float S = max(4.0, px * 9.0);                           // ripple wavelength: ~9 px on screen, never sub-pixel noise
  float stretch = 1.0 + 2.2 * moving;                     // current-drawn ripples are long along the flow
  float spd = mix(0.12, 0.7 + 1.4 * flow, moving) * S;    // drift, metres per second
  const float P = 2.4;
  vec2 grad = vec2(0.0); float foamN = 0.0;
  for (int layer = 0; layer < 3; layer++) {
    float ph = fract(uTime / P + float(layer) / 3.0);
    float wgt = sin(3.14159265 * ph); wgt *= wgt * (2.0 / 3.0);        // three sin^2 bumps sum to 1
    vec2 q = ml - dir * spd * ph * P + float(layer) * vec2(37.1, 91.7);
    vec2 qa = vec2(dot(q, dir) / stretch, dot(q, perp));
    vec3 n1 = vnoiseD(qa / S);
    vec3 n2 = vnoiseD(qa / (S * 0.42) + 7.3);
    vec2 gq = n1.yz / S + n2.yz * 0.55 / (S * 0.42);       // gradient in the stretched frame
    grad += wgt * (dir * gq.x / stretch + perp * gq.y);
    foamN += wgt * (0.6 * n2.x + 0.4 * n1.x);
  }
  float amp = S * (0.10 + 0.14 * flow + 0.06 * (1.0 - moving));
  vec3 N = normalize(vec3(-grad * amp, 1.0));
  // body colour: absorption with depth (a little silt in shallow flood water)
  vec3 shallow = vec3(0.34, 0.50, 0.50), mid = vec3(0.12, 0.33, 0.42), deep = vec3(0.04, 0.15, 0.27);
  vec3 body = mix(shallow, mid, smoothstep(0.05, 0.7, d));
  body = mix(body, deep, smoothstep(0.7, 2.5, d));
  // sky: zenith blue-grey, brighter towards the horizon; the tilted ripples reflect different parts of it
  vec3 R = reflect(-V, N);
  vec3 sky = mix(vec3(0.80, 0.86, 0.90), vec3(0.46, 0.60, 0.74), clamp(R.z, 0.0, 1.0));
  float F = 0.06 + 0.94 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  F = clamp(F * 2.2 + 0.08, 0.0, 0.75);                   // top-down views need more reflection to read as a surface
  vec3 c = mix(body, sky, F);
  float facet = dot(N, normalize(vec3(-0.45, 0.55, 0.70)));
  // Урсгалын дагуу зөөгдөх долгион ХӨХ ДОТРОО тодорно (хэрэглэгч 2026-11-04: "2d deer yaj usuug ursgaj
  // haruulah we"): цагаан руу холихгүй, цайвар хөх ↔ бараан хөх хэлбэлзэл. Урсаж буй усанд тод, тогтоол усанд сул.
  float swing = 0.28 + 0.42 * moving;
  c *= 0.86 + swing * facet;                              // light / dark ripple facets (blue only)
  vec3 L = normalize(vec3(0.42, 0.30, 0.86));            // fixed sun: glints sparkle on ripple crests
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 220.0) * (0.9 + 0.8 * flow);
  // foam: only fast water, broken streaks along the current; a faint lighter line at the shore
  float fast = smoothstep(0.9, 2.6, sp);
  float foam = fast * smoothstep(0.60, 0.80, foamN);
  float rim = 1.0 - smoothstep(uThr, uThr + 0.10, d);
  float shore = rim * 0.35 * smoothstep(0.45, 0.75, vnoise(m / max(2.0, px * 2.5) + uTime * 0.3));
  // цагаан хөөс, эргийн цайвар зураас, нарны гялбаа УНТАРСАН (хэрэглэгч 2026-10-12: цагаан бүхнийг хас)
  foam = 0.0; shore = 0.0; spec = 0.0;
  if (gPx > 0.0) c = mix(c, sky, F * 0.25);               // 3D: a little more sky at grazing angles
  // transparency: thin water lets the ground through, deep water hides it
  float al = smoothstep(uThr, uThr + 0.04, d) * mix(0.16, 0.92, smoothstep(0.03, 1.2, d));   // ТУРШИЛТ: нимгэн ус бараг тунгалаг
  al = max(al, foam * 0.85 * step(uThr, d));
  al *= max(uOpacity, 0.9);
  vec3 glint = spec * vec3(1.0, 0.97, 0.90) * smoothstep(uThr, uThr + 0.04, d);
  return vec4(min(c * al + glint, 1.0), min(al + spec * 0.5, 1.0));
}
// premultiplied water colour at grid position g (alpha 0 = dry); V = direction to the viewer
vec4 waterBody(vec2 g, vec3 V);
// Flow-direction arrows: one per screen tile (~34 px, power-of-two metres so the grid is stable while zooming
// and in 3D perspective), pointing downstream at the tile centre; longer and more opaque for faster flow.
vec4 arrowAt(vec2 g){
  vec2 ml = (g - uWin.xy) * vec2(1.0, -1.0) * uCell;      // metres, north up
  float px = pxSize(ml);
  float T = exp2(ceil(log2(px * 48.0)));                 // one arrow per ~48-96 px
  vec2 cm = (floor(ml / T) + 0.5) * T;
  vec2 gc = uWin.xy + cm * vec2(1.0, -1.0) / uCell;
  if (!inWin(gc) || depthAt(gc) <= max(uThr, 0.05)) return vec4(0.0);
  vec2 v = flowAt(gc);
  float sp = length(v);
  if (sp < 0.05) return vec4(0.0);
  vec2 dir = vec2(v.x, -v.y) / sp, perp = vec2(-dir.y, dir.x);
  float k = clamp(sp / 2.0, 0.0, 1.0);
  // жижиг сум (хэрэглэгч 2026-10-09: "chiglel zaaj bui sumiig jijighen bolgo") — зай нь хэвээр
  float len = T * mix(0.14, 0.22, k), head = T * 0.075, hw = T * 0.05, w = T * 0.016;
  vec2 lp = ml - cm;                                        // steady: motion is shown by the water itself
  float a = dot(lp, dir), c = abs(dot(lp, perp));
  float tip = len * 0.5, base = tip - head;
  float dShaft = max(abs(a + head * 0.5) - (len - head) * 0.5, c - w);
  float dHead = max(base - a, (c - hw * (tip - a) / head) * head / length(vec2(head, hw)));
  float dist = min(dShaft, dHead);
  float fill = 1.0 - smoothstep(-0.6 * px, 0.6 * px, dist);
  float edge = 1.0 - smoothstep(0.6 * px, 2.2 * px, dist);
  float fade = mix(0.75, 0.95, k);
  float al = max(fill * 0.85, edge * 0.4) * fade;
  vec3 col = mix(vec3(0.02, 0.12, 0.25), vec3(1.0), fill / max(max(fill, edge), 1e-3));
  return vec4(col * al, al);
}
vec4 withArrows(vec4 w, vec2 g){
#ifdef WATER_3D
  if (uFlowValid == 0) return w;
#endif
  if (uArrows == 0 || uMode > 2 || w.a <= 0.0) return w;
  vec4 a = arrowAt(g);
  return a + w * (1.0 - a.a);
}
vec4 water(vec2 g, vec3 V){
  // 10 м-ийн растераар хайчлахаа больсон (хэрэглэгч 2026-10-09): растерын ирмэг барилгын бодит хил
  // (Esri-ийн олон өнцөгт) -ээс 10 м хүртэл зөрж ус барилгын гадна шатлагдсан хайрцаг болдог байв.
  // Барилгын олон өнцөгт усны ДЭЭР (2D: buildings2d давхарга, 3D: өргөсөн бие) зурагддаг тул дотор нь далдлагдана.
  return withArrows(waterBody(g, V), g);
}
vec4 waterBody(vec2 g, vec3 V){
  if (!inWin(g)) return vec4(0.0);
  float d = depthAtW(g);
  if (d <= uThr) return vec4(0.0);
  ivec3 r = rawAt(g);
#ifdef WATER_3D
  if (uMode == 0) return water3D(g, d, V);
#else
  if (uStyle == 1 && uMode == 0) return realWater(g, d, velOf(r), V);
  if (uStyle == 2 && uMode == 0) return gameWater(g, d, flowAt(g), V);
#endif
  vec3 c;
  // Бөөрөлжүүт: «Дээд гүн» нь 0.1 м-ээс гүн нүдийг ангиллаар (доорх else салбар урьд нь үүнийг үер хүрэх хугацааны
  // өнгөөр дарж, таних тэмдэгтэйгээ таарахгүй байв — 2026-11-19 засав)
  if (uMode == 3) { if (d < 0.1) return vec4(0.0); float a3 = 0.85 * uOpacity; return vec4(maxDepthCol(d) * a3, a3); }
  if (uMode == 0) c = depthCol(d);
  // цагаан цалгиа — хурд нь БИЛИНЕЙР (flowAt): нүд тутмын хурд (velOf) авахад цалгианы чиглэл,
  // далайц нүд бүрд огцом солигдож ус дөрвөлжин дөрвөлжин харагдаж байв (хэрэглэгч 2026-10-09, 3D зургаар)
  // цагаан цалгиа (rippleShade) УНТАРСАН (хэрэглэгч 2026-10-12: цагаан бүхнийг хас)
  if (uStyle == 0 && uMode == 0) {}
  else if (uMode == 1) c = speedCol(length(velOf(r)));
  else if (uMode == 2) c = hazardCol(d * (length(velOf(r)) + 0.5) + (d > 0.75 ? 1.0 : d > 0.25 ? 0.5 : 0.0));
  else { float a = arrOf(r); if (a >= 4095.0) return vec4(0.0); c = timeCol(a); }
  // Өнгөт (гүн): Pro-гийн Flood Simulation шиг ТУНГАЛАГ — доорх суурь зураг (гудамж, байшин) харагдана;
  // гүн рүү тунгалаг бус болно. Бусад горим хуучин нягтаараа.
  // ⚠ Ирмэгийн бүдгэрэлт 25 см → 3 см (хэрэглэгч 2026-11-04: налуу дээрх борооны 1–2 см-ийн хальс
  // харагдахгүй байв — босгыг 5 мм болгоход ч 25 см-ийн налуу бүдгэрэлт түүнийг 0 тунгалагтай үлдээж байв).
  // Буцаах бол 0.25.
  float al = (uStyle == 0 && uMode == 0)
    ? smoothstep(uThr, uThr + 0.03, d) * mix(0.42, 0.82, clamp(d / 2.0, 0.0, 1.0)) * uOpacity
    : smoothstep(uThr, uThr * 2.0 + 0.02, d) * mix(0.62, 0.92, clamp(d / 1.5, 0.0, 1.0)) * uOpacity;
  return vec4(c * al, al);
}
`;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
`;

// ---------------- 2D: one quad over the window
const VS_2D = HEAD + `
uniform vec4 uWin; uniform float uCell; uniform vec4 uXf;   // clip = local * (sx, sy) + (ox, oy)
out vec2 vG;
void main(){
  vec2 uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vG = mix(uWin.xy, uWin.zw, uv);
  vec2 local = vec2(vG.x, -vG.y) * uCell;
  gl_Position = vec4(local * uXf.xy + uXf.zw, 0.0, 1.0);
}`;
const FS_2D = HEAD + '#define FRAG' + String.fromCharCode(10) + DECODE + `
uniform sampler2D uG;
uniform float uHill, uBld, uDx;
in vec2 vG; out vec4 o;
uniform int uMapWater;

// Smooth the optical thickness with a quadratic B-spline. Only evaluate
// inside the original depthAtW mask, so dry cells stay dry at every zoom.
// Reuse the nine taps for mean velocity and speed (yzw) in the surge pass.
vec3 mapWeights(float f) {
  return vec3(0.5*(1.0-f)*(1.0-f), 0.5+f*(1.0-f), 0.5*f*f);
}
vec4 mapCoverage(vec2 g) {
  vec2 p = encPos(g);
  ivec2 c = ivec2(floor(p));
  vec3 wx = mapWeights(fract(p.x)), wy = mapWeights(fract(p.y));
  vec4 coverage = vec4(0.0);
  for (int j = 0; j < 3; j++) {
    for (int i = 0; i < 3; i++) {
      ivec3 r = raw(c+ivec2(i-1,j-1));
      float h = max(0.0, depthOf(r) - uThr);
      vec2 v = velOf(r);
      coverage += wx[i]*wy[j]*vec4(1.0-exp(-40.0*h),v,length(v));
    }
  }
  return coverage;
}

// Look slightly upstream on both sides of the current. Only two inward
// components produce extra foam. A bend or a split should stay clear.
float mapConfluence(vec2 g, vec2 dir) {
  vec2 side = vec2(-dir.y, dir.x);
  vec2 up = g - 0.45*dir;
  float a = dot(velAt(up - 0.7*side), side);
  float b = dot(velAt(up + 0.7*side), -side);
  return smoothstep(0.025,0.19,min(a,b));
}

// A local frame at each of four overlapping points stretches the grain
// downstream. Only the offset rotates, never the absolute map position.
float mapThreads(vec2 p, vec2 dir, float warp) {
  vec2 cell = floor(p), f = fract(p);
  vec2 t = smoothstep(vec2(0.0),vec2(1.0),f);
  vec2 side = vec2(-dir.y,dir.x);
  vec2 scale = vec2(1.05, 16.8);
  float s = 0.0, norm = 0.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 k = vec2(i,j), r = f-k;
      vec2 q = vec2(dot(r,dir),dot(r,side))*scale;
      vec2 w = mix(1.0-t,t,k);
      float weight = w.x*w.y;
      q += mod((cell+k)*17.0, 997.0) + vec2(0.0,warp);
      s += weight*(vnoise(q)-0.5);
      norm += weight*weight;
    }
  }
  return s * inversesqrt(norm);
}

vec4 mapRipples(vec2 p, vec2 dir, float detail) {
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  vec3 broad = vnoiseD(turn*p);
  vec3 fine = vnoiseD(3.3*p + 0.46*broad.x);
  float strand = mapThreads(p/1.6, dir, 0.54*broad.x + 0.13*fine.x);
  vec2 slope = transpose(turn)*broad.yz + 0.65*fine.yz;
  if (detail > 0.0) {
    vec3 micro = vnoiseD(7.3*turn*p + 0.60*fine.x + 0.12*broad.yz);
    slope += 0.54*detail*(transpose(turn)*micro.yz);
    strand = mix(strand, fine.x-0.5 + 0.15*(micro.x-0.5), 0.72*detail);
  }
  return vec4(slope, strand, broad.x-0.5);
}

// Two overlapping passes travel downstream. Each restarts at zero
// weight so that velocity gradients never stretch a ripple indefinitely.
vec4 mapCurrent(vec2 m, vec2 dir, float span, float speed, float detail) {
  vec2 clock = uTime*0.5 + vec2(0.0, 0.5);
  vec2 age = fract(clock)*2.0 - 1.0;
  vec2 w = normalize(0.5 + 0.5*cos(age*3.14159265));
  vec2 a = mod(floor(clock.x)*vec2(37.0, 17.0), 89.0);
  vec2 b = mod(floor(clock.y)*vec2(29.0, 43.0), 73.0) + 5.4;
  vec2 p = m/span, stepM = dir*(speed/span);
  return w.x*mapRipples(p - age.x*stepM + a, dir, detail)
       + w.y*mapRipples(p - age.y*stepM + b, dir, detail);
}

// Estimate the prevailing current over several cells. Compare the
// vector sum to the sum of magnitudes: competing flows cancel out.
vec3 surgeFlow(vec2 g) {
  vec2 v = velAt(g);
  return vec3(v,length(v));
}
vec3 surgeReach(vec2 g, vec3 local) {
  vec2 r = 2.1*(uWin.zw-uWin.xy)/uEncSize;
  vec2 x = vec2(r.x,0.0), y = vec2(0.0,r.y);
  vec3 neighbors = surgeFlow(g-x) + surgeFlow(g+x) + surgeFlow(g-y) + surgeFlow(g+y);
  return 0.44*local + 0.14*neighbors;
}

// Filter the world-anchored pattern using the local reach direction.
// Using the same tangent throughout this long filter stops distant
// bends or tiny side channels from tearing the front into spots.
float surgeSeed(vec2 p) {
  return vnoise(mat2(2.4,1.8,-1.8,2.4)*p)-0.5;
}
vec2 surgePhase(vec2 g, vec2 dir, float span) {
  vec2 p = g/span, stepP = dir*0.125;
  vec2 z = vec2(surgeSeed(p),0.0);
  const mat2 turn = mat2(0.70710678,-0.70710678,0.70710678,0.70710678);
  vec2 harmonic = vec2(1.0,0.0);
  for (int j = 1; j <= 6; ++j) {
    harmonic = turn*harmonic;
    vec2 delta = float(j)*stepP;
    float a = surgeSeed(p+delta), b = surgeSeed(p-delta);
    z += (1.0-float(j)/7.0)*harmonic*vec2(a+b,a-b);
  }
  return z;
}

// A pulse has a long wake and a steeper but feathered leading edge.
// Vary the duration without multiplying elapsed time by a local speed.
vec2 mapPulse(float distance) {
  float x = fract(distance+0.72)-0.72;
  float front = smoothstep(-0.190,-0.016,x)*(1.0-smoothstep(-0.012,0.067,x));
  float wake = smoothstep(-0.68,-0.19,x)*(1.0-smoothstep(-0.17,-0.004,x));
  return vec2(front,wake);
}

// Keep the base tint independent of the movement. Shallow flooded
// flats and slow or disordered water retain only a soft surface ripple.
vec3 mapSurge(vec3 color, vec2 g, vec2 dir, float speed, vec4 surface, float body, float deep, float px) {
  float view = smoothstep(0.23,1.15,px);
  if (view <= 0.0) return color;
  vec3 calm = mix(vec3(0.28,0.645,0.80),vec3(0.046,0.32,0.57),deep);
  vec3 base = mix(color,calm,0.71*view*(0.60+0.40*body));
  if (speed < 0.045) return base;
  vec3 reach = surgeReach(g,surface.yzw);
  float magnitude = length(reach.xy);
  vec2 axis = reach.xy/max(magnitude,0.001);
  float agreement = smoothstep(0.45,0.94,magnitude/max(reach.z,0.001));
  agreement *= smoothstep(0.1,0.85,dot(axis,dir));
  // If both banks are shallow, keep a readable pulse in the narrow
  // channel even at moderate speeds. Open floodplain water stays quieter.
  vec2 side = vec2(-axis.y,axis.x)*2.3*(uWin.zw-uWin.xy)/uEncSize;
  float flank = max(depthAt(g+side),depthAt(g-side));
  float channel = 1.0-smoothstep(0.012,0.083,flank);
  float energy = smoothstep(0.045,mix(0.53,0.29,channel),speed);
  float amount = view*energy*agreement*smoothstep(0.10,0.73,body);
  amount *= 1.0+0.13*channel;
  if (amount < 0.001) return base;
  float level = clamp(log2(max(1.0,px/1.65)),0.0,2.0);
  float span = (650.0/uDx)*exp2(floor(level));
  float blend = smoothstep(0.0,1.0,fract(level));
  vec2 z = surgePhase(g,axis,span);
  if (blend > 0.0) {
    z = mix(z,surgePhase(g,axis,2.0*span),blend);
    z *= inversesqrt(1.0-2.0*blend*(1.0-blend));
  }
  float power = smoothstep(0.025,0.37,length(z));
  float phase = power > 0.0 ? atan(z.y,z.x)*0.15915494 : 0.0;
  float cadence = 0.042*sin(0.12566371*uTime)+0.022*sin(0.08726646*uTime);
  float offset = phase-0.035*body-0.045*energy-cadence;
  vec2 pulse = mapPulse(offset-uTime/40.0);
  pulse = mix(pulse,mapPulse(offset-uTime/60.0),1.0-smoothstep(0.09,0.33,speed));
  pulse = mix(pulse,mapPulse(offset-uTime/24.0),smoothstep(0.76,1.4,speed));
  vec3 wake = mix(calm,vec3(0.19,0.88,0.99),0.79*pulse.y);
  vec3 tint = mix(wake,vec3(0.014,0.22,0.62),pulse.x);
  return base + (tint-calm)*(0.46*amount*power);
}

vec4 mapWater(vec2 g) {
  // Coordinates and flow are both south-positive, in ground metres.
  vec2 m = g*uDx;
  float px = max(length(dFdx(m)), 0.001);
  if (!inWin(g)) return vec4(0.0);
  float d = depthAtW(g);
  if (d <= uThr) return vec4(0.0);
  float h = d-uThr;
  float nearView = 1.0-smoothstep(0.13, 0.92, px);
  // Fix bank detail to the ground. At any given point opacity only
  // grows with water depth, including when flow speed changes.
  float bank = 0.5;
  if (nearView > 0.0 && h < 0.045) {
    bank += (vnoise(0.34*m)-0.5)*nearView*(1.0-smoothstep(0.012,0.045,h));
  }
  float fill = 1.0-exp(-40.0*h*(0.66 + 0.68*bank));
  vec4 surface = mapCoverage(g);
  float cover = surface.x;
  float body = mix(fill, cover, 0.67);
  body += 0.51*body*(1.0-body)*smoothstep(0.05,0.70,cover);
  float overview = smoothstep(4.0, 21.0, px);
  float deep = 1.0-exp(-2.4*h);
  vec3 color = mix(vec3(0.16,0.64,0.83), vec3(0.026,0.34,0.60), body);
  color = mix(color, vec3(0.02,0.13,0.33), deep);
  // Keep the luminance contrast of deep channels, with less saturation.
  color = mix(color,vec3(dot(color,vec3(0.2126,0.7152,0.0722))),0.15*body*body);
  float alpha = (0.89+0.08*deep) * body * smoothstep(0.0, 0.010-0.008*bank, h);
  alpha *= mix(smoothstep(0.005,0.38,cover), smoothstep(0.06,0.60,body), overview);

  vec2 v = flowAt(g);
  float sp = length(v);
  vec2 dir = v/max(sp,0.001);
  if (sp > 0.006 && overview < 1.0) {
    float flow = smoothstep(0.006, 0.085, sp) * (1.0-overview);
    float fast = smoothstep(0.33, 0.79, sp);
    // Exaggerate motion at map scale to keep it legible, returning
    // to the local flow speed at the closest zoom.
    float pace = max(sp, px*(5.0 + 19.0*sqrt(min(1.0, sp)))*flow);
    pace = mix(sp, pace, smoothstep(0.05,0.21,px));
    // Cross-fade adjacent world-anchored scales as zoom changes.
    float level = log2(max(1.0, 13.0*px/2.4));
    float span = 2.4*exp2(floor(level));
    vec4 wave = mapCurrent(m, dir, span, pace, nearView);
    float blend = smoothstep(0.0, 1.0, fract(level));
    if (blend > 0.0) {
      vec4 coarse = mapCurrent(m, dir, 2.0*span, pace, nearView);
      wave = mix(wave, coarse, blend)*inversesqrt(1.0-2.0*blend*(1.0-blend));
    }
    float fineDetail = mix(0.36+0.44*smoothstep(0.08,0.60,sp),1.0,nearView);
    float strength = flow * (0.40+0.60*body)*fineDetail;
    float light = dot(wave.xy,vec2(-0.60,-0.80));
    float crest = smoothstep(0.24,1.10,light);
    float strand = smoothstep(0.028,0.42,wave.z);
    float relief = 0.30*wave.w + 0.18*wave.z + mix(0.05,0.19,nearView)*light;
    color *= 1.0 + strength*clamp(relief,-0.33,0.32);
    color = mix(color,vec3(0.54,0.80,0.94),strength*strand*mix(0.28,0.14,nearView));
    color += vec3(0.073,0.13,0.17)*crest*strength*mix(0.52,1.0,nearView);
    float showFoam = 1.0-smoothstep(0.18,2.2,px);
    if (showFoam > 0.0 && sp > 0.10) {
      float meet = mapConfluence(g,dir) * smoothstep(0.1,0.32,sp);
      float rush = max(fast, meet);
      float froth = wave.z + 0.28*wave.w + 0.075*light;
      float flecks = smoothstep(0.09,0.39,froth);
      float lace = 1.0-smoothstep(0.016,0.080,abs(froth-0.24));
      float foam = 0.84*crest*(0.12+0.88*flecks) + 0.30*lace*flecks;
      color = mix(color, vec3(0.80,0.935,0.99), foam*rush*strength*showFoam);
    }
  }
  color = mapSurge(color,g,dir,sp,surface,body,deep,px);
  alpha *= uOpacity;
  return vec4(clamp(color,0.0,1.0)*alpha, alpha);
}

float Gz(ivec2 c){ return texelFetch(uG, clamp(c, ivec2(0), ivec2(uGrid) - 1), 0).r; }
float S(ivec2 c){ return Gz(c) + depthAtW(vec2(c) + 0.5); }   // усны гадаргын өндөр
void over(inout vec4 dst, vec4 src){ dst = src + dst * (1.0 - src.a); }
void main(){
  ivec2 c = ivec2(floor(vG));
  vec4 col = vec4(0.0);
  if (uHill > 0.0) {
    vec3 n = normalize(vec3((Gz(c - ivec2(1, 0)) - Gz(c + ivec2(1, 0))) / (2.0 * uDx),
                            (Gz(c + ivec2(0, 1)) - Gz(c - ivec2(0, 1))) / (2.0 * uDx), 1.0));
    float l = clamp(dot(n, normalize(vec3(-0.6, 0.6, 0.55))), 0.0, 1.0);
    over(col, vec4(vec3(l) * uHill, uHill));
  }
  if (uBld > 0.0 && texelFetch(uB, clamp(c, ivec2(0), ivec2(uGrid) - 1), 0).r > 0u) over(col, vec4(vec3(0.95, 0.55, 0.2) * 0.5, 0.5));
  vec4 w = uMapWater == 1 ? withArrows(mapWater(vG), vG) : water(vG, vec3(0.0, 0.0, 1.0));
  // Өнгөт (гүн): усны ГАДАРГЫГ (газар + гүн) гэрэлтүүлнэ — Pro-гийн зураг шиг гүехэн газарт арал, эрэг
  // сүүдэрлэж, тэгш гүн ус жигд үлдэнэ (хэрэглэгч 2026-10-09: "pro deer sain harwal 3dahi zurag shig").
  if (uStyle == 0 && uMode == 0 && w.a > 0.001) {
    float sl = S(c - ivec2(1, 0)) - S(c + ivec2(1, 0)), st = S(c + ivec2(0, 1)) - S(c - ivec2(0, 1));
    vec3 n = normalize(vec3(sl * 1.5 / (2.0 * uDx), st * 1.5 / (2.0 * uDx), 1.0));
    float k = clamp(dot(n, normalize(vec3(-0.6, 0.6, 0.55))), 0.0, 1.0) / 0.545;   // 1 = тэгш гадарга
    w.rgb *= clamp(0.35 + 0.65 * k, 0.3, 1.12);
  }
  over(col, w);
  o = col;
}`;

// ---------------- 3D: displaced grid mesh over the window
const GROUND_3D = `
uniform sampler2D uG;
uniform vec3 uEyeV;
// SceneView's DEM tiles interpolate cell-centred samples (g - 0.5). Match them,
// including at clipped edges; nearest-neighbour sampling shifts steep banks half a cell.
vec2 ground3D(vec2 g){
  vec2 p = g - 0.5, t = fract(p); ivec2 i = ivec2(floor(p)), hi = ivec2(uGrid) - 1;
  vec2 a = texelFetch(uG, clamp(i, ivec2(0), hi), 0).rg;
  vec2 b = texelFetch(uG, clamp(i + ivec2(1, 0), ivec2(0), hi), 0).rg;
  vec2 c = texelFetch(uG, clamp(i + ivec2(0, 1), ivec2(0), hi), 0).rg;
  vec2 d = texelFetch(uG, clamp(i + ivec2(1, 1), ivec2(0), hi), 0).rg;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
float surfaceLift(vec3 w){
  // A small bounded depth bias prevents terrain z-fighting; the old distance * .0015
  // raised the entire flood 15 metres above its valley at a 10 km viewing distance.
  return 0.20 + min(1.0, distance(w, uEyeV) * 0.00004);
}
`;
const VS_3D = rapids => HEAD + (rapids ? '#define FLOOD_RAPIDS\n' : '') + DECODE + GROUND_3D + `
layout(location = 0) in vec2 aUV;   // indexed draws need a real attribute (gl_VertexID is unreliable there on ANGLE/D3D11)
uniform mat4 uMVP;
uniform vec3 uMesh;          // origin x, y (grid cells, aligned to the vertex spacing), span (cells)
#ifdef FLOOD_RAPIDS
uniform float uWaveSpacing; // metres between vertices, zero disables surface motion
uniform float uPxAng;
uniform vec4 uHole;
#endif
out vec2 vG; out vec3 vW; out vec3 vSurface;
void main(){
  // vertices sit on fixed grid lines (power-of-two spacing), so they don't slide over the terrain as the view moves
  vG = uMesh.xy + aUV * uMesh.z;
#ifdef FLOOD_RAPIDS
  // Concentrate existing vertices within walking distance. The warp and its
  // derivative go to zero at the perimeter, leaving both passes aligned.
  if (uAtBank > 0.0 && uHole.z < uHole.x) {
    vec2 center = uEyeV.xy * vec2(1.0, -1.0) / uCell;
    vec2 radius = min(center - uWin.xy, uWin.zw - center);
    vec2 delta = vG - center;
    vec2 warp = 1.0 - smoothstep(vec2(0.0), max(radius, vec2(0.01)), abs(delta));
    vG -= 0.82 * uAtBank * delta * warp;
  }
#endif
  vec2 gz = ground3D(vG);             // burned, natural ground
  float d = depthAtW(vG);              // барилгыг тооцсон — хана руу уруудахгүй
  // water in a carved channel is drawn at bank level (the 3D terrain has no trench), and lifted slightly
  // with camera distance so coarse terrain tiles don't cover it
  vec3 w = vec3(vG.x * uCell, -vG.y * uCell, max(gz.x + d, gz.y));
  vSurface = w;
  float lift = surfaceLift(w);
#ifdef FLOOD_RAPIDS
  // A few centimetres of clearance suffice on the detailed terrain tiles.
  float rangeM = length((w.xy - uEyeV.xy) * uGroundScale);
  lift = mix(lift, 0.014 + 0.00036*rangeM, uAtBank * (1.0 - smoothstep(36.0, 135.0, rangeM)));
#endif
  vW = w + vec3(0.0, 0.0, lift);
#ifdef FLOOD_RAPIDS
  vRelief = vec2(0.0);
  vThickness = 0.0;
  vec4 clip = uMVP * vec4(vW, 1.0);
  if (uWaveSpacing > 0.0 && d > uThr && inWin(vG) && all(lessThan(abs(clip.xy), vec2(clip.w * 1.12)))) {
    float px = max(distance(w, uEyeV) * uPxAng, 0.05) * uGroundScale;
    float wavelength = waveLength(px, d);
    vec2 scale = waveScale(wavelength);
    // Keep crests sampled even at aerial zoom. Flatten at both sides of the
    // near/main join; where geometry is too coarse, shading carries the ripples.
    vec2 edges = min(vG - uWin.xy, uWin.zw - vG);
    float rim = min(edges.x, edges.y);
    if (uHole.z > uHole.x) {
      vec2 outside = max(uHole.xy - vG, vG - uHole.zw);
      rim = min(rim, max(outside.x, outside.y));
    }
    float spacing = uWaveSpacing * mix(1.0, 0.23 + 1.27*smoothstep(0.0, 54.0, rangeM), uAtBank);
    float detail = smoothstep(3.5, 7.5, wavelength / spacing)
                 * smoothstep(0.0, max(2.0*uWaveSpacing, 0.55*wavelength), rim*uCell*uGroundScale);
    if (detail > 0.0) {
      float depth, curvature;
      float shore = shoreDetail(px);
      vec2 vel = surfaceVelocity(vG, d, velAt(vG), shore, depth, curvature);
      float speed = length(vel);
      float lip = 0.0, rippleWeight = 1.0;
      if (uStyle == 1 && speed > 0.015 && d < 0.32) {
        Waterline edge = waterline(vG, w.xy * uGroundScale, d, vel);
        // Roll the rendered leading face up and over, returning to zero
        // displacement at the true wet boundary and at both mesh seams.
        float rise = min(0.19, 0.011 + 2.8*edge.slope);
        float shallow = 1.0 - smoothstep(0.20, 0.32, d);
        lip = min(rise, 1.28*d)*edge.push*edge.roll*detail*shallow;
        // Flatten just the wave displacement at contact. The underlying
        // water surface stays at the height provided by the depth field.
        rippleWeight = mix(1.0, smoothstep(0.0, edge.width, edge.distanceM), shallow);
      }
      float relief = mix(smoothstep(uThr, uThr + 0.020, depth), waterFill(depth), shore);
      float strength = riverMotion(speed) * relief;
      if (strength > 0.0) {
        float crest = waveProfile(w.xy * uGroundScale / scale.x, vel/speed, scale.y).x;
        // Bounded display relief for subpixel runoff. Keep troughs above the
        // visible DEM, including where a trench was carved only in the solver.
        float amplitude = min(0.40, min(0.84*depth, 0.32*depth + 0.021*wavelength));
        amplitude *= mix(1.0, 0.56 + 0.26*smoothstep(0.18, 1.65, speed), uAtBank);
        float power = strength * (0.48 + 0.52*smoothstep(0.06, 0.68, speed));
        float offset = clamp(amplitude * crest, -0.72*min(d, vW.z - gz.y), 0.95*d);
        vThickness = offset * detail * power;
        vRelief = vec2(crest, 1.0) * detail * strength;
      }
      vThickness = vThickness*rippleWeight + lip;
      vW.z += vThickness;
    }
  }
  // Measure derivatives and view directions in a camera-relative frame.
  // Map coordinates tens of kilometres across otherwise quantize at eye level.
  vRelative = vec4(vSurface - uEyeV, vW.z - uEyeV.z);
#endif
  gl_Position = uMVP * vec4(vW, 1.0);
}`;
const FS_3D = rapids => HEAD + '#define FRAG\n#define WATER_3D\n' + (rapids ? '#define FLOOD_RAPIDS\n' : '') + DECODE + `
uniform vec3 uEye;
uniform float uPxAng;        // radians per pixel
uniform vec4 uHole;          // grid-cell rect drawn by the fine pass (x1 < x0: none)
in vec2 vG; in vec3 vW; in vec3 vSurface; out vec4 o;
void main(){
  // Derivatives run before any discard. This is the actual displaced surface, so
  // pooled water is level and descending channels receive slope-aware lighting.
  vec3 physicalSurface = vec3(vSurface.xy * uGroundScale, vSurface.z);
#ifdef FLOOD_RAPIDS
  if (uAtBank > 0.0) physicalSurface = vec3(vRelative.xy * uGroundScale, vRelative.z);
#endif
  vec3 n = cross(dFdx(physicalSurface), dFdy(physicalSurface));
  if (n.z < 0.0) n = -n;
  gSurfaceNormal = normalize(n + vec3(0.0, 0.0, 1e-8));
#ifdef FLOOD_RAPIDS
  // One pixel can cover metres along the sight line at grazing angles.
  // Compute the footprint before the dry-cell and near-window discards.
  gFootprint = max(length(dFdx(physicalSurface.xy)), length(dFdy(physicalSurface.xy)));
  gRange = length(vec3(vRelative.xy * uGroundScale, vRelative.w));
  vec3 displaced = vec3(physicalSurface.xy, uAtBank > 0.0 ? vRelative.w : vW.z);
  vec3 face = cross(dFdx(displaced), dFdy(displaced));
  if (face.z < 0.0) face = -face;
  gMeshSlope = normalize(face + vec3(0.0, 0.0, 1e-8)).xy - gSurfaceNormal.xy;
#endif
  if (uHole.z > uHole.x && all(greaterThanEqual(vG, uHole.xy)) && all(lessThan(vG, uHole.zw))) discard;
  gPx = max(distance(uEye, vW) * uPxAng, 0.05);
#ifdef FLOOD_RAPIDS
  if (uMode == 0 && uStyle != 0) gPx = max(distance(uEye, vSurface) * uPxAng, 0.05);
#endif
  vec3 toEye = uEye - vW;
#ifdef FLOOD_RAPIDS
  if (uAtBank > 0.0) toEye = -vRelative.xyw;
#endif
  vec4 w = water(vG, normalize(vec3(toEye.xy * uGroundScale, toEye.z)));
  if (w.a <= 0.001) discard; o = w;
}`;

// ---------------- flow tracers
const FS_PART_UPDATE = HEAD + '#define FRAG' + String.fromCharCode(10) + DECODE + `
uniform sampler2D uPs; uniform float uVisDt, uDx, uSeed;
out vec4 o;
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
vec2 vel(vec2 g){ if (!inWin(g)) return vec2(1e9); ivec3 r = rawAt(g); if (depthOf(r) < uThr) return vec2(1e9); return velOf(r); }
// Density is uniform over the screen, as in FlowRenderer: a tracer reborn at a random spot lives out its
// lifetime even where that spot is dry (invisible, not moving). Respawning only on wet cells packed all
// tracers into the few wet channels and painted them solid white.
void main(){
  vec4 p = texelFetch(uPs, ivec2(gl_FragCoord.xy), 0);
  if (p.z > p.w) {
    vec2 r = vec2(hash(gl_FragCoord.xy + uSeed), hash(gl_FragCoord.yx * 1.7 + uSeed * 1.3));
    p = vec4(mix(uWin.xy, uWin.zw, r), 0.0, 24.0 + 36.0 * hash(r * 91.7));
  } else {
    vec2 v = vel(p.xy);
    if (v.x < 1e8 && length(v) >= 0.05) p.xy += v / uDx * uVisDt;
    p.z += 1.0;
  }
  o = p;
}`;
const VS_PART = HEAD + DECODE + GROUND_3D + `
uniform sampler2D uPs;
uniform int uPN, uIs3D; uniform float uDx, uTail;
uniform vec4 uXf; uniform mat4 uMVP;
out float vA;
void main(){
  int id = gl_VertexID >> 1, end = gl_VertexID & 1;
  vec4 p = texelFetch(uPs, ivec2(id % uPN, id / uPN), 0);
  ivec3 r = rawAt(p.xy);
  float d = depthOf(r);
  vec2 v = velOf(r);
  bool alive = p.z <= p.w && d > uThr && inWin(p.xy);
  vec2 g = p.xy - (end == 1 ? v / uDx * uTail : vec2(0.0));
  float fade = min(p.z / 6.0, 1.0) * min((p.w - p.z) / 6.0, 1.0);
  // FlowRenderer-like streamline: bright head fading to nothing along the trail, faint where the water is slow
  vA = alive ? (end == 0 ? 0.5 : 0.0) * fade * clamp(length(v) * 1.2, 0.15, 1.0) : 0.0;
  vec2 local = vec2(g.x, -g.y) * uCell;
  if (!alive) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  else if (uIs3D == 1) {
    vec2 gz = ground3D(g);
    vec3 w = vec3(local, max(gz.x + depthAtW(g), gz.y));
    gl_Position = uMVP * vec4(w + vec3(0.0, 0.0, surfaceLift(w) + 0.08), 1.0);
  } else gl_Position = vec4(local * uXf.xy + uXf.zw, 0.0, 1.0);
}`;
// Урсгалын зураас ЦАГААН БИШ, ЦАЙВАР ХӨХ (хэрэглэгч 2026-11-04) — усны өнгөний гэр бүлд, бараан усан дээр
// уншигдана, гүехэн тунгалаг усан дээр цагаан эргүүлэг болохгүй. Premultiplied.
const FS_PART = HEAD + `in float vA; out vec4 o; void main(){ o = vec4(vec3(0.45, 0.78, 1.0) * vA, vA); }`;

const VS_FULL = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// Paint only clear-depth sky in the bank-level realistic pass. Leave
// terrain, feature layers, UI, analysis modes and the view theme intact.
const VS_SKY = HEAD + `
uniform mat4 uMVP;
uniform float uGroundScale;
out vec3 vRay;
void main() {
  vec2 p = 2.0 * vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) - 1.0;
  mat3 camera = mat3(uMVP[0].xyw, uMVP[1].xyw, uMVP[2].xyw);
  vRay = (inverse(camera) * vec3(p, 1.0)) * vec3(uGroundScale, uGroundScale, 1.0);
  gl_Position = vec4(p, 1.0, 1.0);
}`;
const FS_SKY = HEAD + '#define BANK_SKY\n' + DECODE + `
in vec3 vRay;
out vec4 o;
void main() {
  vec3 sky = bankSky(normalize(vRay), normalize(uSun));
  o = vec4(pow(sky, vec3(1.0/2.2))*uOpacity, uOpacity);
}`;

export class WaterRenderer {
  constructor(gl, { rapids = false } = {}) {
    this.gl = gl;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float дэмжигдэхгүй');
    this.p2d = program(gl, FS_2D, VS_2D);
    this.p3d = program(gl, FS_3D(rapids), VS_3D(rapids));
    this.pUpd = program(gl, FS_PART_UPDATE, VS_FULL);
    this.pPart = program(gl, FS_PART, VS_PART);
    this.vao = gl.createVertexArray();
    this.slots = {};          // packed windows: 'main' (whole view), 'near' (3D, around the camera target)
    this.meshes = {};
    this.PN = 48;             // ТУРШИЛТ: 2,304 tracers (9,216 нь нарийн сувагт цагаан зурвас болж байв)
    this._cleanUnpack();
    this.parts = [0, 1].map(() => {
      const t = this._tex();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, this.PN, this.PN, 0, gl.RGBA, gl.FLOAT, new Float32Array(this.PN * this.PN * 4).fill(0).map((v, i) => (i % 4 === 2 ? 1 : 0)));
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, fb };
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.pi = 0;
    this.gridKey = null;
  }

  // the host view may leave a PIXEL_UNPACK_BUFFER / row-length state bound; texture uploads would fail silently
  _cleanUnpack() {
    const gl = this.gl;
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  }

  _tex() {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }

  /** Upload per-grid static layers (ground elevation, building mask) once per grid. */
  setGrid(grid) {
    if (this.gridKey === grid.key) return;
    const gl = this.gl;
    if (this.G) { gl.deleteTexture(this.G); gl.deleteTexture(this.B); }
    this._cleanUnpack();
    this.G = this._tex();
    const gz = new Float32Array(grid.W * grid.H * 2);
    for (let i = 0; i < grid.W * grid.H; i++) { gz[2 * i] = grid.ground[i]; gz[2 * i + 1] = grid.groundNat[i]; }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, grid.W, grid.H, 0, gl.RG, gl.FLOAT, gz);
    this.B = this._tex();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, grid.W, grid.H, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, grid.bld);
    if (grid.fineBld && this.fbSrc !== grid.fineBld) {        // fine building raster: uploaded once per context
      if (this.FB) gl.deleteTexture(this.FB);
      this.FB = this._tex();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, grid.fineW, grid.fineH, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, grid.fineBld);
      this.fbSrc = grid.fineBld;
    }
    this.grid = grid;
    this.gridKey = grid.key;
  }

  /** Upload the solver's packed window image into a slot. frame = {image|source, win, ow, oh} */
  upload(frame, reuse = false, slot = 'main') {
    const s = this.slots[slot] || (this.slots[slot] = { tex: this._tex(), has: false });
    s.frame = frame;
    if (reuse && s.has) return;                  // same water state and window: keep the texture
    const gl = this.gl;
    this._cleanUnpack();
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    const img = frame.image || frame.source;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (frame.image) { frame.image.close(); frame.image = null; }
    s.has = true;
  }

  _common(pr, d, slot = 'main') {
    const gl = this.gl, s = this.slots[slot], f = s.frame;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.uniform1i(pr.u.uEnc, 0);
    gl.uniform4fv(pr.u.uWin, f.win);
    gl.uniform2f(pr.u.uEncSize, f.ow, f.oh);
    if (pr.u.uEncTex) gl.uniform2f(pr.u.uEncTex, f.canvas.width, f.canvas.height);
    gl.uniform1i(pr.u.uMode, d.mode);
    gl.uniform1f(pr.u.uThr, d.thr);
    if (pr.u.uOpacity) gl.uniform1f(pr.u.uOpacity, d.opacity);
    if (pr.u.uTmax) gl.uniform1f(pr.u.uTmax, d.tmax);
    if (pr.u.uCell) gl.uniform1f(pr.u.uCell, this.grid.cellMerc);
    if (pr.u.uStyle) gl.uniform1i(pr.u.uStyle, d.waterStyle);
    if (pr.u.uTime) gl.uniform1f(pr.u.uTime, (d.animationTime ?? performance.now() / 1000) % 3600);   // keep float precision
    if (pr.u.uGroundScale) gl.uniform1f(pr.u.uGroundScale, this.grid.dx / this.grid.cellMerc);
    if (pr.u.uFlowValid) gl.uniform1i(pr.u.uFlowValid, d.flowValid !== false && !d.history && d.mode <= 2 ? 1 : 0);
    if (pr.u.uSun) gl.uniform3fv(pr.u.uSun, d.sun || [0.35, -0.45, 0.82]);
    if (pr.u.uArrows) gl.uniform1i(pr.u.uArrows, d.arrows ? 1 : 0);
  }

  _gridTex(pr, unitG, unitB) {
    const gl = this.gl;
    if (pr.u.uFB) {
      gl.activeTexture(gl.TEXTURE0 + unitB + 1); gl.bindTexture(gl.TEXTURE_2D, this.FB); gl.uniform1i(pr.u.uFB, unitB + 1);
      const g = this.grid;
      gl.uniform3f(pr.u.uFB3, g.off ? g.off[0] : 0, g.off ? g.off[1] : 0, this.FB ? g.F || 1 : 0);
    }
    if (pr.u.uG) { gl.activeTexture(gl.TEXTURE0 + unitG); gl.bindTexture(gl.TEXTURE_2D, this.G); gl.uniform1i(pr.u.uG, unitG); }
    if (pr.u.uB) { gl.activeTexture(gl.TEXTURE0 + unitB); gl.bindTexture(gl.TEXTURE_2D, this.B); gl.uniform1i(pr.u.uB, unitB); }
    if (pr.u.uGrid) gl.uniform2f(pr.u.uGrid, this.grid.W, this.grid.H);
  }

  /** Advance tracers (call once per frame before drawing). Restores framebuffer + viewport afterwards. */
  updateParticles(d, visDt, restore, slot = 'main') {
    const gl = this.gl, pr = this.pUpd, a = this.pi, b = 1 - a;
    this.partSlot = slot;
    const vp = gl.getParameter(gl.VIEWPORT);   // host bindRenderTarget() doesn't always restore it (3D)
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(pr.p);
    this._common(pr, { ...d, thr: Math.max(d.thr, 0.04) }, slot);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.parts[a].t); gl.uniform1i(pr.u.uPs, 1);
    gl.uniform1f(pr.u.uVisDt, visDt);
    gl.uniform1f(pr.u.uDx, this.grid.dx);
    gl.uniform1f(pr.u.uSeed, Math.random() * 1000);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.parts[b].fb);
    gl.viewport(0, 0, this.PN, this.PN);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.pi = b;
    restore();
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
  }

  draw2D(d, xf) {
    const gl = this.gl, pr = this.p2d;
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(pr.p);
    this._common(pr, d);
    this._gridTex(pr, 1, 2);
    gl.uniform1f(pr.u.uCell, this.grid.cellMerc);
    gl.uniform4fv(pr.u.uXf, xf);
    // The renderer is shared with Twin. Only opt in for a live flood map.
    const mapWater = this.slots.main.frame.mapWater && d.mode === 0 && d.waterStyle === 1 && !d.history && d.flowValid !== false;
    gl.uniform1i(pr.u.uMapWater, mapWater ? 1 : 0);
    gl.uniform1f(pr.u.uHill, d.hill);
    gl.uniform1f(pr.u.uBld, d.buildings ? 1 : 0);
    gl.uniform1f(pr.u.uDx, this.grid.dx);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (d.particles && d.mode <= 2 && !d.history) this._drawParticles(d, 0, xf, null);
    gl.bindVertexArray(null);
  }

  /** N×N grid of window-relative uv with indexed triangles (N in steps of 64, cached). */
  _mesh(N) {
    const gl = this.gl;
    if (this.meshes[N]) return this.meshes[N];
    const uv = new Float32Array(N * N * 2);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { uv[(j * N + i) * 2] = i / (N - 1); uv[(j * N + i) * 2 + 1] = j / (N - 1); }
    const idx = new Uint32Array((N - 1) * (N - 1) * 6);
    let k = 0;
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const a = j * N + i;
      idx.set([a, a + 1, a + N, a + 1, a + N + 1, a + N], k); k += 6;
    }
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return (this.meshes[N] = { vao, count: idx.length });
  }

  // Capture the opaque ground once, before either water pass. Keep the
  // readback on the GPU and use the analytic sky on unsupported targets.
  _bankScene(d, mvp, weight) {
    const gl = this.gl;
    const target = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    if (!target || !gl.getParameter(gl.DEPTH_BITS)) return null;
    this.sky ??= program(gl, FS_SKY, VS_SKY);
    const { p, u } = this.sky;
    gl.useProgram(p);
    gl.bindVertexArray(this.vao);
    gl.uniformMatrix4fv(u.uMVP, false, mvp);
    gl.uniform1f(u.uGroundScale, this.grid.dx / this.grid.cellMerc);
    gl.uniform3fv(u.uSun, d.sun || [0.35, -0.45, 0.82]);
    gl.uniform1f(u.uOpacity, weight);
    gl.depthFunc(gl.EQUAL);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthFunc(gl.LEQUAL);

    if (target !== gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) || gl.getParameter(gl.SAMPLES) > 0) return null;
    const format = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE);
    if (format !== gl.UNSIGNED_NORMALIZED) return null;
    const vp = gl.getParameter(gl.VIEWPORT);
    const [x, y, w, h] = vp;
    gl.activeTexture(gl.TEXTURE4);
    if (!this.scene || w !== this.scene.w || h !== this.scene.h) {
      if (this.scene) gl.deleteTexture(this.scene.tex);
      this._cleanUnpack();
      this.scene = { tex: this._tex(), w, h };
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x, y, w, h);
    return vp;
  }

  /** Water surface as a displaced mesh: a coarse pass over the whole view with a hole where
   *  the fine pass around the camera target draws. */
  draw3D(d, mvp, eye) {
    const gl = this.gl, pr = this.p3d;
    // Хоёр цонхны долгион нэг агшинд таарна.
    if (pr.u.uWaveSpacing && d.animationTime == null) d = { ...d, animationTime: performance.now() / 1000 };
    // grid-aligned mesh for a slot: spacing sp (power of two cells), origin snapped to sp
    const meshFor = (slot, cap) => {
      const w = this.slots[slot].frame.win, dim = Math.max(w[2] - w[0], w[3] - w[1]);
      // Усны дэлгэрэнгүй торыг зөвхөн ойрын идэвхтэй 3D цонхонд нягтруулна.
      let sp = 1;
      const waves = pr.u.uWaveSpacing && d.mode === 0 && d.waterStyle !== 0 && !d.history && d.flowValid !== false;
      if (waves && (slot === 'near' || !this.slots.near?.frame)) {
        while (sp * this.grid.dx > 0.7 && dim * 2 / sp <= cap - 2) sp *= 0.5;
      }
      while (dim / sp > cap - 2) sp *= 2;
      const ox = Math.floor(w[0] / sp) * sp, oy = Math.floor(w[1] / sp) * sp;
      const cells = Math.max(w[2] - ox, w[3] - oy);
      const N = Math.min(cap, Math.max(64, Math.ceil((cells / sp + 1) / 64) * 64));
      return { N, origin: [ox, oy, (N - 1) * sp], spacing: waves ? sp * this.grid.dx : 0 };
    };
    const near = this.slots.near?.frame ? this.slots.near : null;
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    const bank = pr.u.uAtBank && d.mode === 0 && d.waterStyle === 1 && d.opacity > 0 && !d.history && d.flowValid !== false
      ? (d.atBank || 0) : 0;
    const viewport = bank > 0 ? this._bankScene(d, mvp, bank) : null;
    gl.useProgram(pr.p);
    if (pr.u.uAtBank) {
      gl.uniform1f(pr.u.uAtBank, bank);
      gl.uniform1i(pr.u.uScene, viewport ? 4 : 0);
      gl.uniform4fv(pr.u.uViewport, viewport || [0, 0, 0, 0]);
    }
    gl.uniformMatrix4fv(pr.u.uMVP, false, mvp);
    gl.uniform3fv(pr.u.uEye, eye);
    gl.uniform3fv(pr.u.uEyeV, eye);
    gl.uniform1f(pr.u.uPxAng, d.pxAng || 0.0015);
    const passes = [['main', 512, near ? near.frame.win : [0, 0, -1, -1]]];
    if (near) passes.push(['near', 768, [0, 0, -1, -1]]);
    for (const [slot, cap, hole] of passes) {
      const mf = meshFor(slot, cap), m = this._mesh(mf.N);
      gl.bindVertexArray(m.vao);
      this._common(pr, d, slot);
      this._gridTex(pr, 1, 2);
      gl.uniform3fv(pr.u.uMesh, mf.origin);
      if (pr.u.uWaveSpacing) gl.uniform1f(pr.u.uWaveSpacing, mf.spacing);
      gl.uniform4fv(pr.u.uHole, hole);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(this.vao);
    if (d.particles && d.mode <= 2 && !d.history && d.flowValid !== false) this._drawParticles(d, 1, [0, 0, 0, 0], mvp, eye);
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  _drawParticles(d, is3D, xf, mvp, eye) {
    const gl = this.gl, pr = this.pPart;
    gl.useProgram(pr.p);
    this._common(pr, { ...d, thr: Math.max(d.thr, 0.04) }, this.partSlot || 'main');
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.parts[this.pi].t); gl.uniform1i(pr.u.uPs, 1);
    this._gridTex(pr, 2, 3);
    gl.uniform1i(pr.u.uPN, this.PN);
    gl.uniform1i(pr.u.uIs3D, is3D);
    gl.uniform1f(pr.u.uDx, this.grid.dx);
    gl.uniform1f(pr.u.uTail, is3D ? Math.max(2, (d.visDt || 0) * 10) : d.visDt * 10);
    if (is3D) gl.uniform3fv(pr.u.uEyeV, eye);
    gl.uniform1f(pr.u.uCell, this.grid.cellMerc);
    gl.uniform4fv(pr.u.uXf, xf);
    gl.uniformMatrix4fv(pr.u.uMVP, false, mvp || new Float32Array(16));
    gl.drawArrays(gl.LINES, 0, this.PN * this.PN * 2);
  }
}
