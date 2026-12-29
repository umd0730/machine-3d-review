import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Matrix4, PerspectiveCamera, PlaneGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { geometryInRange, triangleTouches, type ScreenRange } from './rangeSelect';

const range = (left: number, top: number, right: number, bottom: number): ScreenRange => ({ left, top, right, bottom });

describe('三角形と範囲の重なり', () => {
  const touches = (r: ScreenRange) => triangleTouches(r, 0, 0, 100, 0, 0, 100);
  it('頂点が範囲に入らなくても、辺が横切るか、面の中に範囲があれば重なる', () => {
    expect(touches(range(-10, -10, 10, 10))).toBe(true);
    expect(touches(range(40, 40, 80, 80))).toBe(true);
    expect(touches(range(20, 20, 30, 30))).toBe(true);
  });
  it('外形の四角には入っても、三角形の外なら重ならない', () => {
    expect(touches(range(70, 70, 90, 90))).toBe(false);
    expect(touches(range(120, 0, 130, 10))).toBe(false);
  });
});

describe('形状と範囲', () => {
  // 100×100 の画面。原点の前方 10 にカメラを置く
  const camera = new PerspectiveCamera(90, 1, 0.1, 100);
  camera.position.z = 10;
  camera.updateMatrixWorld();
  const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const box = new BoxGeometry(4, 4, 4); // 画面では 37.5〜62.5
  const at = (r: ScreenRange, crossing: boolean, g: BufferGeometry = box, m = view) => geometryInRange(g, m, 100, 100, r, crossing);

  it('全体を囲んだときは、どちらの囲み方でも選ぶ', () => {
    expect(at(range(30, 30, 70, 70), false)).toBe(true);
    expect(at(range(30, 30, 70, 70), true)).toBe(true);
  });
  it('一部だけ囲んだときは、一部でも選ぶ囲み方のときだけ選ぶ', () => {
    expect(at(range(30, 30, 50, 70), false)).toBe(false);
    expect(at(range(30, 30, 50, 70), true)).toBe(true);
    expect(at(range(48, 48, 49, 49), true)).toBe(true);
  });
  it('外れていれば選ばない', () => {
    expect(at(range(0, 0, 20, 20), true)).toBe(false);
  });
  it('カメラの後ろまで続く形状は、全体が入ったとはみなさない', () => {
    const wall = new PlaneGeometry(1, 40).rotateX(Math.PI / 2);
    expect(at(range(0, 0, 100, 100), false, wall)).toBe(false);
    const behind = view.clone().multiply(new Matrix4().makeTranslation(0, 0, 30));
    expect(at(range(0, 0, 100, 100), true, box, behind)).toBe(false);
  });
  it('カメラの後ろまで続く面も、見えている部分を囲めば、一部でも選ぶ囲み方で選ぶ', () => {
    // 頂点の1つだけがカメラの後ろにある面と、2つが後ろにある面。どちらも画面の中央に映る
    const face = (...xyz: number[]) => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(xyz, 3));
    const narrowing = face(-1, 1, 10.5, 1, 1, 10.5, 0, -1, 9);
    for (const g of [face(-1, -1, 9, 1, -1, 9, 0, 1, 10.5), narrowing]) {
      expect(at(range(45, 60, 55, 80), true, g)).toBe(true);
      expect(at(range(45, 60, 55, 80), false, g)).toBe(false);
    }
    // 2つ目の面は、画面の下へ向かって細くなるため、右下の隅には映らない
    expect(at(range(94, 94, 96, 96), true, narrowing)).toBe(false);
  });
});
