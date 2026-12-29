import { Box3, Group, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { displayColor } from './displayColor';
import { focusBox } from './focus';
import { isShown } from './visibility';

describe('isShown', () => {
  it('自身または親が非表示なら false', () => {
    const root = new Group();
    const parent = new Group();
    const mesh = new Mesh();
    root.add(parent.add(mesh));
    expect(isShown(mesh)).toBe(true);
    parent.visible = false;
    expect(isShown(mesh)).toBe(false);
    parent.visible = true;
    mesh.visible = false;
    expect(isShown(mesh)).toBe(false);
  });
});

describe('displayColor', () => {
  it('黒に近い色だけを明るくし、色味を残す', () => {
    expect(displayColor('#000000')).toBe('#5c5c5c');
    expect(displayColor('#000020')).toBe('#3c3c5c');
    expect(displayColor('#5c5c5c')).toBe('#5c5c5c');
    expect(displayColor('#c00000')).toBe('#c00000');
  });
});

describe('視点を合わせる範囲', () => {
  const box = (x: number, size = 500) => new Box3().setFromCenterAndSize(new Vector3(x, 0, 0), new Vector3(size, size, size));
  it('極端に離れた部品だけを除く', () => {
    expect(focusBox([box(0), box(300_000)]).ignored).toBe(1);
    expect(focusBox([box(0), box(600), box(1200), box(1800), box(5_000_000)])).toMatchObject({ ignored: 1, box: { max: { x: 2050 } } });
  });
  it('長いラインや大きな部品は全体を映す', () => {
    expect(focusBox(Array.from({ length: 100 }, (_, i) => box(i * 1000))).ignored).toBe(0);
    expect(focusBox([box(0, 50_000), box(200_000, 100)]).ignored).toBe(0);
    expect(focusBox([box(0, 10), box(15_000, 10)]).ignored).toBe(0);
  });
});
