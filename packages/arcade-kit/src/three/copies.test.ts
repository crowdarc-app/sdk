import {
  BoxGeometry,
  type BufferAttribute,
  Color,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  PlaneGeometry,
  ShaderChunk,
  ShaderLib,
} from 'three';
import { describe, expect, it } from 'vitest';
import { bakeInstances, Copies, copiesVertex } from './copies.ts';

describe('Copies', () => {
  it('stores the shape once per slot and places a copy on every one of its vertices', () => {
    const shape = new PlaneGeometry(1, 1);
    const copies = new Copies(shape, new MeshLambertMaterial(), 10, {
      tint: true,
      extra: { aCut: 4 },
    });
    const nv = shape.getAttribute('position').count;
    expect(copies.vertices).toBe(nv);
    expect(copies.geometry.getAttribute('position').count).toBe(10 * nv);
    expect(copies.geometry.index?.count).toBe(10 * (shape.index?.count ?? 0));
    // Slot 3's indices point at slot 3's vertices.
    const idx = copies.geometry.index!;
    const per = shape.index!.count;
    expect(Math.min(...Array.from({ length: per }, (_, k) => idx.getX(3 * per + k)))).toBe(3 * nv);

    copies.place(3, 5, 1, -2, Math.PI / 2, 2);
    copies.setTint(3, new Color(0.5, 1, 0.25));
    copies.setExtra('aCut', 3, 7, 0.6, 0.8, 1);
    const pos = copies.geometry.getAttribute('copyPos');
    const rot = copies.geometry.getAttribute('copyRot');
    const tint = copies.geometry.getAttribute('copyTint');
    const cut = copies.geometry.getAttribute('aCut');
    for (let v = 3 * nv; v < 4 * nv; v++) {
      expect([pos.getX(v), pos.getY(v), pos.getZ(v)]).toEqual([5, 1, -2]);
      expect(rot.getX(v)).toBeCloseTo(0);
      expect(rot.getY(v)).toBeCloseTo(2);
      expect([tint.getX(v), tint.getY(v), tint.getZ(v)]).toEqual([0.5, 1, 0.25]);
      expect(cut.getX(v)).toBe(7);
    }
    // Other slots keep white tints and no placement.
    expect(tint.getX(0)).toBe(1);
    expect(pos.getX(0)).toBe(0);
    // A slot out of range is ignored.
    copies.place(10, 1, 1, 1);
    copies.place(-1, 1, 1, 1);
  });

  it('draws only the copies shown, and uploads only those', () => {
    const shape = new BoxGeometry();
    const copies = new Copies(shape, new MeshLambertMaterial(), 50);
    expect(copies.shown).toBe(0);
    expect(copies.geometry.drawRange.count).toBe(0);
    copies.shown = 4;
    expect(copies.geometry.drawRange.count).toBe(4 * shape.index!.count);
    copies.shown = 999;
    expect(copies.shown).toBe(50);
    copies.shown = 4;
    for (let i = 0; i < 4; i++) copies.place(i, i, 0, 0);
    copies.commit();
    const pos = copies.geometry.getAttribute('copyPos') as BufferAttribute;
    expect(pos.updateRanges).toEqual([{ start: 0, count: 4 * copies.vertices * 3 }]);
    expect(pos.version).toBeGreaterThan(0);
    // Nothing placed since: nothing to send.
    const v = pos.version;
    copies.commit();
    expect(pos.version).toBe(v);
    // Hiding copies 1 and 2 later sends only those two, and collapses them.
    copies.hide(2);
    copies.hide(1);
    copies.commit();
    const nv = copies.vertices;
    expect(pos.updateRanges).toEqual([{ start: nv * 3, count: 2 * nv * 3 }]);
    const rot = copies.geometry.getAttribute('copyRot') as BufferAttribute;
    expect(rot.updateRanges).toEqual([{ start: nv * 2, count: 2 * nv * 2 }]);
    expect([rot.getX(nv), rot.getY(nv)]).toEqual([0, 0]);
    expect(rot.getX(0)).toBe(1);
  });

  it('adds the placement to the material once, keeping the material’s own change', () => {
    const m = new MeshLambertMaterial({ vertexColors: false });
    let own = 0;
    m.onBeforeCompile = () => {
      own++;
    };
    new Copies(new BoxGeometry(), m, 2, { tint: true });
    new Copies(new BoxGeometry(), m, 2, { tint: true });
    expect(m.vertexColors).toBe(true);
    expect(m.customProgramCacheKey()).toContain('copies+tint');
    const sh = {
      vertexShader: ShaderLib.lambert.vertexShader,
      fragmentShader: ShaderLib.lambert.fragmentShader,
      uniforms: {},
    };
    m.onBeforeCompile(sh as never, undefined as never);
    expect(own).toBe(1);
    expect(sh.vertexShader.match(/attribute vec3 copyPos/g)?.length).toBe(1);
    expect(sh.vertexShader).toContain('vColor.rgb *= copyTint');
    expect(sh.vertexShader.indexOf('transformed = copyPos')).toBeLessThan(
      sh.vertexShader.indexOf('#include <project_vertex>'),
    );
  });

  it('places what three.js would draw for the same instance matrix', () => {
    // The shader's turn and scale, done here in JS, against Matrix4.makeRotationY * scale.
    const yaw = 0.7,
      s = 1.3;
    const c = Math.cos(yaw) * s,
      n = Math.sin(yaw) * s;
    const local = [0.4, 0.5, -0.2] as const;
    const shader = [c * local[0] + n * local[2], s * local[1], -n * local[0] + c * local[2]];
    const m = new Matrix4().makeRotationY(yaw).scale({ x: s, y: s, z: s } as never);
    const e = m.elements;
    const three = [
      e[0] * local[0] + e[4] * local[1] + e[8] * local[2],
      e[1] * local[0] + e[5] * local[1] + e[9] * local[2],
      e[2] * local[0] + e[6] * local[1] + e[10] * local[2],
    ];
    for (const [k, v] of shader.entries()) expect(v).toBeCloseTo(three[k] as number, 6);
    // Every chunk the patch hooks is in three's built-in vertex shaders.
    for (const chunk of ['common', 'beginnormal_vertex', 'color_vertex', 'project_vertex'])
      expect(ShaderLib.standard.vertexShader).toContain(`#include <${chunk}>`);
    expect(ShaderChunk.project_vertex).toContain('transformed');
    expect(copiesVertex(ShaderLib.standard.vertexShader)).not.toContain('copyTint');
  });
});

