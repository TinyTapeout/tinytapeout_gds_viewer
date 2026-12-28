// Vector (SVG) export of the current view.
//
// Every visible triangle of every visible InstancedMesh is projected through the camera, shaded
// with the scene's directional lights (same flat Lambert-style look as the viewer, minus the
// specular term) and written out back-to-front (painter's algorithm), merging neighbouring
// triangles with the same colour into one <path>.
//
// This is an approximation of the WebGL render: no specular highlights, no shaders/filters and
// depth order is per-triangle rather than per-pixel. It is meant for logos / posters / print
// where a scalable file is more valuable than pixel-perfect shading.
import * as THREE from 'three';

const geometryCache = new WeakMap();

/** Per-geometry data that doesn't depend on the instance: z range + horizontal-face flags. */
function geometryInfo(geometry) {
  let info = geometryCache.get(geometry);
  if (info) return info;

  const pos = geometry.getAttribute('position').array;
  const index = geometry.index ? geometry.index.array : null;
  const vertexCount = pos.length / 3;
  const triCount = index ? index.length / 3 : vertexCount / 3;

  let zmin = Infinity;
  let zmax = -Infinity;
  for (let i = 2; i < pos.length; i += 3) {
    if (pos[i] < zmin) zmin = pos[i];
    if (pos[i] > zmax) zmax = pos[i];
  }

  // +1: horizontal face on top (outward normal +Z), -1: horizontal face on the bottom,
  //  0: anything else (side walls). The extruded prisms are closed, so bottom faces are only
  // visible from below and top faces only from above.
  const flags = new Int8Array(triCount);
  const eps = 1e-6 * Math.max(1, zmax - zmin);
  for (let t = 0; t < triCount; t++) {
    const a = index ? index[t * 3] : t * 3;
    const b = index ? index[t * 3 + 1] : t * 3 + 1;
    const c = index ? index[t * 3 + 2] : t * 3 + 2;
    const za = pos[a * 3 + 2];
    const zb = pos[b * 3 + 2];
    const zc = pos[c * 3 + 2];
    if (Math.abs(za - zb) < eps && Math.abs(zb - zc) < eps) {
      flags[t] = Math.abs(za - zmax) <= Math.abs(za - zmin) ? 1 : -1;
    }
  }

  info = { pos, index, vertexCount, triCount, flags, zmin, zmax };
  geometryCache.set(geometry, info);
  return info;
}

function collectLights(scene) {
  scene.updateMatrixWorld(true);
  const lights = [];
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  scene.traverse((o) => {
    if (!o.isDirectionalLight || !o.visible) return;
    o.getWorldPosition(p);
    if (o.target) o.target.getWorldPosition(q);
    else q.set(0, 0, 0);
    const dir = p.clone().sub(q).normalize(); // from the surface towards the light
    lights.push({
      dir,
      r: (o.color.r * o.intensity) / Math.PI,
      g: (o.color.g * o.intensity) / Math.PI,
      b: (o.color.b * o.intensity) / Math.PI,
    });
  });
  return lights;
}

function collectMeshes(root, camera) {
  const meshes = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isInstancedMesh || o.count === 0) return;
    // Visible = own flag + all ancestors + the camera's layer mask (layer toggles in the GUI).
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    if (!camera.layers.test(o.layers)) return;
    meshes.push(o);
  });
  return meshes;
}

const toHex = (r, g, b) => '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
const fmt = (v) => String(Math.round(v * 100) / 100);

/**
 * @param {object} opts
 * @param {THREE.Scene} opts.scene     scene holding the lights
 * @param {THREE.Object3D} opts.root   object containing the InstancedMeshes
 * @param {THREE.PerspectiveCamera} opts.camera  camera whose aspect already matches width/height
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {string|null} opts.background  '#rrggbb' or null for a transparent SVG
 * @param {number} opts.maxTriangles     abort when more triangles than this survive culling
 * @returns {{svg: string, triangles: number}}
 */
