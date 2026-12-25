import { beforeEach, describe, expect, it, vi } from 'vitest';
import { version } from '../../package.json';
import { backend } from '../backend';
import { getSetting, initSettings } from '../store/settings';
import { notify } from '../ui/feedback';
import { checkForUpdate, newerVersion } from './updateCheck';

vi.mock('../ui/feedback', () => ({ notify: vi.fn() }));
vi.mock('../backend', () => ({ backend: { openUrl: vi.fn(async () => {}) }, errorMessage: String }));

const respond = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })));

describe('バージョンの比較', () => {
  it.each([
    ['v0.5.1', '0.5.0', '0.5.1'],
    ['v0.10.0', '0.9.9', '0.10.0'],
    ['1.0.0', '0.9.9', '1.0.0'],
    ['v0.5.0', '0.5.0', null],
    ['v0.4.9', '0.5.0', null],
    ['v0.9.9', '1.0.0', null],
    ['v0.6.0-rc.1', '0.5.0', null],
    ['latest', '0.5.0', null],
    [undefined, '0.5.0', null],
  ])('%s と %s', (tag, current, expected) => expect(newerVersion(tag, current)).toBe(expected));
});

describe('新しいバージョンの確認', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    initSettings({}, async () => {});
    respond({ tag_name: 'v999.0.0' });
  });

  it('新しいバージョンがあれば知らせ、決まったページだけを開く', async () => {
    respond({ tag_name: 'v999.0.0', html_url: 'https://evil.example' });
    await checkForUpdate();
    expect(vi.mocked(notify).mock.calls[0][1]).toBe('新しいバージョン 999.0.0 があります');
    vi.mocked(notify).mock.calls[0][3]!.actions![0].run();
    expect(backend.openUrl).toHaveBeenCalledWith('https://github.com/umd0730/machine-3d-review/releases/latest');
  });

  it('知らせないと選んだバージョンは次から知らせず、さらに新しいバージョンは知らせる', async () => {
    await checkForUpdate();
    vi.mocked(notify).mock.calls[0][3]!.actions![1].run();
    expect(getSetting('skippedVersion')).toBe('999.0.0');
    await checkForUpdate();
    expect(notify).toHaveBeenCalledTimes(1);
    respond({ tag_name: 'v999.0.1' });
    await checkForUpdate();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('設定がオフなら通信しない', async () => {
    initSettings({ updateCheck: false }, async () => {});
    await checkForUpdate();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('最新のバージョン・通信の失敗・想定外の応答では何も知らせない', async () => {
    respond({ tag_name: `v${version}` });
    await checkForUpdate();
    respond({}, false);
    await checkForUpdate();
    respond(null);
    await checkForUpdate();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await checkForUpdate();
    expect(notify).not.toHaveBeenCalled();
  });
});
