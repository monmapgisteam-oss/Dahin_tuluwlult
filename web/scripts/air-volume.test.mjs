import assert from "node:assert/strict";
import test from "node:test";
import { registerProject } from "./project-modules.mjs";

const project = registerProject();
const { projectVolume, paintVolume, plumeRise, gerLocator } = await import("../src/lib/air/volume.ts");
const { AIR_SCALE } = await import("../src/lib/air/appearance.ts");
project.deregister();

function sceneForTest() {
  const values = new Float32Array(64);
  values[2 * 8 + 3] = 320;
  return {
    field: { values, max: 320 },
    grid: { x0: 0, y0: 0, nx: 8, ny: 8, cell: 20 },
    sources: [{ x: 0, y: 0, q: 1 }],
    wind: { u10: 3, sector: 12, cls: "D", wake: { H: 4 } },
    rate: .005,
  };
}

function cameraForTest() {
  return {
    ready: true, container: {}, width: 800, height: 600,
    camera: { position: { x: 0, y: -300, z: 205, clone: () => ({}) }, heading: 0, tilt: 45, fov: 56 },
    toMap: () => null,
    groundView: { elevationSampler: { elevationAt: x => 5 + x / 10 } },
    toScreen: p => ({ x: 400 + p.x, y: 300 - p.y - p.z }),
  };
}

test("the visual plume leaves the stack vertically, then bends and drifts with wind", () => {
  assert.deepEqual(plumeRise(0, 3, 12), { along: 0, up: 0 });
  const start = plumeRise(1, 3, 12), end = plumeRise(30, 3, 12);
  assert.ok(start.up > start.along);
  assert.ok(end.along > end.up && end.up > start.up);
  assert.ok(plumeRise(30, 6, 12).along > end.along);
});

test("3D smoke anchors to terrain, respects camera rotation and leaves the PM grid untouched", () => {
  const scene = sceneForTest(), view = cameraForTest(), values = scene.field.values.slice();
  const v = projectVolume(view, scene, true);
  assert.equal(v.emitters[0].sy, 300 - 5 - 4);
  assert.ok(v.emitters[0].terrainRise > 0 && v.right > .99);
  assert.equal(v.haze.length, 1);
  assert.deepEqual(scene.field.values, values);
  view.camera.heading = 180;
  view.camera.position.y = 300;
  const reverse = projectVolume(view, scene, false);
  assert.ok(reverse.right < -.99);
  assert.equal(reverse.haze.length, 0);
});

test("no projection for detached scenes, missing terrain or sources behind the camera", () => {
  const scene = sceneForTest(), view = cameraForTest();
  assert.equal(projectVolume({ ready: false }, scene, true), undefined);
  assert.equal(projectVolume({ ...view, container: null }, scene, true), undefined);
  assert.equal(projectVolume({ ...view, groundView: {} }, scene, true), undefined);
  view.camera.position.y = 1500;
  const v = projectVolume(view, scene, true);
  assert.equal(v.emitters.length + v.haze.length, 0);
});

test("the rendered ger centre and local flue offset set the outlet independently of the PM height", () => {
  const view = cameraForTest(), scene = sceneForTest();
  const ger = { x: 12, y: 6095396.28 }, other = { x: 13, y: ger.y };
  const source = { x: (ger.x + .06) * AIR_SCALE, y: (ger.y - .02) * AIR_SCALE, q: 1, ger: true };
  scene.sources = [source];
  const original = structuredClone(scene);
  view.camera.position.y += ger.y;
  view.toScreen = p => ({ x: p.x, y: p.z });
  const locate = gerLocator([other, ger]);
  const tip = projectVolume(view, scene, false, locate).emitters[0];
  assert.ok(Math.abs(tip.sx - ger.x - .24 * Math.cosh(ger.y / 6378137)) < 1e-6);
  assert.ok(Math.abs(tip.sy - (5 + ger.x / 10 + 3.30)) < 1e-6);
  assert.deepEqual(scene, original);
  assert.deepEqual(locate({ x: 0, y: 0, ger: true }), { x: 0, y: 0 });
  view.groundView.elevationSampler.noDataValue = 5 + ger.x / 10;
  assert.equal(projectVolume(view, scene, false, locate).emitters.length, 0);
});

test("at street level a closer surface can hide a ger jet without removing its PM or haze", () => {
  const view = cameraForTest(), scene = sceneForTest();
  scene.sources[0].ger = true;
  view.camera.tilt = 86;
  view.camera.position.z = 12;
  view.camera.position.y = -70;
  const open = projectVolume(view, scene, true);
  assert.equal(open.emitters.length, 1);
  view.toMap = () => ({ x: 0, y: -15, z: 9 });
  const behindWall = projectVolume(view, scene, true);
  assert.equal(behindWall.emitters.length, 0);
  assert.deepEqual(behindWall.haze, open.haze);
});

