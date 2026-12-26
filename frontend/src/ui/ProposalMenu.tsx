// 上の帯の「案」メニュー：一覧・切替・分岐・名前変更・削除・別ファイルからの追加。
import { Popover, PopoverSurface, PopoverTrigger } from '@fluentui/react-components';
import { Add16Regular, BranchFork16Regular, BranchFork20Regular, Delete16Regular, Edit16Regular } from '@fluentui/react-icons';
import { useState } from 'react';
import { addProposalsFromFile, createBranch, deleteProposal, openProposal, renameProposal } from '../app/proposalCommands';
import { activeProposal, contentOf, proposalLabel, proposalTree } from '../domain/proposals';
import type { Proposal } from '../domain/types';
import { scheduleOf } from '../store/compareStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { Btn, IconBtn, inputClass } from './kit';

/** 案がどこから来たか。 */
export function originOf(p: Proposal, proposals: Proposal[]): string {
  const parent = proposals.find((x) => x.id === p.parentId);
  if (parent) return `案${parent.no}から`;
  return p.source ? `${p.source} から追加` : '最初に作った案';
}

export function ProposalNo({ no, active }: { no: number; active?: boolean }) {
  return <span className={`num grid h-[22px] min-w-[22px] shrink-0 place-items-center rounded-[7px] px-1 text-[12px] font-bold ${active ? 'bg-accent text-on-accent' : 'bg-panel-3 text-text'}`}>{no}</span>;
}

/** 名前の入力欄。Enter で決定、Esc で取り消し。 */
function NameInput({ value, label, onChange, onSubmit, onCancel, onBlur }: { value: string; label: string; onChange: (v: string) => void; onSubmit: () => void; onCancel: () => void; onBlur?: () => void }) {
  return (
    <input
      autoFocus
      value={value}
      maxLength={60}
      aria-label={label}
      data-testid="proposal-name-input"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') onSubmit();
        if (e.key === 'Escape') {
          // メニュー全体は閉じず、入力だけをやめる
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
      className={`${inputClass} flex-1`}
    />
  );
}

function MenuBody({ close }: { close: () => void }) {
  const doc = useDocument((s) => s.doc);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [branching, setBranching] = useState(false);
  const active = activeProposal(doc);
  const branch = (name: string) => {
    createBranch(name);
    close();
  };
  return (
    <div className="flex w-[380px] max-w-[calc(100vw-40px)] flex-col gap-2" data-testid="proposal-menu-body">
      <ul className="thin-scroll flex max-h-[min(360px,50vh)] flex-col gap-0.5 overflow-auto" aria-label="案の一覧">
        {proposalTree(doc.proposals).map(({ proposal: p, depth }) => {
          const current = p.id === active.id;
          const content = contentOf(doc, p.id)!;
          const { schedule } = scheduleOf(content);
          const target = content.scenario.targetCycleTime;
          const over = target > 0 && schedule.cycleTime > target + 1e-9;
          return (
            <li key={p.id} className={`flex items-center gap-1 rounded-lg pr-1 ${current ? 'bg-accent-soft' : 'hover:bg-panel-2'}`} style={{ marginLeft: Math.min(depth, 4) * 18 }}>
              {renaming === p.id ? (
                <div className="flex min-w-0 flex-1 items-center gap-2 p-2">
                  <ProposalNo no={p.no} active={current} />
                  <RenameInput proposal={p} done={() => setRenaming(null)} />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid={`proposal-${p.no}`}
                    aria-current={current || undefined}
                    onClick={() => {
                      openProposal(p.id);
                      if (useUi.getState().mode === 'compare') useUi.getState().setMode('model');
                      close();
                    }}
                    className="focus-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-2 text-left"
                  >
                    <ProposalNo no={p.no} active={current} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-text" title={p.name}>
                        {p.name}
                      </span>
                      <span className="block truncate text-[12px] text-text-3">
                        {originOf(p, doc.proposals)}
                        {current ? '・編集中' : ''}
                      </span>
                    </span>
                    <span className={`num shrink-0 text-[12px] ${over ? 'font-semibold text-err' : 'text-text-2'}`} title={over ? `目標 ${target.toFixed(2)} s を超過` : undefined}>{schedule.cycleTime > 0 ? `${schedule.cycleTime.toFixed(2)} s` : '工程なし'}</span>
                  </button>
                  <IconBtn small label={`案${p.no}の名前を変更`} onClick={() => setRenaming(p.id)}>
                    <Edit16Regular />
                  </IconBtn>
                  {/* 最後の1案は消せないため、案が2つ以上のときだけ出す */}
                  {doc.proposals.length > 1 ? (
                    <IconBtn
                      small
                      label={`案${p.no}を削除`}
                      onClick={() => {
                        close();
                        void deleteProposal(p.id);
                      }}
                    >
                      <Delete16Regular />
                    </IconBtn>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line pt-2.5">
        {branching ? (
          <div className="flex flex-col gap-1.5">
            <p className="px-1 text-[12px] text-text-3">{proposalLabel(active)}と同じ内容で新しい案を作ります。今の案はそのまま残ります。</p>
            <BranchRow onSubmit={branch} onCancel={() => setBranching(false)} />
          </div>
        ) : (
          <div className="flex gap-2">
            <Btn kind="primary" testId="proposal-branch" className="flex-1" icon={<BranchFork16Regular />} onClick={() => setBranching(true)}>
              今の案から分ける
            </Btn>
            <Btn
              testId="proposal-add-file"
              className="flex-1"
              icon={<Add16Regular />}
              onClick={() => {
                close();
                void addProposalsFromFile();
              }}
            >
              別のファイルから…
            </Btn>
          </div>
        )}
      </div>
    </div>
  );
}

function RenameInput({ proposal, done }: { proposal: Proposal; done: () => void }) {
  const [value, setValue] = useState(proposal.name);
  const submit = () => {
    renameProposal(proposal.id, value);
    done();
  };
  return <NameInput value={value} label={`案${proposal.no}の名前`} onChange={setValue} onSubmit={submit} onBlur={submit} onCancel={done} />;
}

function BranchRow({ onSubmit, onCancel }: { onSubmit: (v: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState('変更案');
  return (
    <div className="flex items-center gap-1.5">
      <NameInput value={value} label="新しい案の名前" onChange={setValue} onSubmit={() => value.trim() && onSubmit(value)} onCancel={onCancel} />
      <Btn onClick={onCancel}>やめる</Btn>
      <Btn kind="primary" testId="branch-submit" disabled={!value.trim()} onClick={() => onSubmit(value)}>
        分ける
      </Btn>
    </div>
  );
}

export function ProposalMenu() {
  const active = useDocument((s) => activeProposal(s.doc));
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} positioning={{ position: 'below', align: 'start', offset: 8 }} trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <Btn testId="proposal-menu" title={`${proposalLabel(active)}を編集中。案の切り替え・分岐`} icon={<BranchFork20Regular />}>
          <span className="num">案{active.no}</span>
        </Btn>
      </PopoverTrigger>
      <PopoverSurface
        aria-label="案の切り替え・分岐"
        style={{ background: 'var(--panel-solid)', border: '1px solid var(--line-2)', borderRadius: 12, padding: 10, boxShadow: 'var(--glass-shadow)', color: 'var(--text)' }}
      >
        <MenuBody close={() => setOpen(false)} />
      </PopoverSurface>
    </Popover>
  );
}
