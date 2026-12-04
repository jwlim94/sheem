import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Matrix4,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Shared pieces of the places that are built in code (docs/rain-assets.md).
// They share one look: pale taut cloth on a slim dark frame, lit warm.

export const CLOTH = '#e8e5de';
export const METAL = '#34373c';
export const GLOW = '#ffd9a3';

const UP = new Vector3(0, 1, 0);

/** A straight bar from a to b. */
export function bar(a: Vector3, b: Vector3, width: number, depth: number) {
  const g = new BoxGeometry(width, depth, a.distanceTo(b));
  const m = new Matrix4().lookAt(a, b, UP);
  m.setPosition(a.clone().add(b).multiplyScalar(0.5));
  return g.applyMatrix4(m);
}

/** Several parts as one geometry; the parts themselves are let go. */
export function merged(parts: BufferGeometry[]) {
  const g = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return g;
}

/** A soft round glow, for a lamp's halo. */
export function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const fill = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  fill.addColorStop(0, 'rgba(255,255,255,1)');
  fill.addColorStop(0.25, 'rgba(255,255,255,0.35)');
  fill.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}
