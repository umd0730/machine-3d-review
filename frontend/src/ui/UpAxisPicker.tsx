// CAD 取込の確認に出す、上方向の選択欄。ファイルの種類ごとに1行で選ぶ。
import { useState } from 'react';
import type { UpAxis } from '../domain/types';
import type { UpAxes, UpAxisGroup } from '../importers/upAxis';
import { SlidingTabs } from './primitives';

const LABEL: Record<UpAxisGroup, string> = { step: 'STEP', stl: 'STL', obj: 'OBJ', glb: 'GLB・glTF' };
const ITEMS: { value: UpAxis; label: string }[] = [
  { value: 'z', label: 'Zが上' },
  { value: 'y', label: 'Yが上' },
];

export function UpAxisPicker({ groups, initial, onChange }: { groups: { group: UpAxisGroup; names: string[] }[]; initial: UpAxes; onChange: (group: UpAxisGroup, up: UpAxis) => void }) {
  const [axes, setAxes] = useState(initial);
  return (
    <div className="mt-1.5 flex flex-col gap-2">
      {groups.map(({ group, names }) => (
        <div key={group} className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-text">
              {LABEL[group]}
              {group === 'glb' ? <span className="ml-1.5 font-normal text-text-3">規格ではYが上</span> : null}
            </div>
            <div className="truncate text-[12px] text-text-3" title={names.join('\n')}>
              {names.length === 1 ? names[0] : `${names[0]} など ${names.length} 件`}
            </div>
          </div>
          <SlidingTabs<UpAxis>
            role="radiogroup"
            size="sm"
            ariaLabel={`${LABEL[group]}の上方向`}
            items={ITEMS}
            value={axes[group]}
            onChange={(up) => {
              setAxes((a) => ({ ...a, [group]: up }));
              onChange(group, up);
            }}
          />
        </div>
      ))}
    </div>
  );
}
