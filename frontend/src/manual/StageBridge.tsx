// 隔離再生ステージ（iframe 内 ?manualStage=1）と親プレーヤーをつなぐブリッジ。
// Canvas 内でマウントし、実アプリのストア・操作・Three.js 投影 API を window.__manualStage に公開する。
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { BoxGeometry, Vector3, type Camera } from 'three';
import { applyAiResult, prepareAiResult } from '../app/aiCommands';
import { addAction, addNode, addReview, groupSelection, moveNodes, updateAction, updateNode } from '../app/commands';
import { transferToCad } from '../app/operations';
import { createBranch } from '../app/proposalCommands';
import { showHit, useCheck } from '../app/reviewCheck';
import { createPickPlace } from '../app/robotCommands';
import { useAssets } from '../importers/assetStore';
import type { ImportedModel, ImportedPart } from '../importers/loadModel';
import { useAi } from '../store/aiStore';
import { useCadTransfer } from '../store/cadTransferStore';
import { useCompare } from '../store/compareStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { selectStep } from '../ui/ActionTable';
import { closeGap, refreshContacts, useContacts } from '../viewport/assembly';
import { applyPoses, cameraApi } from '../viewport/controllers';
import { focusBox, meshBoxes } from '../viewport/focus';
import { baseGroups, frameOf } from '../viewport/registry';
import { STAGE_H, STAGE_W, type ManualStageApi } from './types';

function projectPoint(camera: Camera, v: Vector3, width: number, height: number): [number, number] | null {
  v.project(camera);
  if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || v.z > 1) return null;
  const sx = ((v.x + 1) / 2) * width;
  const sy = ((1 - v.y) / 2) * height;
  // iframe 内が 1280×720 以外の寸法になってもステージ座標へ正規化する
  return [(sx / Math.max(1, width)) * STAGE_W, (sy / Math.max(1, height)) * STAGE_H];
}