describe('bakeInstances', () => {
  it('applies every instance matrix and colour into one plain mesh', () => {
    const shape = new BoxGeometry(1, 1, 1);
    const material = new MeshLambertMaterial();
    const inst = new InstancedMesh(shape, material, 3);
    inst.setMatrixAt(0, new Matrix4().makeTranslation(10, 0, 0));
    inst.setMatrixAt(1, new Matrix4().makeTranslation(-10, 2, 0));
    inst.setMatrixAt(2, new Matrix4().makeScale(2, 2, 2));
    inst.setColorAt(0, new Color(1, 0, 0));
    inst.setColorAt(1, new Color(0, 1, 0));
    inst.setColorAt(2, new Color(0, 0, 1));
    inst.castShadow = true;
    inst.name = 'orchard-trunks';
    const mesh = bakeInstances(inst, { origin: 'treeOrigin' });
    expect(mesh.isMesh).toBe(true);
    expect((mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh).toBeUndefined();
    expect(mesh.name).toBe('orchard-trunks');
    expect(mesh.castShadow).toBe(true);
    const g = mesh.geometry;
    const nv = shape.getAttribute('position').count;
    expect(g.getAttribute('position').count).toBe(3 * nv);
    g.computeBoundingBox();
    expect(g.boundingBox?.max.x).toBeCloseTo(10.5);
    expect(g.boundingBox?.min.x).toBeCloseTo(-10.5);
    expect(g.boundingBox?.max.y).toBeCloseTo(2.5);
    const col = g.getAttribute('color');
    expect([col.getX(0), col.getY(0), col.getZ(0)]).toEqual([1, 0, 0]);
    expect([col.getX(nv), col.getY(nv), col.getZ(nv)]).toEqual([0, 1, 0]);
    const org = g.getAttribute('treeOrigin');
    expect([org.getX(nv), org.getY(nv), org.getZ(nv)]).toEqual([-10, 2, 0]);
    // Normals stay unit length after the scaled instance.
    const nor = g.getAttribute('normal');
    const k = 2 * nv;
    expect(Math.hypot(nor.getX(k), nor.getY(k), nor.getZ(k))).toBeCloseTo(1);
    // The instance colours need vertex colours on the material.
    expect(material.vertexColors).toBe(true);
    // The source is left as it was.
    expect(inst.count).toBe(3);
    expect(shape.getAttribute('color')).toBeUndefined();
  });
});
