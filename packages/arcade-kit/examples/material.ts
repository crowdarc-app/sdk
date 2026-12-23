// #region material
import type { Arcade3DKit } from '@platform/arcade-kit/three';
import { MeshStandardMaterial } from 'three';

export function trackFinish(kit: Arcade3DKit) {
  return new MeshStandardMaterial({
    color: 0xb9c7de,
    map: kit.art.texture('paint', 'orbit'),
    roughnessMap: kit.art.texture('wear', 'orbit'),
    roughness: 0.6,
  });
}
// #endregion material
