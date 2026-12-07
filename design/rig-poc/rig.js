// Pose the CC0-based MOVALYT athlete from data: every exercise is a handful of direction vectors.
// Frame: +X = head/forward side of the screen, +Y = up, +Z = towards the viewer.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);

export async function loadAthlete(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  const root = gltf.scene;
  const bones = {};
  root.traverse(o => {
    if (o.isBone) bones[o.name] = o;
    if (o.isSkinnedMesh) o.frustumCulled = false;
  });
  root.updateMatrixWorld(true);
  const rest = new Map();
  Object.values(bones).forEach(b => rest.set(b, b.quaternion.clone()));
  return { root, bones, rest };
}

const wp = o => o.getWorldPosition(new THREE.Vector3());

function setWorldQuat(bone, q) {
  const p = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  bone.quaternion.copy(p.multiply(q));
  bone.updateMatrixWorld(true);
}
function rotateWorld(bone, delta) {
  setWorldQuat(bone, delta.clone().multiply(bone.getWorldQuaternion(new THREE.Quaternion())));
}
function aim(bone, child, dir) {
  const cur = wp(child).sub(wp(bone)).normalize();
  rotateWorld(bone, new THREE.Quaternion().setFromUnitVectors(cur, dir.clone().normalize()));
}
function basis(primary, secondary) {
  const a = primary.clone().normalize();
  const b = secondary.clone().addScaledVector(a, -secondary.dot(a)).normalize();
  return new THREE.Matrix4().makeBasis(a, b, a.clone().cross(b));
}
function basisDelta(fromA, fromB, toA, toB) {
  const m = basis(toA, toB).multiply(basis(fromA, fromB).invert());
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

/** pose = { torso:[up,facing], spine?, neck, armL:[upper,fore], armR?, legL:[thigh,calf], legR?, hand:{fingers,palm}, foot?, curl? } */
export function applyPose(a, pose) {
  const { bones: B, rest, root } = a;
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  rest.forEach((q, b) => b.quaternion.copy(q));
  root.updateMatrixWorld(true);

  // whole-body orientation from the pelvis
  const up0 = wp(B.neck_01).sub(wp(B.pelvis)).normalize();
  const left0 = wp(B.upperarm_l).sub(wp(B.upperarm_r)).normalize();
  const fwd0 = left0.clone().cross(up0).normalize();
  rotateWorld(B.pelvis, basisDelta(up0, fwd0, V(...pose.torso[0]), V(...pose.torso[1])));

  const spine = pose.spine || [pose.torso[0], pose.torso[0], pose.torso[0]];
  aim(B.spine_01, B.spine_02, V(...spine[0]));
  aim(B.spine_02, B.spine_03, V(...spine[1]));
  aim(B.spine_03, B.neck_01, V(...spine[2]));
  aim(B.neck_01, B.Head, V(...pose.neck));

  const upT = V(...pose.torso[0]), fwdT = V(...pose.torso[1]);
  const leftZ = Math.sign(upT.cross(fwdT).z) || 1;   // world side of the athlete's left
  a.palm = {};
  for (const side of ['l', 'r']) {
    const S = side.toUpperCase();
    const out = side === 'l' ? leftZ : -leftZ;         // positive pose z always means outwards
    const mirror = v => V(v[0], v[1], (v[2] || 0) * out);
    const arm = pose['arm' + S] || pose.armL;
    const leg = pose['leg' + S] || pose.legL;
    if (pose.shrug) aim(B['clavicle_' + side], B['upperarm_' + side], mirror(pose.shrug));
    aim(B['upperarm_' + side], B['lowerarm_' + side], mirror(arm[0]));
    aim(B['lowerarm_' + side], B['hand_' + side], mirror(arm[1]));
    aim(B['thigh_' + side], B['calf_' + side], mirror(leg[0]));
    aim(B['calf_' + side], B['foot_' + side], mirror(leg[1]));
    if (pose.foot) aim(B['foot_' + side], B['ball_' + side], mirror(pose.foot));

    const hand = B['hand_' + side], mid = B['middle_01_' + side], idx = B['index_01_' + side], pky = B['pinky_01_' + side];
    if (!pose.hand || !mid || !idx || !pky) continue;
    const f0 = wp(mid).sub(wp(hand));
    const n0 = wp(idx).sub(wp(hand)).cross(wp(pky).sub(wp(hand))).normalize();
    if (side === 'l') n0.negate();                    // cross product points out of the palm
    const f = mirror(pose.hand.fingers).normalize(), n = mirror(pose.hand.palm);
    n.addScaledVector(f, -n.dot(f)).normalize();
    rotateWorld(hand, basisDelta(f0, n0, f, n));
    a.palm[side] = n.clone();
    const lateral = f.clone().cross(n).normalize();
    const angles = pose.grip || [0, 0, 0];
    for (const [finger, spread] of [['index', 0.14], ['middle', 0.02], ['ring', -0.1], ['pinky', -0.22]]) {
      const toIdx = wp(B['index_01_' + side]).sub(wp(B['pinky_01_' + side]));
      const s = lateral.dot(toIdx) < 0 ? -spread : spread;
      ['01', '02', '03'].forEach((num, i) => {
        const bone = B[finger + '_' + num + '_' + side], next = bone && bone.children.find(c => c.isBone);
        if (!next) return;
        const dir = f.clone().multiplyScalar(Math.cos(angles[i])).addScaledVector(n, Math.sin(angles[i]));
        if (!pose.grip) dir.addScaledVector(lateral, s);
        aim(bone, next, dir);
      });
    }
    const radial = wp(B['index_01_' + side]).sub(wp(B['pinky_01_' + side])).normalize();
    const thumb = pose.grip
      ? radial.clone().multiplyScalar(0.35).addScaledVector(n, 0.8).addScaledVector(f, 0.35)
      : radial.clone().multiplyScalar(0.75).addScaledVector(f, 0.65);
    ['01', '02', '03'].forEach(num => {
      const bone = B['thumb_' + num + '_' + side], next = bone && bone.children.find(c => c.isBone);
      if (next) aim(bone, next, thumb);
    });
  }
  root.updateMatrixWorld(true);
}

/** Move the posed body so its support point sits at (x=0, y=height). */
export function place(a, support, height = 0, toes) {
  const B = a.bones;
  if (toes != null) {
    // second contact point: tilt the whole body around the hands until the toes rest at `toes`
    const avg = n => wp(B[n + '_l']).add(wp(B[n + '_r'])).multiplyScalar(0.5);
    const hand = avg('hand'), d = avg('ball').sub(hand);
    const r = Math.hypot(d.x, d.y);
    const delta = Math.PI - Math.asin((toes - height) / r) - Math.atan2(d.y, d.x);
    const q = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.atan2(Math.sin(delta), Math.cos(delta)));
    a.root.position.sub(hand).applyQuaternion(q).add(hand);
    a.root.quaternion.premultiply(q);
    a.root.updateMatrixWorld(true);
  }
  const names = support === 'feet'
    ? ['ball_l', 'ball_r']
    : ['hand_l', 'hand_r'];
  const p = names.map(n => wp(B[n])).reduce((s, v) => s.add(v), V(0, 0, 0)).multiplyScalar(1 / names.length);
  a.root.position.add(V(-p.x, height - p.y, -p.z));
  a.root.updateMatrixWorld(true);
}

