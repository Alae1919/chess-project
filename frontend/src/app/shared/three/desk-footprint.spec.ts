import * as THREE from 'three';
import { contactShadow, flatShape, outlineOf } from './desk-footprint';

describe('the outline of a thing on the desk', () => {
  it('goes around the points, and leaves out those inside and along an edge', () => {
    const ring = outlineOf([[0, 0], [4, 0], [4, 2], [0, 2], [2, 1], [2, 0]]);
    expect(ring.length).toBe(4);
    expect(ring).toEqual(jasmine.arrayWithExactContents([[0, 0], [4, 0], [4, 2], [0, 2]]));
  });

  it('is empty when the points enclose nothing', () => {
    expect(outlineOf([[0, 0], [1, 1], [2, 2]])).toEqual([]);
    expect(outlineOf([])).toEqual([]);
  });

  it('makes a shape that faces up and carries its picture as a plane of that size does', () => {
    const geo = flatShape([[-2, -1], [2, -1], [2, 1], [-2, 1]], -2, 1, 4, 2);
    const plane = new THREE.PlaneGeometry(4, 2).rotateX(-Math.PI / 2);
    const corners = (g: THREE.BufferGeometry): string[] => {
      const p = g.getAttribute('position');
      const uv = g.getAttribute('uv');
      return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getZ(i), uv.getX(i), uv.getY(i)].map((v) => (v + 0).toFixed(3).replace('-0.000', '0.000')).join());
    };
    expect(corners(geo).sort()).toEqual(corners(plane).sort());
    geo.computeVertexNormals();
    expect(geo.getAttribute('normal').getY(0)).toBeCloseTo(1, 6);
  });
});

describe('the contact shadow of a prop', () => {
  const pot = (): THREE.Group => {
    const geo = new THREE.CylinderGeometry(1, 1, 3);
    geo.translate(0, 1.5, 0);
    const cord = new THREE.BoxGeometry(6, 0.1, 0.1);
    cord.translate(4, 0.05, 0);
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo), new THREE.Mesh(cord));
    g.position.set(5, -2, 3);
    return g;
  };
  const width = (m: THREE.Mesh): number => new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3()).x;

  it('lies on the desk under the prop, a little wider than its base', () => {
    const shade = contactShadow(pot(), 0.01, 1.2)!;
    expect(shade.position.x).toBeCloseTo(0, 1);
    expect(shade.position.y).toBeCloseTo(0.01, 6);
    expect(width(shade)).toBeGreaterThan(2);
    expect(width(shade)).toBeLessThan(4.5);
  });

  it('follows everything that touches the desk unless told how far to go', () => {
    expect(width(contactShadow(pot(), 0)!)).toBeGreaterThan(8);
  });

  it('is left out for what does not touch the desk', () => {
    const hanging = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 9, 0));
    expect(contactShadow(hanging, 0)).toBeNull();
  });
});
