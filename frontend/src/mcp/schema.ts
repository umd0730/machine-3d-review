// ツールの入力の定義。JSON Schema（AI への説明と Go 側の検査に使う）と TypeScript の型を、1つの定義から作る。
import type { Vec3 } from '../domain/types';

export interface Schema<T> {
  json: Record<string, unknown>;
  optional?: boolean;
  /** 型を持たせるためだけの項目（実行時には無い） */
  _type?: T;
}
type Optional<T> = Schema<T> & { optional: true };
export type Fields = Record<string, Schema<unknown>>;
type OptionalKeys<F> = { [K in keyof F]: F[K] extends { optional: true } ? K : never }[keyof F];
export type Infer<F> = { [K in Exclude<keyof F, OptionalKeys<F>>]: F[K] extends Schema<infer T> ? T : never } & {
  [K in OptionalKeys<F>]?: F[K] extends Schema<infer T> ? T : never;
};

const make = <T>(json: Record<string, unknown>, description?: string): Schema<T> => ({ json: description ? { ...json, description } : json });

export const str = (description?: string) => make<string>({ type: 'string', minLength: 1 }, description);
export const text = (description?: string) => make<string>({ type: 'string' }, description);
export const num = (description?: string, range: { minimum?: number; maximum?: number; exclusiveMinimum?: number } = {}) => make<number>({ type: 'number', ...range }, description);
export const int = (description?: string, range: { minimum?: number; maximum?: number } = {}) => make<number>({ type: 'integer', ...range }, description);
export const bool = (description?: string) => make<boolean>({ type: 'boolean' }, description);
export const oneOf = <const V extends readonly string[]>(values: V, description?: string) => make<V[number]>({ type: 'string', enum: values }, description);
export const list = <T>(item: Schema<T>, description?: string, range: { minItems?: number; maxItems?: number } = {}) => make<T[]>({ type: 'array', items: item.json, ...range }, description);
export const vec3 = (description?: string) => make<Vec3>({ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, description);
export const numbers = (description?: string) => make<Record<string, number>>({ type: 'object', additionalProperties: { type: 'number' } }, description);
export const nullable = <T>(s: Schema<T>): Schema<T | null> => ({ json: { ...s.json, type: [s.json.type, 'null'] } });
export const opt = <T>(s: Schema<T>): Optional<T> => ({ ...s, optional: true });

export function obj<F extends Fields>(fields: F, description?: string): Schema<Infer<F>> {
  const required = Object.keys(fields).filter((k) => !fields[k].optional);
  return make(
    {
      type: 'object',
      properties: Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.json])),
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    },
    description,
  );
}
