import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../domain/sample';

const MIN = 60_000;
const calls: string[] = [];
let respond: { ok: () => void; fail: (message: string) => void } | null = null;
let manual = false;
vi.mock('../backend', () => ({
  errorMessage: (e: Error) => e.message,
  backend: {
    autoSave: (json: string, path: string) => {
      calls.push(`${path}:${(JSON.parse(json) as { meta: { name: string } }).meta.name}`);
      if (!manual) return Promise.resolve({ cancelled: false, path, savedAt: '' });
      return new Promise((resolve, reject) => {
        respond = { ok: () => resolve({ cancelled: false, path, savedAt: '' }), fail: (m) => reject(new Error(m)) };
      });
    },
  },
}));
const notices: { title: string; body: string; actions?: { label: string; run: () => void }[] }[] = [];
const dismissed: string[] = [];
vi.mock('../ui/feedback', () => ({
  notify: (_: string, title: string, body: string, opts?: { actions?: { label: string; run: () => void }[] }) => void notices.push({ title, body, actions: opts?.actions }),
  dismissNotice: (key: string) => void dismissed.push(key),
}));

let mod: typeof import('./autoSave');
let store: typeof import('../store/documentStore');
let ui: typeof import('../store/uiStore');
let stop: () => void;
const save = vi.fn();
const st = () => store.useDocument.getState();
const edit = (name: string) => st().apply('x', (d) => void (d.meta.name = name));
const load = (filePath: string | null, opts: { markSaved?: boolean; holdAutoSave?: boolean } = {}) => st().load(createEmptyProject(), { filePath, workspaceId: '', markSaved: true, ...opts });
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const reminders = () => notices.filter((n) => n.title.startsWith('10分以上'));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.resetModules();
  calls.length = notices.length = dismissed.length = 0;
  manual = false;
  respond = null;
  save.mockClear();
  store = await import('../store/documentStore');
  ui = await import('../store/uiStore');
  mod = await import('./autoSave');
  load('a.m3r');
  stop = mod.startAutoSave(save);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('自動保存', () => {
  it('既定では、変更から1分後に上書き保存し、変更がなければ保存しない', async () => {
    await wait(5 * MIN);
    expect(calls).toEqual([]);
    edit('A');
    await wait(50_000);
    expect(calls).toEqual([]);
    await wait(10_000);
    expect(calls).toEqual(['a.m3r:A']);
    expect(store.isDirty(st())).toBe(false);
    await wait(5 * MIN);
    expect(calls).toHaveLength(1);
  });

  it('間隔は設定で変えられ、「しない」なら保存しない', async () => {
    mod.setAutoSaveMinutes(5);
    edit('A');
    await wait(4 * MIN);
    expect(calls).toEqual([]);
    await wait(MIN);
    expect(calls).toHaveLength(1);
    mod.setAutoSaveMinutes(0);
    edit('B');
    await wait(30 * MIN);
    expect(calls).toHaveLength(1);
  });

  it('保存先が決まっていない・復元した内容は、利用者が一度保存するまで上書きしない', async () => {
    load(null);
    edit('A');
    await wait(2 * MIN);
    load('b.m3r', { markSaved: false, holdAutoSave: true });
    await wait(2 * MIN);
    expect(calls).toEqual([]);
    st().markSaved(st().doc, 'b.m3r');
    edit('B');
    await wait(MIN);
    expect(calls).toEqual(['b.m3r:B']);
  });

  it('保存中に続けた編集は未保存のまま残し、次の回で保存する', async () => {
    manual = true;
    edit('A');
    await wait(MIN);
    edit('B');
    respond!.ok();
    await wait(0);
    expect(store.isDirty(st())).toBe(true);
    await wait(MIN);
    expect(calls).toEqual(['a.m3r:A', 'a.m3r:B']);
  });

  it('保存中に別の装置へ切り替わっても、新しい装置の保存先や状態を変えない', async () => {
    manual = true;
    edit('A');
    await wait(MIN);
    load(null);
    respond!.ok();
    await wait(0);
    expect(st().filePath).toBeNull();
    expect(st().save.status).toBe('idle');
  });

  it('保存するかを尋ねている間と、保存しないと決めた内容は保存しない', async () => {
    edit('A');
    let answer!: () => void;
    const asking = mod.withoutAutoSave(() => new Promise<void>((r) => (answer = r)));
    await wait(3 * MIN);
    mod.declineAutoSave(st().doc);
    answer();
    await asking;
    await wait(3 * MIN);
    expect(calls).toEqual([]);
    edit('B');
    await wait(5_000);
    expect(calls).toEqual(['a.m3r:B']);
  });

  it('失敗したら理由を1回だけ知らせ、間隔を空けて試し直す', async () => {
    manual = true;
    edit('A');
    await wait(MIN);
    respond!.fail('書き込めません');
    await wait(0);
    expect(st().save).toMatchObject({ status: 'error' });
    await wait(50_000);
    expect(calls).toHaveLength(1);
    await wait(10_000);
    expect(calls).toHaveLength(2);
    respond!.fail('書き込めません');
    await wait(0);
    expect(notices).toHaveLength(1);
    await wait(MIN);
    respond!.ok();
    await wait(0);
    expect(st().save.status).toBe('saved');
  });
});

describe('保存を促す通知', () => {
  it('10分間保存していなければ知らせ、「保存する」で保存し、保存したら閉じる', async () => {
    load(null);
    edit('A');
    await wait(9 * MIN);
    expect(reminders()).toHaveLength(0);
    await wait(MIN);
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0].body).toContain('保存先がまだ決まっていません');
    reminders()[0].actions![0].run();
    expect(save).toHaveBeenCalledOnce();
    st().markSaved(st().doc, 'a.m3r');
    expect(dismissed).toContain('save-reminder');
    await wait(30 * MIN);
    expect(reminders()).toHaveLength(1);
  });

  it('「あとで」を選ぶと、さらに10分後に知らせる', async () => {
    load(null);
    edit('A');
    await wait(10 * MIN);
    await wait(3 * MIN);
    reminders()[0].actions![1].run();
    await wait(9 * MIN);
    expect(reminders()).toHaveLength(1);
    await wait(MIN);
    expect(reminders()).toHaveLength(2);
  });

  it('見せている間は重ねず、終わってから知らせる', async () => {
    load(null);
    ui.useUi.setState({ presentation: true });
    edit('A');
    await wait(20 * MIN);
    expect(reminders()).toHaveLength(0);
    ui.useUi.setState({ presentation: false });
    await wait(5_000);
    expect(reminders()).toHaveLength(1);
  });

  it('自動保存できていれば知らせない', async () => {
    for (let i = 0; i < 15; i++) {
      edit(`A${i}`);
      await wait(MIN);
    }
    expect(calls.length).toBeGreaterThan(10);
    expect(reminders()).toHaveLength(0);
  });
});
