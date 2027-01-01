// src/app/shared/three/desk-footprint.ts
// The outline a thing makes on the plane it stands on: the shape of a desk's top, which the wood is cut to, and the part
// of the desk that a prop touches, where its contact shadow goes.
import * as THREE from 'three';

/** A point on the floor plane: x, z */
export type Spot = [x: number, z: number];

/** The convex outline around the points, in order (the monotone chain), or no point at all when they enclose nothing */
export function outlineOf(points: readonly Spot[]): Spot[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: Spot, a: Spot, b: Spot): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (from: Spot[]): Spot[] => {
    const out: Spot[] = [];
    for (const q of from) {
      while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], q) <= 1e-9) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  const ring = [...half(p), ...half(p.reverse())];
  return ring.length > 2 ? ring : [];
}

/** A flat shape lying on the floor plane, facing up. Its picture runs from (x0, z1) to (x0 + w, z1 - d), as a plane's would. */
export function flatShape(outline: readonly Spot[], x0: number, z1: number, w: number, d: number): THREE.BufferGeometry {
  const geo = new THREE.ShapeGeometry(new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z))));
  const at = geo.getAttribute('position');
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < at.count; i++) uv.setXY(i, (at.getX(i) - x0) / w, (at.getY(i) + z1) / d);
  return geo.rotateX(-Math.PI / 2);
}

/** How far the shadow spreads around what stands there, in units */
const SPREAD = 0.75;
/** The part of a prop that counts as touching the desk: this far up from its base, in units */
const TOUCHES = 0.3;

/**
 * The dark, soft edge where a prop meets the desk. The lamps' own shadows fall to one side: without this one, a thing
 * lit from its shadow's side seems to float when the camera moves. It lies `rise` above the prop's base, in its frame.
 * `within` leaves out what is further than that from the prop's middle (a lamp's cord).
 */
export function contactShadow(object: THREE.Object3D, rise: number, within = Infinity): THREE.Mesh | null {
  object.updateWorldMatrix(true, true);
  const toProp = object.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const low: Spot[] = [];
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    m.multiplyMatrices(toProp, mesh.matrixWorld);
    const at = mesh.geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      p.fromBufferAttribute(at, i).applyMatrix4(m);
      if (p.y < TOUCHES && Math.hypot(p.x, p.z) < within) low.push([p.x, p.z]);
    }
  });
  const ring = outlineOf(low);
  if (!ring.length) return null;

  const x0 = Math.min(...ring.map((q) => q[0])) - SPREAD;
  const x1 = Math.max(...ring.map((q) => q[0])) + SPREAD;
  const z0 = Math.min(...ring.map((q) => q[1])) - SPREAD;
  const z1 = Math.max(...ring.map((q) => q[1])) + SPREAD;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const px = size / (x1 - x0);
  const pz = size / (z1 - z0);
  // twice: a wide soft one, and a tight one that draws the line of contact
  for (const [blur, dark] of [[SPREAD * 0.9, 0.75], [SPREAD * 0.3, 0.8]]) {
    g.shadowColor = `rgba(6,2,0,${dark})`;
    g.shadowBlur = blur * Math.min(px, pz);
    g.fillStyle = 'rgb(6,2,0)';
    g.beginPath();
    ring.forEach(([x, z], i) => (i ? g.lineTo((x - x0) * px, (z - z0) * pz) : g.moveTo((x - x0) * px, (z - z0) * pz)));
    g.closePath();
    g.fill();
  }
  const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false });
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2), mat);
  shade.position.set((x0 + x1) / 2, rise, (z0 + z1) / 2);
  shade.name = 'contact shadow';
  shade.renderOrder = 1;
  return shade;
}