export function joints(a) {
  const B = a.bones;
  const mid = n => wp(B[n + '_l']).add(wp(B[n + '_r'])).multiplyScalar(0.5);
  return { wrist: mid('hand'), elbow: mid('lowerarm'), shoulder: mid('upperarm'), hip: mid('thigh'), knee: mid('calf'), ankle: mid('foot'), head: wp(B.Head) };
}

// ---------------------------------------------------------------- exercise poses
const down = [0, -1, 0], up = [0, 1, 0];
export const POSES = {
  handstand: {
    torso: [[-0.15, -1, 0], [1, 0, 0]], neck: [0.35, -1, 0], shrug: [0, -0.45, 1],
    armL: [[0, -1, 0.03], [0, -1, 0]], legL: [[0, 1, -0.02], [0, 1, -0.02]], foot: [0.05, 1, 0],
    hand: { fingers: [1, 0, 0.12], palm: down }, support: 'hands', height: 0.035,
  },
  planche: {
    torso: [[1, 0.06, 0], [0, -1, 0]], neck: [1, 0.3, 0], shrug: [0.1, -0.25, 1],
    armL: [[-0.4, -0.92, 0.02], [-0.4, -0.92, 0]], legL: [[-1, 0.02, -0.02], [-1, 0.02, -0.02]], foot: [-1, -0.05, 0],
    hand: { fingers: [-0.35, 0, 0.94], palm: down }, support: 'hands', height: 0.035,
  },
  tuckPlanche: {
    torso: [[1, 0.05, 0], [0, -1, 0]], neck: [1, 0.3, 0], shrug: [0.1, -0.25, 1],
    spine: [[1, -0.12, 0], [1, 0.05, 0], [1, 0.22, 0]],
    armL: [[-0.34, -0.94, 0.03], [-0.34, -0.94, 0]], legL: [[0.82, -0.57, 0], [-0.98, -0.2, 0]], foot: [-1, -0.3, 0],
    hand: { fingers: [-0.35, 0, 0.94], palm: down }, support: 'hands', height: 0.035,
  },
  frontLever: {
    torso: [[1, 0.03, 0], up], neck: [1, 0.2, 0], shrug: [-0.12, 0.1, 1],
    armL: [[-0.46, 0.89, 0.04], [-0.46, 0.89, 0]], legL: [[-1, -0.01, -0.025], [-1, -0.01, -0.025]], foot: [-1, -0.08, 0],
    hand: { fingers: [-0.2, 1, 0], palm: [-1, -0.2, 0] }, grip: [1.05, 2.35, 3.45], support: 'hands', height: 1.85, bar: true,
  },
  tuckFrontLever: {
    torso: [[1, 0.1, 0], up], neck: [1, 0.25, 0], shrug: [-0.12, 0.1, 1],
    armL: [[-0.4, 0.92, 0.04], [-0.4, 0.92, 0]], legL: [[0.72, 0.69, 0], [-0.97, -0.23, 0]], foot: [-1, -0.3, 0],
    hand: { fingers: [-0.2, 1, 0], palm: [-1, -0.2, 0] }, grip: [1.05, 2.35, 3.45], support: 'hands', height: 1.85, bar: true,
  },
  pushTop: {
    torso: [[0.95, 0.31, 0], down], neck: [1, 0.35, 0],
    armL: [[-0.05, -1, 0.06], [0.02, -1, -0.03]], legL: [[-0.95, -0.31, 0], [-0.95, -0.31, 0]], foot: [0.15, -1, 0],
    hand: { fingers: [1, 0, 0.1], palm: down }, support: 'hands', height: 0.035, toes: 0.027,
  },
  pushBottom: {
    torso: [[1, 0.06, 0], down], neck: [1, 0.3, 0],
    armL: [[-0.9, -0.28, 0.34], [0.55, -0.83, -0.12]], legL: [[-1, -0.06, 0], [-1, -0.06, 0]], foot: [0.1, -1, 0],
    hand: { fingers: [1, 0, 0.1], palm: down }, support: 'hands', height: 0.035, toes: 0.027,
  },
};

// Interpolate two pose definitions (used for loops).
export function mix(p, q, t) {
  const lerp = (a, b) => Array.isArray(a) ? a.map((v, i) => lerp(v, b[i])) : a + (b - a) * t;
  const out = { ...p };
  for (const k of ['torso', 'neck', 'armL', 'legL', 'foot']) if (p[k] && q[k]) out[k] = lerp(p[k], q[k]);
  return out;
}
