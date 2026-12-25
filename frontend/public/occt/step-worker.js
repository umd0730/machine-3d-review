// STEP を読み込む Web Worker（UI を止めないため別スレッドで実行する）。
// occt-import-js（OpenCASCADE の WebAssembly 版、LGPL-2.1）を使う。
importScripts('./occt-import-js.js', './step-colors.js');

let occtPromise = null;
function getOcct() {
  if (!occtPromise) {
    occtPromise = occtimportjs({ locateFile: (path) => './' + path });
  }
  return occtPromise;
}

onmessage = async (ev) => {
  const { id, buffer } = ev.data;
  try {
    const occt = await getOcct();
    ignoreCurveColors(buffer);
    const result = occt.ReadFile('step', new Uint8Array(buffer), {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: 0.001,
      angularDeflection: 0.5,
    });
    postMessage({ id, result });
  } catch (e) {
    postMessage({ id, error: String((e && e.message) || e) });
  }
};