function findVisibleElement(selector: string, text?: string): HTMLElement | null {
  const nodes = [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => {
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  if (text === undefined) return nodes[0] ?? null;
  return nodes.find((el) => el.textContent?.trim() === text) ?? nodes.find((el) => el.textContent?.includes(text)) ?? null;
}

export function ManualStageBridge() {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);

  useEffect(() => {
    // 親からの連続イベント（select → click 等）が同じフレームで確実に DOM 反映されるよう、再入を許す同期フラッシュを用意する。
    let inFlush = false;
    const runFlush = (fn: () => void) => {
      if (inFlush) {
        fn();
        return;
      }
      inFlush = true;
      try {
        flushSync(fn);
      } finally {
        inFlush = false;
      }
    };

    const api: ManualStageApi = {
      ready: true,
      setTheme: (theme) => useUi.getState().setTheme(theme),
      // 親ウィンドウの typed array は iframe 内 WebGLRenderer の instanceof 判定に通らないため、
      // CAD 簡易形状は必ず iframe 側（このブリッジ内）で生成して登録する。
      registerProceduralAsset: (file, rootName, specs) => {
        let triangleCount = 0;
        const children: ImportedPart[] = specs.map((p) => {
          const boxList = p.boxes?.length ? p.boxes : [{ size: p.size ?? ([100, 100, 100] as [number, number, number]) }];
          const meshes = boxList.map((b) => {
            const [sx, sy, sz] = b.size;
            const [ox, oy, oz] = b.offset ?? [0, 0, 0];
            const geom = new BoxGeometry(sx, sy, sz);
            geom.translate(ox, oy, oz + sz / 2);
            return { geometry: geom, color: b.color ?? p.color };
          });
          triangleCount += meshes.length * 12;
          return {
            path: p.path,
            name: p.name,
            sourceName: p.name,
            transform: { position: p.position, rotation: [0, 0, 0] },
            meshes,
            color: p.color,
            children: [],
          };
        });
        const root: ImportedPart = {
          path: '0',
          name: rootName,
          sourceName: rootName,
          transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
          meshes: [],
          children,
        };
        const parts = new Map<string, ImportedPart>([['0', root]]);
        for (const c of children) parts.set(c.path, c);
        const model: ImportedModel = { root, parts, partCount: children.length, triangleCount };
        useAssets.setState({ entries: { [file]: { status: 'ready', model } } });
      },
      loadFixture: (doc, uiPatch, cameraView) => {
        runFlush(() => {
          // 巻き戻しや再選択時にローカル state のまま残るポップオーバー／メニューを閉じる
          const propMenu = document.querySelector<HTMLElement>('[data-testid="proposal-menu"]');
          if (document.querySelector('[data-testid="proposal-menu-body"]') && propMenu) {
            propMenu.click();
          }
          for (const openEl of document.querySelectorAll<HTMLElement>('[role="menu"], [role="listbox"]')) {
            openEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
          }
          useCompare.getState().reset();
          useAi.setState({ picked: [], pickedHits: [], drafts: {}, note: '', importText: '', method: null });
          useCheck.setState({ progress: null, key: null, failedKey: null, runningKey: null, hits: [], always: [], complete: true, checkedUntil: 0, unread: 0, error: null });
          useCadTransfer.setState({ moved: {}, picks: {} });
          useContacts.setState({ nodeId: null, list: [] });
          useDocument.getState().load(structuredClone(doc), { filePath: null, workspaceId: 'manual-stage', markSaved: true });
          const ui = useUi.getState();
          ui.setPlaying(false);
          ui.setTime(0);
          ui.select([]);
          ui.selectAction(null);
          ui.selectReview(null);
          ui.selectHit(null);
          ui.setCommentDraft(null);
          ui.setMateFrom(null);
          ui.setTeachPoint(null);
          ui.setPickPlaceOpen(false);
          ui.setAiOpen(false);
          ui.setModelPanel('tree');
          ui.setLeftOpen(true);
          ui.setRightOpen(true);
          ui.setTool('select');
          if (uiPatch) useUi.setState(uiPatch);
        });
        if (cameraView) cameraApi.set(cameraView, false);
        else cameraApi.preset('iso', false);
        refreshContacts();
      },
      rectOf: (selector, text) => {
        const el = findVisibleElement(selector, text);
        if (!el) return null;
        const scroller = el.closest<HTMLElement>('.thin-scroll');
        if (scroller) {
          const er = el.getBoundingClientRect();
          const sr = scroller.getBoundingClientRect();
          if (er.top < sr.top + 4 || er.bottom > sr.bottom - 4) {
            el.scrollIntoView({ block: 'nearest' });
          }
        }
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return null;
        return [(r.left / vw) * STAGE_W, (r.top / vh) * STAGE_H, (r.width / vw) * STAGE_W, (r.height / vh) * STAGE_H];
      },
      project3D: (nodeId, local) => {
        applyPoses(useUi.getState().time);
        if (local) {
          const f = frameOf(nodeId);
          if (!f) return null;
          f.updateWorldMatrix(true, false);
          const v = new Vector3(...local);
          f.localToWorld(v);
          return projectPoint(camera, v, size.width, size.height);
        }
        const g = baseGroups.get(nodeId);
        if (!g) return null;
        const { box } = focusBox(meshBoxes(g));
        if (box.isEmpty()) return null;
        return projectPoint(camera, box.getCenter(new Vector3()), size.width, size.height);
      },
      partScreenRect: (nodeId) => {
        applyPoses(useUi.getState().time);
        const g = baseGroups.get(nodeId);
        if (!g) return null;
        const { box } = focusBox(meshBoxes(g));
        if (box.isEmpty()) return null;
        const { min, max } = box;
        const corners = [
          new Vector3(min.x, min.y, min.z),
          new Vector3(max.x, min.y, min.z),
          new Vector3(min.x, max.y, min.z),
          new Vector3(max.x, max.y, min.z),
          new Vector3(min.x, min.y, max.z),
          new Vector3(max.x, min.y, max.z),
          new Vector3(min.x, max.y, max.z),
          new Vector3(max.x, max.y, max.z),
        ];
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const c of corners) {
          const p = projectPoint(camera, c, size.width, size.height);
          if (!p) continue;
          minX = Math.min(minX, p[0]);
          minY = Math.min(minY, p[1]);
          maxX = Math.max(maxX, p[0]);
          maxY = Math.max(maxY, p[1]);
        }
        if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
        return [minX, minY, maxX - minX, maxY - minY];
      },
      click: (selector, text) => {
        // テキスト指定がない場合は visibility:hidden 中のダイアログボタン（同期シーク直後の draft-submit 等）も確実に押せるよう直接取得する
        const el =
          text !== undefined
            ? findVisibleElement(selector, text)
            : (findVisibleElement(selector) ?? document.querySelector<HTMLElement>(selector));
        if (!el) return;
        runFlush(() => {
          el.click();
        });
      },
      contextMenu: (selector) => {
        const el = document.querySelector<HTMLElement>(selector);
        if (!el) return;
        const r = el.getBoundingClientRect();
        const ev = new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          view: window,
          button: 2,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
        });
        runFlush(() => {
          el.dispatchEvent(ev);
        });
      },
      clickMenuItem: (labelIncludes) => {
        const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="option"]')];
        const target = items.find((el) => {
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          return el.textContent?.includes(labelIncludes);
        });
        if (!target) return;
        runFlush(() => {
          target.click();
        });
      },
      setInput: (selector, value) => {
        const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
        if (!el) return;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        runFlush(() => {
          if (setter) setter.call(el, value);
          else el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        });
      },
      focusInput: (selector) => {
        const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
        if (!el) return;
        runFlush(() => {
          el.focus();
          el.select?.();
        });
      },
      // NumberField は Enter 押下時にレンダー済みクロージャの text を参照するため、
      // 最終入力 (commitEnter=false) と Enter 確定 (commitEnter=true) を別イベントで呼ぶ。
      typeInput: (selector, value, commitEnter = false) => {
        const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
        if (!el) return;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        runFlush(() => {
          if (commitEnter) {
            el.dispatchEvent(new Event('change', { bubbles: true }));
            el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
            el.blur();
            return;
          }
          if (setter) setter.call(el, value);
          else el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        });
      },
      flush: runFlush,
      doc: useDocument,
      ui: useUi,
      ai: useAi,
      compare: useCompare,
      cadTransfer: useCadTransfer,
      check: useCheck,
      assets: useAssets,
      contacts: useContacts,
      cam: cameraApi,
      ops: {
        addNode,
        updateNode,
        moveNodes,
        groupSelection,
        closeGap,
        refreshContacts,
        transferToCad,
        addAction,
        updateAction,
        selectStep,
        createPickPlace,
        showHit,
        addReview,
        prepareAiResult,
        applyAiResult,
        createBranch,
      },
    };
    window.__manualStage = api;
    return () => {
      if (window.__manualStage === api) delete window.__manualStage;
    };
  }, [camera, size.width, size.height]);

  return null;
}
