import { Color, SRGBColorSpace } from 'three';

const MIN_LEVEL = 0.36;

/**
 * 黒に近い色は陰影も輪郭も見えなくなるため、表示するときだけ少し明るくする。
 * 部品に設定された色そのものは変えない。
 */
export function displayColor(color: string): string {
  const c = new Color(color).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
  const lift = MIN_LEVEL - Math.max(c.r, c.g, c.b);
  if (lift <= 0) return color;
  return `#${new Color().setRGB(c.r + lift, c.g + lift, c.b + lift, SRGBColorSpace).getHexString()}`;
}