export function buildVectorSvg({ scene, root, camera, width, height, background, maxTriangles }) {
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  const lights = collectLights(scene);
  const meshes = collectMeshes(root, camera);
  const viewProj = new THREE.Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  const camPos = camera.position;

  // Output buffers: 6 screen coordinates + sort key + packed colour per triangle.
  let capacity = Math.min(maxTriangles, 1 << 16);
  let coords = new Float32Array(capacity * 6);
  let keys = new Float32Array(capacity);
  let colors = new Uint32Array(capacity);
  let ranks = new Float32Array(capacity);
  let count = 0;
  const grow = () => {
    capacity = Math.min(maxTriangles, capacity * 2);
    const c2 = new Float32Array(capacity * 6);
    c2.set(coords);
    coords = c2;
    const k2 = new Float32Array(capacity);
    k2.set(keys);
    keys = k2;
    const col2 = new Uint32Array(capacity);
    col2.set(colors);
    colors = col2;
    const r2 = new Float32Array(capacity);
    r2.set(ranks);
    ranks = r2;
  };

  const m = new THREE.Matrix4();
  const inst = new THREE.Matrix4();
  const instColor = new THREE.Color();
  const minArea = 0.02; // px^2: edge-on triangles (e.g. walls seen from straight above)

  let wx = new Float64Array(0); // world positions of the instance's vertices
  let cl = new Float64Array(0); // clip-space (x, y, w) of the instance's vertices

  for (const mesh of meshes) {
    const { pos, index, vertexCount, triCount, flags, zmin, zmax } = geometryInfo(mesh.geometry);
    // Height of this mesh's layer in the stack, used as the primary sort key below.
    const stackZ = (zmin + zmax) / 2 + mesh.matrixWorld.elements[14];
    if (wx.length < vertexCount * 3) {
      wx = new Float64Array(vertexCount * 3);
      cl = new Float64Array(vertexCount * 3);
    }
    const albedo = mesh.material.color;

    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, inst);
      m.multiplyMatrices(mesh.matrixWorld, inst);
      const e = m.elements;
      const det = m.determinant();
      if (!isFinite(det) || Math.abs(det) < 1e-12) continue;

      // Albedo (material colour * per-instance colour).
      let ar = albedo.r;
      let ag = albedo.g;
      let ab = albedo.b;
      if (mesh.instanceColor) {
        mesh.getColorAt(i, instColor);
        ar *= instColor.r;
        ag *= instColor.g;
        ab *= instColor.b;
      }

      // Transform the instance's vertices once.
      let anyInFront = false;
      for (let v = 0; v < vertexCount; v++) {
        const x = pos[v * 3];
        const y = pos[v * 3 + 1];
        const z = pos[v * 3 + 2];
        const X = e[0] * x + e[4] * y + e[8] * z + e[12];
        const Y = e[1] * x + e[5] * y + e[9] * z + e[13];
        const Z = e[2] * x + e[6] * y + e[10] * z + e[14];
        wx[v * 3] = X;
        wx[v * 3 + 1] = Y;
        wx[v * 3 + 2] = Z;
        const vp = viewProj.elements;
        const cw = vp[3] * X + vp[7] * Y + vp[11] * Z + vp[15];
        cl[v * 3 + 2] = cw;
        if (cw > 1e-6) {
          anyInFront = true;
          cl[v * 3] = (vp[0] * X + vp[4] * Y + vp[8] * Z + vp[12]) / cw;
          cl[v * 3 + 1] = (vp[1] * X + vp[5] * Y + vp[9] * Z + vp[13]) / cw;
        }
      }
      if (!anyInFront) continue;

      for (let t = 0; t < triCount; t++) {
        const a = index ? index[t * 3] : t * 3;
        const b = index ? index[t * 3 + 1] : t * 3 + 1;
        const c = index ? index[t * 3 + 2] : t * 3 + 2;

        const wa = cl[a * 3 + 2];
        const wb = cl[b * 3 + 2];
        const wc = cl[c * 3 + 2];
        if (wa <= 1e-6 || wb <= 1e-6 || wc <= 1e-6) continue; // crosses the camera plane

        const xa = cl[a * 3];
        const xb = cl[b * 3];
        const xc = cl[c * 3];
        const ya = cl[a * 3 + 1];
        const yb = cl[b * 3 + 1];
        const yc = cl[c * 3 + 1];
        if ((xa > 1 && xb > 1 && xc > 1) || (xa < -1 && xb < -1 && xc < -1)) continue;
        if ((ya > 1 && yb > 1 && yc > 1) || (ya < -1 && yb < -1 && yc < -1)) continue;

        const sxa = (xa * 0.5 + 0.5) * width;
        const sxb = (xb * 0.5 + 0.5) * width;
        const sxc = (xc * 0.5 + 0.5) * width;
        const sya = (0.5 - ya * 0.5) * height;
        const syb = (0.5 - yb * 0.5) * height;
        const syc = (0.5 - yc * 0.5) * height;
        const area = 0.5 * ((sxb - sxa) * (syc - sya) - (sxc - sxa) * (syb - sya));
        if (Math.abs(area) < minArea) continue;

        // World-space vertex a and the vector to the camera.
        const Ax = wx[a * 3];
        const Ay = wx[a * 3 + 1];
        const Az = wx[a * 3 + 2];
        const tx = camPos.x - Ax;
        const ty = camPos.y - Ay;
        const tz = camPos.z - Az;

        let nx;
        let ny;
        let nz;
        const flag = flags[t];
        if (flag !== 0) {
          // Horizontal face with a known outward direction: cull when facing away.
          nx = flag * e[8];
          ny = flag * e[9];
          nz = flag * e[10];
          const nl = Math.hypot(nx, ny, nz);
          if (nl < 1e-12) continue;
          nx /= nl;
          ny /= nl;
          nz /= nl;
          if (nx * tx + ny * ty + nz * tz <= 0) continue;
        } else {
          // Side wall: winding isn't reliable, shade it like DoubleSide (normal towards viewer).
          const e1x = wx[b * 3] - Ax;
          const e1y = wx[b * 3 + 1] - Ay;
          const e1z = wx[b * 3 + 2] - Az;
          const e2x = wx[c * 3] - Ax;
          const e2y = wx[c * 3 + 1] - Ay;
          const e2z = wx[c * 3 + 2] - Az;
          nx = e1y * e2z - e1z * e2y;
          ny = e1z * e2x - e1x * e2z;
          nz = e1x * e2y - e1y * e2x;
          const nl = Math.hypot(nx, ny, nz);
          if (nl < 1e-12) continue;
          nx /= nl;
          ny /= nl;
          nz /= nl;
          if (nx * tx + ny * ty + nz * tz < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
        }

        let lr = 0;
        let lg = 0;
        let lb = 0;
        for (const L of lights) {
          const d = nx * L.dir.x + ny * L.dir.y + nz * L.dir.z;
          if (d > 0) {
            lr += L.r * d;
            lg += L.g * d;
            lb += L.b * d;
          }
        }
        const R = Math.max(0, Math.min(255, Math.round(ar * lr * 255)));
        const G = Math.max(0, Math.min(255, Math.round(ag * lg * 255)));
        const B = Math.max(0, Math.min(255, Math.round(ab * lb * 255)));

        if (count >= capacity) {
          if (capacity >= maxTriangles) {
            throw new Error(
              `Too many triangles for a vector export (more than ${maxTriangles.toLocaleString()}). ` +
                'Zoom in, isolate a block (key 3), hide layers, or raise the triangle limit.',
            );
          }
          grow();
        }
        const o = count * 6;
        coords[o] = sxa;
        coords[o + 1] = sya;
        coords[o + 2] = sxb;
        coords[o + 3] = syb;
        coords[o + 4] = sxc;
        coords[o + 5] = syc;
        keys[count] = Math.max(wa, wb, wc);
        colors[count] = (R << 16) | (G << 8) | B;
        ranks[count] = stackZ;
        count++;
      }
    }
  }

  // Painter's algorithm. Long wire triangles make a pure per-triangle depth sort unreliable
  // (a pad *under* a wire can sort after it), so when the camera is above (or below) the whole
  // layer stack we draw layer by layer from the bottom up (top down), and only use depth to
  // order triangles within a layer. Cameras inside the stack (side views) use depth only.
  let stackMin = Infinity;
  let stackMax = -Infinity;
  for (const mesh of meshes) {
    const info = geometryInfo(mesh.geometry);
    stackMin = Math.min(stackMin, info.zmin + mesh.matrixWorld.elements[14]);
    stackMax = Math.max(stackMax, info.zmax + mesh.matrixWorld.elements[14]);
  }
  const layerSign = camPos.z > stackMax ? 1 : camPos.z < stackMin ? -1 : 0;
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  if (layerSign === 0) {
    order.sort((p, q) => keys[q] - keys[p]);
  } else {
    order.sort((p, q) => {
      const dr = (ranks[p] - ranks[q]) * layerSign;
      if (Math.abs(dr) > 1e-4) return dr;
      return keys[q] - keys[p];
    });
  }

  const strokeWidth = Math.max(0.3, Math.max(width, height) / 2500);
  const out = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  );
  if (background) out.push(`<rect width="${width}" height="${height}" fill="${background}"/>`);
  out.push(`<g stroke-width="${fmt(strokeWidth)}" stroke-linejoin="round">`);

  let currentColor = -1;
  let d = [];
  const flush = () => {
    if (d.length === 0) return;
    const hex = toHex((currentColor >> 16) & 255, (currentColor >> 8) & 255, currentColor & 255);
    out.push(`<path fill="${hex}" stroke="${hex}" d="${d.join('')}"/>`);
    d = [];
  };
  for (let k = 0; k < count; k++) {
    const i = order[k];
    if (colors[i] !== currentColor || d.length >= 4000) {
      flush();
      currentColor = colors[i];
    }
    const o = i * 6;
    d.push(
      `M${fmt(coords[o])} ${fmt(coords[o + 1])}L${fmt(coords[o + 2])} ${fmt(coords[o + 3])}L${fmt(coords[o + 4])} ${fmt(coords[o + 5])}Z`,
    );
  }
  flush();
  out.push('</g></svg>');

  return { svg: out.join('\n'), triangles: count };
}
