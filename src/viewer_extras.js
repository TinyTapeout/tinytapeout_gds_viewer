// Camera controls, filters/shaders and image export for the GDS viewer.
// viewer.js owns the scene; this module talks to it through the small `ctx` object.
import * as THREE from 'three';
import {
  CAMERA_PRESETS,
  CENTERED_PRESETS,
  applyPose,
  fitPoseToBox,
  poseFromCamera,
  positionFromOrbit,
  tightClipPlanes,
} from './camera_tools.js';
import { buildVectorSvg } from './export_svg.js';
import { ADJUSTMENT_DEFAULTS, FILTERS, FILTER_NAMES, PostFX } from './post_fx.js';

const RESOLUTION_PRESETS = {
  'Viewport (1x)': { scale: 1 },
  'Viewport 2x': { scale: 2 },
  'Viewport 4x': { scale: 4 },
  'HD 1920 x 1080': { w: 1920, h: 1080 },
  'QHD 2560 x 1440': { w: 2560, h: 1440 },
  '4K 3840 x 2160': { w: 3840, h: 2160 },
  '8K 7680 x 4320': { w: 7680, h: 4320 },
  'Square 2048': { w: 2048, h: 2048 },
  'Square 4096': { w: 4096, h: 4096 },
  'Portrait 2160 x 3840': { w: 2160, h: 3840 },
  Custom: {},
};

const BACKGROUNDS = ['Viewer default', 'Black', 'Transparent', 'Custom'];
const CHECKERBOARD =
  'conic-gradient(#3a3a3a 25%, #2c2c2c 0 50%, #3a3a3a 0 75%, #2c2c2c 0) 0 0 / 24px 24px';

