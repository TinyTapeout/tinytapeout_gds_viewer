// Camera helpers for the GDS viewer: exact camera poses, presets and zoom-to-fit.
//
// Conventions (scene units are whatever the viewer uses, the chip lies in the XY plane,
// layers stack along +Z):
//   - Azimuth   : direction (degrees, counter-clockwise from +X, seen from above) from the
//                 look-at target to the camera.  -90 = camera sits on the -Y side, so the
//                 classic top-down view has +Y pointing up on screen.
//   - Elevation : angle of the camera above the XY plane.  90 = straight down, 0 = side-on.
//   - Roll      : rotation of the image about the view axis, relative to the "natural" up
//                 vector (the one that keeps +Z pointing up on screen when possible).
import * as THREE from 'three';

const DEG = Math.PI / 180;

// Closer to vertical than this (about 0.1 degrees), the azimuth is numerically meaningless.
const SINGULAR_RATIO = 2e-3;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

/** "Natural" up vector for a camera at (azimuth, elevation) looking at its target. */
export function naturalUp(azimuthDeg, elevationDeg, out = new THREE.Vector3()) {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return out.set(-Math.sin(el) * Math.cos(az), -Math.sin(el) * Math.sin(az), Math.cos(el));
}

/** Unit vector pointing from the target towards the camera. */
export function backVector(azimuthDeg, elevationDeg, out = new THREE.Vector3()) {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return out.set(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el));
}

/** Up vector (perpendicular to the view direction) after applying a roll in degrees. */
export function rolledUp(azimuthDeg, elevationDeg, rollDeg, out = new THREE.Vector3()) {
  const back = backVector(azimuthDeg, elevationDeg, _v1);
  const dir = _v2.copy(back).negate(); // view direction
  const up0 = naturalUp(azimuthDeg, elevationDeg, _v3);
  const right0 = new THREE.Vector3().crossVectors(dir, up0);
  const r = rollDeg * DEG;
  return out.copy(up0).multiplyScalar(Math.cos(r)).addScaledVector(right0, Math.sin(r)).normalize();
}

/**
 * Read the full pose from a camera + its look-at target.
 * `azimuthHint` is used when the camera is exactly above/below the target, where the
 * azimuth is mathematically undefined.
 */
export function poseFromCamera(camera, target, azimuthHint = -90) {
  const offset = _v1.copy(camera.position).sub(target);
  const distance = offset.length();
  const horizontal = Math.hypot(offset.x, offset.y);

  let elevation = 0;
  let azimuth = azimuthHint;
  if (distance > 1e-12) {
    elevation = Math.asin(THREE.MathUtils.clamp(offset.z / distance, -1, 1)) / DEG;
    if (horizontal > SINGULAR_RATIO * distance) {
      azimuth = Math.atan2(offset.y, offset.x) / DEG;
    }
  }

  // Roll: angle between the camera's real up vector and the natural up vector.
  camera.updateMatrixWorld();
  const camUp = _v2.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const up0 = naturalUp(azimuth, elevation, _v3);
  const dir = backVector(azimuth, elevation, new THREE.Vector3()).negate();
  const right0 = new THREE.Vector3().crossVectors(dir, up0);
  const roll = Math.atan2(camUp.dot(right0), camUp.dot(up0)) / DEG;

  return {
    posX: camera.position.x,
    posY: camera.position.y,
    posZ: camera.position.z,
    targetX: target.x,
    targetY: target.y,
    targetZ: target.z,
    distance,
    azimuth,
    elevation,
    roll,
    fov: camera.fov,
  };
}

/**
 * Apply an exact pose to the camera. Returns the target as a Vector3 (so the caller can
 * rebuild OrbitControls around it).
 */
export function applyPose(camera, position, target, rollDeg = 0, azimuthHint = -90) {
  const offset = new THREE.Vector3().subVectors(position, target);
  if (offset.length() < 1e-9) offset.set(0, 0, 1e-6); // avoid a degenerate camera
  const pos = new THREE.Vector3().addVectors(target, offset);

  const pose = poseFromCameraOffset(offset, azimuthHint);
  // With no roll and a camera that isn't (nearly) straight above/below, use world +Z as "up":
  // the image is identical, but OrbitControls then turns the model like a turntable about Z.
  // Otherwise use the explicit (rolled) up vector, as the original top-down view does.
  if (Math.abs(rollDeg) < 1e-9 && Math.abs(pose.elevation) < 89.5) {
    camera.up.set(0, 0, 1);
  } else {
    camera.up.copy(rolledUp(pose.azimuth, pose.elevation, rollDeg));
  }

  camera.position.copy(pos);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return target.clone();
}

function poseFromCameraOffset(offset, azimuthHint) {
  const distance = offset.length();
  const horizontal = Math.hypot(offset.x, offset.y);
  let azimuth = azimuthHint;
  if (horizontal > SINGULAR_RATIO * distance) {
    azimuth = Math.atan2(offset.y, offset.x) / DEG;
  }
  const elevation = Math.asin(THREE.MathUtils.clamp(offset.z / distance, -1, 1)) / DEG;
  return { azimuth, elevation, distance };
}