test("the house ID anchors both the smoke and pin to the rendered one- or two-storey roof", () => {
  const view = cameraForTest(), scene = sceneForTest();
  scene.sources[0].bid = 7;
  const original = structuredClone(scene);
  // The nearest roof is not necessarily the correct one.
  const houses = new Map([[9, { x: 0, y: 0, floors: 1 }], [7, { x: 12, y: 18, floors: 1 }]]);
  const project = smoke => projectVolume(view, scene, smoke, undefined, houses).emitters[0];
  for (const [floors, height] of [[1, 5.1], [2, 8]]) {
    houses.get(7).floors = floors;
    const jet = project(true);
    assert.equal(jet.sx, 412);
    assert.ok(Math.abs(jet.sy - (300 - 18 - 6.2 - height)) < 1e-6);
    assert.ok(jet.bore > 0);
    const pin = project(false);
    assert.equal(pin.sx, jet.sx);
    assert.equal(pin.sy, jet.sy);
  }
  assert.deepEqual(scene, original);
});

test("missing and occluded house models suppress only local jets and markers", () => {
  const view = cameraForTest(), scene = sceneForTest();
  scene.sources[0].bid = 7;
  view.camera.tilt = 86;
  view.camera.position.z = 12;
  view.camera.position.y = -70;
  const houses = new Map([[7, { x: 0, y: 0, floors: 2 }]]);
  const project = () => projectVolume(view, scene, true, undefined, houses);
  const open = project();
  assert.equal(open.emitters.length, 1);
  assert.ok(open.haze.length);
  view.toMap = () => ({ x: 0, y: -15, z: 9 });
  assert.equal(project().emitters.length, 0);
  assert.deepEqual(project().haze, open.haze);
  view.toMap = () => null;
  houses.clear();
  assert.equal(project().emitters.length, 0);
  assert.deepEqual(project().haze, open.haze);
  assert.equal(projectVolume(view, scene, false, undefined, houses).emitters.length, 0);
  assert.equal(projectVolume(view, scene, true).emitters.length, 1);
  scene.sources.push({ x: 0, y: 1, q: 1, ger: true });
  assert.equal(project().emitters.length, 1);
});

test("paused smoke is repeatable, moves on playback and does not alter the visual field", t => {
  const previous = globalThis.document;
  const atlas = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: img => assert.ok(img.data.some((x, i) => i % 4 === 3 && x > 0)),
  };
  globalThis.document = { createElement: () => ({ getContext: () => atlas }) };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const scene = sceneForTest(), view = cameraForTest();
  const volume = projectVolume(view, scene, true), original = structuredClone(volume);
  const frame = time => {
    const draws = [];
    const ctx = { globalAlpha: 1, drawImage(_, ...params) { draws.push([this.globalAlpha, ...params]); } };
    const haze = { canvas: {}, setTransform() {}, clearRect() {}, drawImage: ctx.drawImage };
    paintVolume(ctx, volume, time, haze);
    assert.deepEqual(haze.canvas, { width: view.width / 2, height: view.height / 2 });
    assert.equal(ctx.globalAlpha, 1);
    assert.ok(draws.length > 1 && draws.every(row => row.every(Number.isFinite)));
    return draws;
  };
  const paused = frame(0);
  assert.deepEqual(frame(0), paused);
  assert.notDeepEqual(frame(1), paused);
  assert.deepEqual(volume, original);

  // Sample the first puff at multiple playback phases. It must never detach
  // from the pipe as subsequent puffs move and grow.
  view.camera.position.y = -50;
  view.camera.position.z = 11;
  view.camera.tilt = 86;
  const houses = new Map([[7, { x: 12, y: 16, floors: 2 }]]);
  for (const source of [{ ger: true }, { bid: 7 }]) {
    scene.sources = [{ x: 0, y: 0, q: 1, ...source }];
    const near = projectVolume(view, scene, true, undefined, houses);
    const tip = near.emitters[0];
    for (const time of [0, .02, 1, 7.34, 90]) {
      const draws = [];
      const ctx = { drawImage(_, sx, sy, sw, sh, x, y, w, h) {
        draws.push({ x: x + w / 2, y: y + h / 2, w, alpha: this.globalAlpha });
      } };
      paintVolume(ctx, near, time, { canvas: {}, setTransform() {}, clearRect() {}, drawImage() {} });
      const first = draws.at(-1);
      assert.ok(Math.hypot(first.x - tip.sx, first.y - tip.sy) < .01);
      assert.ok(first.alpha > .1 && first.w < (source.ger ? .3 : .4) * tip.px);
      assert.ok(draws.at(-6).y < first.y && draws.at(-6).w > first.w);
    }
  }
});