function parseHex(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Put several lil-gui controllers side by side in one row (used for the preset buttons). */
function addButtonRow(folder, items) {
  const row = document.createElement('div');
  row.style.display = 'flex';
  folder.$children.appendChild(row);
  for (const [label, fn] of items) {
    const holder = { fn };
    const controller = folder.add(holder, 'fn').name(label);
    controller.domElement.style.flex = '1 1 0';
    controller.domElement.style.minWidth = '0';
    row.appendChild(controller.domElement);
  }
}

/**
 * ctx: {
 *   getScene, getCamera, getRenderer, getControls, rebuildControls(target), getRootGroup,
 *   getBounds() -> Box3|null, getAntialias(), isBWMode(), stopCameraAnimation(),
 *   prepareExport() -> restore(), getDesignName()
 * }
 */
export function createExtras(ctx) {
  const postFx = new PostFX();
  const bgColor = new THREE.Color();
  const sizeVec = new THREE.Vector2();

  const cam = {
    posX: 0,
    posY: 0,
    posZ: 0,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    distance: 0,
    azimuth: -90,
    elevation: 90,
    roll: 0,
    fov: 50,
  };
  const camControllers = {};
  const lastPose = new Float64Array(12).fill(NaN);

  const exportSettings = {
    format: 'PNG',
    resolution: 'Viewport 2x',
    width: 1920,
    height: 1080,
    quality: 0.92,
    background: 'Viewer default',
    customBackground: '#000000',
    maxTriangles: 400,
  };
  let exportControllers = {};
  let exporting = false;
  let filterOptionsFolder;
  let filterSelect;

  // ---------------------------------------------------------------- toast
  const toastEl = document.createElement('div');
  Object.assign(toastEl.style, {
    position: 'absolute',
    left: '50%',
    bottom: '24px',
    transform: 'translateX(-50%)',
    padding: '8px 14px',
    background: 'rgba(24,24,24,0.92)',
    color: 'white',
    borderRadius: '4px',
    font: '12px Roboto, sans-serif',
    display: 'none',
    zIndex: 2000,
    maxWidth: '70vw',
    textAlign: 'center',
  });
  document.body.appendChild(toastEl);
  let toastTimer;
  function toast(message, isError = false) {
    toastEl.textContent = message;
    toastEl.style.border = isError ? '1px solid #c0504d' : '1px solid #444';
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.style.display = 'none'), isError ? 9000 : 4000);
  }

  // ----------------------------------------------------------- background
  /** Sets scene.background / clear colour for the chosen background; returns the Color or null. */
  function applyBackground() {
    const scene = ctx.getScene();
    const mode = exportSettings.background;
    if (mode === 'Transparent') {
      scene.background = null;
      ctx.getRenderer().setClearColor(0x000000, 0);
      return null;
    }
    if (mode === 'Black') bgColor.setRGB(0, 0, 0, THREE.LinearSRGBColorSpace);
    else if (mode === 'Custom') {
      const [r, g, b] = parseHex(exportSettings.customBackground);
      bgColor.setRGB(r, g, b, THREE.LinearSRGBColorSpace); // exact picked colour on screen
    } else bgColor.set(ctx.isBWMode() ? 0x000000 : 0x606060); // the viewer's original look
    scene.background = bgColor;
    return bgColor;
  }

  function updateBodyBackground() {
    document.body.style.background =
      exportSettings.background === 'Transparent' ? CHECKERBOARD : '';
  }

  // ----------------------------------------------------------------- view
  function liveSamples() {
    const r = ctx.getRenderer();
    return ctx.getAntialias() ? Math.min(4, r.capabilities.maxSamples) : 0;
  }

  /** Main render of the viewport (through the filter pipeline only when needed). */
  function renderView() {
    const renderer = ctx.getRenderer();
    const scene = ctx.getScene();
    const camera = ctx.getCamera();
    if (!postFx.isActive()) {
      renderer.render(scene, camera);
      return;
    }
    const size = renderer.getDrawingBufferSize(sizeVec);
    postFx.render(renderer, scene, camera, {
      width: size.x,
      height: size.y,
      scale: size.y / window.innerHeight,
      samples: liveSamples(),
      straight: false,
      flipY: false,
    });
  }

  function beginFrame() {
    applyBackground();
    syncCameraGui();
  }

  // --------------------------------------------------------------- camera
  function poseSignature(camera, target) {
    const q = camera.quaternion;
    return [
      camera.position.x,
      camera.position.y,
      camera.position.z,
      target.x,
      target.y,
      target.z,
      q.x,
      q.y,
      q.z,
      q.w,
      camera.fov,
      camera.aspect,
    ];
  }

  function syncCameraGui() {
    if (!camControllers.posX) return;
    const camera = ctx.getCamera();
    const controls = ctx.getControls();
    if (!camera || !controls) return;
    const sig = poseSignature(camera, controls.target);
    let changed = false;
    for (let i = 0; i < sig.length; i++) {
      if (sig[i] !== lastPose[i]) {
        changed = true;
        lastPose[i] = sig[i];
      }
    }
    if (!changed) return;
    Object.assign(cam, poseFromCamera(camera, controls.target, cam.azimuth));
    for (const c of Object.values(camControllers)) c.updateDisplay();
  }

  function applyFromGui(kind) {
    const camera = ctx.getCamera();
    ctx.stopCameraAnimation();
    if (kind === 'fov') {
      camera.fov = cam.fov;
      camera.updateProjectionMatrix();
    }
    const target = new THREE.Vector3(cam.targetX, cam.targetY, cam.targetZ);
    const position =
      kind === 'orbit'
        ? positionFromOrbit(target, Math.max(cam.distance, 1e-6), cam.azimuth, cam.elevation)
        : new THREE.Vector3(cam.posX, cam.posY, cam.posZ);
    ctx.rebuildControls(applyPose(camera, position, target, cam.roll, cam.azimuth));
  }

  function fitTo(azimuth, elevation, roll, centered = false) {
    const bounds = ctx.getBounds();
    if (!bounds) return;
    const camera = ctx.getCamera();
    ctx.stopCameraAnimation();
    const fit = fitPoseToBox(
      bounds,
      { fov: camera.fov, aspect: camera.aspect },
      azimuth,
      elevation,
      roll,
      1.06,
      centered,
    );
    ctx.rebuildControls(applyPose(camera, fit.position, fit.target, roll, azimuth));
  }

  function zoomToFit() {
    const pose = poseFromCamera(ctx.getCamera(), ctx.getControls().target, cam.azimuth);
    fitTo(pose.azimuth, pose.elevation, pose.roll);
  }

  /** Called whenever a (new) design has been built: re-range the sliders around it. */
  function onSceneBuilt() {
    const bounds = ctx.getBounds();
    if (!bounds || !camControllers.posX) return;
    const size = bounds.getSize(new THREE.Vector3());
    const c = bounds.getCenter(new THREE.Vector3());
    const e = Math.max(size.x, size.y, size.z, 1);
    const setRange = (ctrl, lo, hi) => ctrl.min(lo).max(hi).updateDisplay();
    setRange(camControllers.posX, c.x - 6 * e, c.x + 6 * e);
    setRange(camControllers.posY, c.y - 6 * e, c.y + 6 * e);
    setRange(camControllers.posZ, c.z - 6 * e, c.z + 6 * e);
    setRange(camControllers.targetX, c.x - 2 * e, c.x + 2 * e);
    setRange(camControllers.targetY, c.y - 2 * e, c.y + 2 * e);
    setRange(camControllers.targetZ, c.z - 2 * e, c.z + 2 * e);
    setRange(camControllers.distance, 0.01, 8 * e);
    lastPose.fill(NaN);
  }

  function initCameraGui(gui) {
    const folder = gui.addFolder('Camera');
    folder.open();

    addButtonRow(folder, [
      [
        CAMERA_PRESETS[0].name,
        () => fitTo(CAMERA_PRESETS[0].azimuth, CAMERA_PRESETS[0].elevation, 0),
      ],
      [
        CAMERA_PRESETS[1].name,
        () => fitTo(CAMERA_PRESETS[1].azimuth, CAMERA_PRESETS[1].elevation, 0),
      ],
    ]);
    addButtonRow(folder, [
      [
        CAMERA_PRESETS[2].name,
        () => fitTo(CAMERA_PRESETS[2].azimuth, CAMERA_PRESETS[2].elevation, 0),
      ],
      [
        CAMERA_PRESETS[3].name,
        () => fitTo(CAMERA_PRESETS[3].azimuth, CAMERA_PRESETS[3].elevation, 0),
      ],
    ]);
    addButtonRow(folder, [
      [
        CAMERA_PRESETS[4].name,
        () => fitTo(CAMERA_PRESETS[4].azimuth, CAMERA_PRESETS[4].elevation, 0),
      ],
      ['Zoom to fit', zoomToFit],
    ]);

    const fCentered = folder.addFolder('Centered views');
    fCentered.open();
    for (let i = 0; i < CENTERED_PRESETS.length; i += 2) {
      addButtonRow(
        fCentered,
        CENTERED_PRESETS.slice(i, i + 2).map((p) => [
          p.name,
          () => fitTo(p.azimuth, p.elevation, 0, true),
        ]),
      );
    }

    const num = (parent, key, label, min, max, step, decimals, kind) => {
      const c = parent.add(cam, key, min, max).name(label);
      c.step(step, false).decimals(decimals);
      c.onChange(() => applyFromGui(kind));
      camControllers[key] = c;
      return c;
    };

    const fPos = folder.addFolder('Position');
    num(fPos, 'posX', 'X', -1000, 1000, 0.001, 3, 'pos');
    num(fPos, 'posY', 'Y', -1000, 1000, 0.001, 3, 'pos');
    num(fPos, 'posZ', 'Z', -1000, 1000, 0.001, 3, 'pos');

    const fTarget = folder.addFolder('Look at');
    num(fTarget, 'targetX', 'X', -1000, 1000, 0.001, 3, 'target');
    num(fTarget, 'targetY', 'Y', -1000, 1000, 0.001, 3, 'target');
    num(fTarget, 'targetZ', 'Z', -1000, 1000, 0.001, 3, 'target');

    const fOrbit = folder.addFolder('Orbit angles');
    num(fOrbit, 'azimuth', 'Azimuth (deg)', -180, 180, 0.01, 2, 'orbit');
    num(fOrbit, 'elevation', 'Elevation (deg)', -90, 90, 0.01, 2, 'orbit');
    num(fOrbit, 'distance', 'Distance', 0.01, 2000, 0.001, 3, 'orbit');

    num(folder, 'roll', 'Roll (deg)', -180, 180, 0.01, 2, 'pose');
    num(folder, 'fov', 'Field of view (deg)', 5, 120, 0.1, 1, 'fov');
  }

  // -------------------------------------------------------------- filters
  function rebuildFilterOptions() {
    [...filterOptionsFolder.controllers].forEach((c) => c.destroy());
    const f = FILTERS[postFx.filterName];
    const v = postFx.values[postFx.filterName];
    f.params.forEach((p) => {
      filterOptionsFolder.add(v.params, p.key, p.min, p.max, p.step).name(p.label);
    });
    f.colors.forEach((c) => filterOptionsFolder.addColor(v.colors, c.key).name(c.label));
    filterOptionsFolder.show(f.params.length + f.colors.length > 0);
  }

  function initFilterGui(gui) {
    const folder = gui.addFolder('Filters / Shaders');
    folder.close();

    const state = { filter: postFx.filterName };
    filterSelect = folder
      .add(state, 'filter', FILTER_NAMES)
      .name('Filter')
      .onChange((name) => {
        postFx.filterName = name;
        rebuildFilterOptions();
      });

    filterOptionsFolder = folder.addFolder('Filter options');
    filterOptionsFolder.open();

    const adj = folder.addFolder('Adjustments');
    adj.open();
    adj.add(postFx.adjust, 'mix', 0, 1, 0.01).name('Intensity');
    adj.add(postFx.adjust, 'brightness', -0.5, 0.5, 0.01).name('Brightness');
    adj.add(postFx.adjust, 'contrast', 0.2, 3, 0.01).name('Contrast');
    adj.add(postFx.adjust, 'saturation', 0, 3, 0.01).name('Saturation');
    adj.add(postFx.adjust, 'grain', 0, 1, 0.01).name('Film grain');
    adj.add(postFx.adjust, 'vignette', 0, 1, 0.01).name('Vignette');

    folder
      .add(
        {
          reset: () => {
            Object.assign(postFx.adjust, ADJUSTMENT_DEFAULTS);
            const f = FILTERS[postFx.filterName];
            const v = postFx.values[postFx.filterName];
            f.params.forEach((p) => (v.params[p.key] = p.value));
            f.colors.forEach((c) => (v.colors[c.key] = c.value));
            gui.controllersRecursive().forEach((c) => c.updateDisplay());
          },
        },
        'reset',
      )
      .name('Reset filter');

    rebuildFilterOptions();
  }

  // --------------------------------------------------------------- export
  function resolveSize() {
    const renderer = ctx.getRenderer();
    const preset = RESOLUTION_PRESETS[exportSettings.resolution];
    let w;
    let h;
    if (preset && preset.scale) {
      const base = renderer.getDrawingBufferSize(sizeVec);
      w = Math.round(base.x * preset.scale);
      h = Math.round(base.y * preset.scale);
    } else if (preset && preset.w) {
      w = preset.w;
      h = preset.h;
    } else {
      w = Math.round(exportSettings.width);
      h = Math.round(exportSettings.height);
    }
    return { w, h };
  }

  function refreshSizeFields() {
    const preset = RESOLUTION_PRESETS[exportSettings.resolution];
    const custom = !preset || (!preset.scale && !preset.w);
    if (!custom) {
      const { w, h } = resolveSize();
      exportSettings.width = w;
      exportSettings.height = h;
    }
    exportControllers.width.disable(!custom).updateDisplay();
    exportControllers.height.disable(!custom).updateDisplay();
  }

  function refreshExportVisibility() {
    exportControllers.quality.show(exportSettings.format === 'JPG');
    exportControllers.maxTriangles.show(exportSettings.format.startsWith('SVG'));
    exportControllers.customBackground.show(exportSettings.background === 'Custom');
  }

  function maxImageSide() {
    const renderer = ctx.getRenderer();
    const gl = renderer.getContext();
    return Math.min(
      renderer.capabilities.maxTextureSize,
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      16384,
    );
  }

  const safeName = (s) => String(s || 'design').replace(/[^a-z0-9_.-]+/gi, '_');

  async function doExport() {
    if (exporting) return;
    const bounds = ctx.getBounds();
    if (!bounds) {
      toast('Nothing to export yet - load a design first.', true);
      return;
    }
    exporting = true;
    exportControllers.run.name('Exporting...');
    await nextFrame(); // let the button label paint before the heavy work
    await nextFrame();

    const renderer = ctx.getRenderer();
    const scene = ctx.getScene();
    const camera = ctx.getCamera();
    const saved = { aspect: camera.aspect, near: camera.near, far: camera.far };
    const restoreSelection = ctx.prepareExport();
    let blob = null;
    let filename = '';
    let message = '';

    try {
      const { w, h } = resolveSize();
      const maxSide = maxImageSide();
      if (!(w >= 1 && h >= 1)) throw new Error('Invalid export size.');
      const isSvg = exportSettings.format.startsWith('SVG');
      if (!isSvg && (w > maxSide || h > maxSide)) {
        throw new Error(
          `This GPU supports images up to ${maxSide} px per side (requested ${w} x ${h}).`,
        );
      }

      camera.aspect = w / h;
      const clip = tightClipPlanes(camera, bounds);
      camera.near = clip.near;
      camera.far = clip.far;
      camera.updateProjectionMatrix();

      const isJpg = exportSettings.format === 'JPG';
      const wanted = exportSettings.background;
      if (isJpg && wanted === 'Transparent') exportSettings.background = 'Black'; // no alpha in JPG
      const bg = applyBackground();
      exportSettings.background = wanted;

      const base = `${safeName(ctx.getDesignName())}_${w}x${h}`;
      const tag =
        postFx.filterName !== 'None' && !isSvg
          ? '_' + safeName(postFx.filterName.toLowerCase())
          : '';

      if (isSvg) {
        const hex = bg
          ? '#' +
            [bg.r, bg.g, bg.b]
              .map((v) =>
                Math.round(v * 255)
                  .toString(16)
                  .padStart(2, '0'),
              )
              .join('')
          : null;
        const result = buildVectorSvg({
          scene,
          root: ctx.getRootGroup(),
          camera,
          width: w,
          height: h,
          background: hex,
          maxTriangles: Math.round(exportSettings.maxTriangles * 1000),
        });
        blob = new Blob([result.svg], { type: 'image/svg+xml' });
        filename = `${base}.svg`;
        message =
          `Saved ${filename} (${result.triangles.toLocaleString()} triangles` +
          (postFx.isActive() ? ', shaders are not applied to vector output)' : ')');
      } else {
        const pixelCount = w * h;
        const samples = pixelCount > 36e6 ? 0 : Math.min(4, renderer.capabilities.maxSamples);
        const pixels = postFx.renderToPixels(
          renderer,
          scene,
          camera,
          w,
          h,
          h / window.innerHeight,
          samples,
        );
        const raw = document.createElement('canvas');
        raw.width = w;
        raw.height = h;
        raw
          .getContext('2d')
          .putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), w, h), 0, 0);
        let canvas = raw;
        if (isJpg) {
          canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const c2 = canvas.getContext('2d');
          c2.fillStyle = '#000';
          c2.fillRect(0, 0, w, h);
          c2.drawImage(raw, 0, 0);
        }
        const mime = isJpg ? 'image/jpeg' : 'image/png';
        const ext = isJpg ? 'jpg' : 'png';
        filename = `${base}${tag}.${ext}`;
        blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, exportSettings.quality));
        if (!blob)
          throw new Error('The browser could not encode an image this large. Try a smaller size.');
        message = `Saved ${filename}`;
      }
    } catch (err) {
      console.error('Export failed', err);
      message = 'Export failed: ' + (err && err.message ? err.message : err);
      blob = null;
    } finally {
      camera.aspect = saved.aspect;
      camera.near = saved.near;
      camera.far = saved.far;
      camera.updateProjectionMatrix();
      restoreSelection();
      renderer.setRenderTarget(null);
      exporting = false;
      exportControllers.run.name('Export image');
    }

    if (blob) {
      downloadBlob(blob, filename);
      toast(message);
    } else {
      toast(message, true);
    }
  }

  function initExportGui(gui) {
    const folder = gui.addFolder('Export');
    folder.close();
    const c = exportControllers;

    c.format = folder
      .add(exportSettings, 'format', ['PNG', 'JPG', 'SVG (vector)'])
      .name('Format')
      .onChange(refreshExportVisibility);
    c.resolution = folder
      .add(exportSettings, 'resolution', Object.keys(RESOLUTION_PRESETS))
      .name('Resolution')
      .onChange(refreshSizeFields);
    c.width = folder
      .add(exportSettings, 'width', 16, 16384, 1)
      .name('Width (px)')
      .onChange(() => {
        exportSettings.resolution = 'Custom';
        c.resolution.updateDisplay();
      });
    c.height = folder
      .add(exportSettings, 'height', 16, 16384, 1)
      .name('Height (px)')
      .onChange(() => {
        exportSettings.resolution = 'Custom';
        c.resolution.updateDisplay();
      });
    c.quality = folder.add(exportSettings, 'quality', 0.5, 1, 0.01).name('JPG quality');
    c.background = folder
      .add(exportSettings, 'background', BACKGROUNDS)
      .name('Background')
      .onChange(() => {
        updateBodyBackground();
        refreshExportVisibility();
      });
    c.customBackground = folder.addColor(exportSettings, 'customBackground').name('Custom color');
    c.maxTriangles = folder
      .add(exportSettings, 'maxTriangles', 50, 3000, 10)
      .name('SVG max tris (k)');
    c.run = folder.add({ run: doExport }, 'run').name('Export image');

    refreshExportVisibility();
    refreshSizeFields();
    window.addEventListener('resize', refreshSizeFields);
  }

  function initGui(gui) {
    initCameraGui(gui);
    initFilterGui(gui);
  }

  return {
    initGui,
    initExportGui,
    beginFrame,
    renderView,
    onSceneBuilt,
    releaseGpu: () => postFx.releaseTargets(),
  };
}
