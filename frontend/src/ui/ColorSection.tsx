// 色：標準の色・ほかの色・最近の色。選択中の部品すべてに適用する。
import { Tooltip } from '@fluentui/react-components';
import { Color16Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useRef } from 'react';
import { colorTargets, setNodesColor } from '../app/commands';
import type { SceneNode } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { useColors } from '../store/colorStore';
import { useDocument } from '../store/documentStore';
import { helpClass } from './kit';
import { DisclosureSection } from './primitives';

const MATERIAL_SWATCHES = [
  { name: 'アルミ', hex: '#c3c8cf' },
  { name: 'スチール', hex: '#8a929e' },
  { name: 'ダーク', hex: '#3f4652' },
  { name: 'ワーク黄', hex: '#e0a33a' },
  { name: 'センサ緑', hex: '#2e7d5b' },
  { name: '安全赤', hex: '#dc4c4c' },
];

function Swatch({ hex, label, active, disabled, onClick }: { hex: string; label: string; active: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <Tooltip content={label} relationship="label">
      <button
        type="button"
        aria-pressed={active}
        disabled={disabled}
        onClick={onClick}
        className={`focus-ring tactile h-[26px] w-[26px] rounded-[7px] border border-line-2 disabled:cursor-not-allowed disabled:opacity-40 ${active ? 'outline-2 outline-offset-2 outline-accent' : ''}`}
        style={{ background: hex }}
      />
    </Tooltip>
  );
}

/** 任意の色の選択。ドラッグ中は表示だけ変え、色が決まったときに履歴へ残す。 */
function CustomColor({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (hex: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // React の onChange は選択中も呼ばれるため、確定時だけ発火するブラウザの change を使う
    const el = input.current;
    const commit = () => el && useColors.getState().addRecent(el.value);
    el?.addEventListener('change', commit);
    return () => el?.removeEventListener('change', commit);
  }, []);
  return (
    <label className={`tactile relative ml-auto inline-flex h-7 items-center gap-1.5 overflow-hidden rounded-lg border border-line-2 bg-panel-2 px-2.5 text-[12px] text-text focus-within:ring-2 focus-within:ring-accent ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer hover:bg-panel-3'}`}>
      <Color16Regular />
      ほかの色
      <input
        ref={input}
        type="color"
        data-testid="custom-color"
        value={value}
        disabled={disabled}
        aria-label="ほかの色"
        className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function ColorSection({ nodes, defaultOpen }: { nodes: SceneNode[]; defaultOpen?: boolean }) {
  const all = useDocument((s) => s.doc.nodes);
  const assets = useAssets((s) => s.entries);
  const recent = useColors((s) => s.recent);
  const { targets, lockedCount } = useMemo(() => colorTargets(all, nodes.map((n) => n.id), assets), [all, nodes, assets]);

  const colors = new Set(targets.map((n) => n.color.toLowerCase()));
  const current = colors.size === 1 ? [...colors][0] : null;
  const disabled = targets.length === 0;
  const pick = (hex: string) => setNodesColor(targets.map((n) => n.id), hex);

  return (
    <DisclosureSection
      title="色"
      defaultOpen={defaultOpen}
      testId="color-section"
      aside={
        <span className="mr-4 flex shrink-0 items-center gap-2 text-[12px] text-text-3" data-testid="current-color">
          {current ? (
            <>
              <span className="num uppercase">{current}</span>
              <span aria-hidden className="h-4 w-4 rounded border border-line-2" style={{ background: current }} />
            </>
          ) : colors.size ? (
            '複数の色'
          ) : (
            '—'
          )}
        </span>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          {MATERIAL_SWATCHES.map((s) => (
            <Swatch key={s.hex} hex={s.hex} label={`${s.name}（${s.hex}）`} active={current === s.hex} disabled={disabled} onClick={() => pick(s.hex)} />
          ))}
        </div>
        <div role="group" aria-label="最近の色" data-testid="recent-colors" className="flex flex-col gap-2">
          <div className="flex h-7 items-center text-[12px] text-text-3">
            最近の色
            <CustomColor value={current ?? targets[0]?.color ?? '#c3c8cf'} disabled={disabled} onChange={pick} />
          </div>
          {recent.length ? (
            <div className="flex flex-wrap gap-2">
              {recent.map((hex) => (
                <Swatch key={hex} hex={hex} label={`最近の色 ${hex}`} active={current === hex} disabled={disabled} onClick={() => pick(hex)} />
              ))}
            </div>
          ) : (
            <p className={helpClass}>「ほかの色」で作った色が、ここに残ります。</p>
          )}
        </div>
        {lockedCount > 0 ? <p className="text-[12px] text-warn">ロック中の部品 {lockedCount} 個の色は変わりません。</p> : null}
        {targets.length > nodes.length ? <p className={helpClass}>中の部品も含め、{targets.length} 個の色をまとめて変えます。</p> : null}
      </div>
    </DisclosureSection>
  );
}