/** Pose from orbit angles around a target. */
export function positionFromOrbit(target, distance, azimuthDeg, elevationDeg, out) {
  return (out || new THREE.Vector3())
    .copy(backVector(azimuthDeg, elevationDeg, new THREE.Vector3()))
    .multiplyScalar(distance)
    .add(target);
}

function boxCorners(box) {
  const { min, max } = box;
  const c = [];
  for (let i = 0; i < 8; i++) {
    c.push(new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));
  }
  return c;
}

/**
 * Where to put the camera so that `box` exactly fills the view (with a small margin) when
 * looking from (azimuth, elevation) with the given roll. Works for any aspect ratio and keeps
 * the box centred on screen. Returns { position, target, distance }.
 */
export function fitPoseToBox(
  box,
  { fov, aspect },
  azimuthDeg,
  elevationDeg,
  rollDeg = 0,
  margin = 1.06,
  centered = false,
) {
  const back = backVector(azimuthDeg, elevationDeg);
  const dir = back.clone().negate();
  const up = rolledUp(azimuthDeg, elevationDeg, rollDeg);
  const right = new THREE.Vector3().crossVectors(dir, up).normalize();

  const tanV = Math.tan((fov * DEG) / 2);
  const tanH = tanV * aspect;
  const corners = boxCorners(box);
  const target = box.getCenter(new THREE.Vector3());

  // Distance needed so every corner is inside the frustum (guarantees containment).
  const distanceFor = () => {
    let dist = 1e-6;
    for (const c of corners) {
      const rel = _v1.copy(c).sub(target);
      const x = Math.abs(rel.dot(right)) * margin;
      const y = Math.abs(rel.dot(up)) * margin;
      const zb = rel.dot(back);
      dist = Math.max(dist, x / tanH + zb, y / tanV + zb);
    }
    return dist;
  };

  // Re-centre: shift the target so the projected extents are symmetric on screen
  // (perspective makes this non-linear, so iterate a few times).
  let t = distanceFor();
  for (let iter = 0; iter < (centered ? 0 : 16); iter++) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const c of corners) {
      const rel = _v1.copy(c).sub(target);
      const depth = Math.max(t - rel.dot(back), 1e-6);
      const nx = rel.dot(right) / (depth * tanH);
      const ny = rel.dot(up) / (depth * tanV);
      minX = Math.min(minX, nx);
      maxX = Math.max(maxX, nx);
      minY = Math.min(minY, ny);
      maxY = Math.max(maxY, ny);
    }
    const mx = (minX + maxX) / 2;
    const my = (minY + maxY) / 2;
    if (Math.abs(mx) < 1e-6 && Math.abs(my) < 1e-6) break;
    target.addScaledVector(right, mx * t * tanH * 0.8).addScaledVector(up, my * t * tanV * 0.8);
    t = distanceFor();
  }
  t = distanceFor();

  const position = target.clone().addScaledVector(back, t);
  return { position, target, distance: t };
}

/** Near/far planes that tightly wrap a box as seen from the camera (less z-fighting). */
export function tightClipPlanes(camera, box, fallbackNear = 0.1, fallbackFar = 10000) {
  camera.updateMatrixWorld();
  const dir = camera.getWorldDirection(new THREE.Vector3());
  let minD = Infinity;
  let maxD = -Infinity;
  for (const c of boxCorners(box)) {
    const d = _v1.copy(c).sub(camera.position).dot(dir);
    minD = Math.min(minD, d);
    maxD = Math.max(maxD, d);
  }
  if (!isFinite(minD) || maxD <= 0) return { near: fallbackNear, far: fallbackFar };
  const pad = Math.max((maxD - Math.max(minD, 0)) * 0.02, 1e-3);
  const near = minD - pad > fallbackNear ? minD - pad : Math.min(fallbackNear, maxD * 0.5);
  const far = Math.max(maxD + pad, near * 2);
  return { near, far };
}

/** Presets that are good starting points for exporting nice visuals of a die. */
export const CAMERA_PRESETS = [
  { name: 'Top-down', azimuth: -90, elevation: 90 },
  { name: 'Isometric', azimuth: -45, elevation: 35.264 },
  { name: 'Hero 3/4', azimuth: -125, elevation: 32 },
  { name: 'Low angle', azimuth: -72, elevation: 14 },
  { name: 'Side profile', azimuth: -90, elevation: 0 },
];

/** Centered views: always look exactly at the middle of the design, only the distance changes. */
export const CENTERED_PRESETS = [
  { name: 'Top', azimuth: -90, elevation: 90 },
  { name: 'Tilted top', azimuth: -90, elevation: 60 },
  { name: 'Front', azimuth: -90, elevation: 20 },
  { name: 'Back', azimuth: 90, elevation: 20 },
  { name: 'Left', azimuth: 180, elevation: 20 },
  { name: 'Right', azimuth: 0, elevation: 20 },
  { name: 'Iso SW', azimuth: -135, elevation: 35.264 },
  { name: 'Iso SE', azimuth: -45, elevation: 35.264 },
  { name: 'Iso NW', azimuth: 135, elevation: 35.264 },
  { name: 'Iso NE', azimuth: 45, elevation: 35.264 },
];
