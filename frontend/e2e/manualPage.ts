// 動画マニュアルのテストで共通に使う操作。
import { expect, type Page } from '@playwright/test';
import { MANUALS } from '../src/manual/manuals';
import type { ManualId } from '../src/manual/types';

export async function openSample(page: Page) {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('save-status')).toBeVisible();
}

export const stage = (page: Page) => page.getByTestId('manual-stage');
export const ready = (page: Page) => expect(stage(page)).toHaveAttribute('data-status', 'ready', { timeout: 40_000 });

export const finished = (page: Page) => expect(stage(page)).toHaveAttribute('data-finished', 'true', { timeout: 60_000 });
export const manualById = (id: ManualId) => MANUALS.find((m) => m.id === id)!;

/** 再生できない操作と、文の秒数と実際の動きの違いは、コンソールに出る。 */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && m.text().includes('マニュアル') && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

export async function open(page: Page, id: ManualId) {
  await page.getByTestId('open-manuals').click();
  await page.getByTestId(`manual-item-${id}`).click();
  await expect(page.getByTestId('manual-title')).toHaveText(manualById(id).title);
}

export async function seek(page: Page, ms: number) {
  await page.getByTestId('manual-seek').fill(String(Math.round(ms / 100) * 100));
  await page.getByTestId('manual-seek').blur();
}
