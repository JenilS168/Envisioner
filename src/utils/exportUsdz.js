/**
 * exportUsdz.js — Apple AR Quick Look (.usdz) exporter for Envisioner designs.
 *
 * Reuses `buildExportScene` from exportGlb.js so walls, door/window cutouts,
 * slabs, cantilevers, multi-floor stacking, furniture, stairs, and roofs stay
 * bit-identical across GLB and USDZ exports.
 */

import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import { buildExportScene, sanitizeFilename } from './exportGlb.js';

/**
 * Ensures all geometries inside `scene` satisfy Three.js USDZExporter invariants
 * (specifically vertex `normal` attributes required by USDZExporter#buildMeshNode).
 */
export function prepareSceneForUsdz(scene) {
  scene.traverse((obj) => {
    if (!obj?.isMesh || !obj.geometry?.attributes?.position) return;
    if (!obj.geometry.attributes.normal && typeof obj.geometry.computeVertexNormals === 'function') {
      obj.geometry.computeVertexNormals();
    }
  });
  return scene;
}

/**
 * Builds an uncompressed ZIP USDZ buffer (`Uint8Array`) containing `model.usda`.
 */
export async function buildUsdzBuffer(design, options = {}) {
  const scene = prepareSceneForUsdz(buildExportScene(design));
  const exporter = new USDZExporter();
  return exporter.parseAsync(scene, {
    quickLookCompatible: true,
    includeAnchoringProperties: true,
    ar: {
      anchoring: { type: 'plane' },
      planeAnchoring: { alignment: 'horizontal' },
    },
    ...options,
  });
}

/**
 * Builds a `model/vnd.usdz+zip` Blob and canonical safe `.usdz` filename.
 */
export async function buildUsdzBlob(design, projectMeta, options = {}) {
  const projectName = projectMeta?.projectName || design?._projectMeta?.projectName || 'Untitled Project';
  const filename = `${sanitizeFilename(projectName)}.usdz`;
  const data = await buildUsdzBuffer(design, options);
  const blob = new Blob([data], { type: 'model/vnd.usdz+zip' });
  return { blob, filename, byteLength: data.byteLength ?? blob.size };
}

/**
 * Exports the design as `.usdz` and either downloads it or triggers native iOS AR Quick Look.
 */
export async function exportUsdz(design, projectMeta, { quickLook = false } = {}) {
  const { blob, filename, byteLength } = await buildUsdzBlob(design, projectMeta);
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;

  if (quickLook && a.relList?.supports?.('ar')) {
    // Apple AR Quick Look requires `rel="ar"` with an inner `<img>` element.
    a.rel = 'ar';
    a.download = filename;
    const img = document.createElement('img');
    img.alt = filename;
    img.width = 1;
    img.height = 1;
    a.appendChild(img);
  } else {
    a.download = filename;
  }

  document.body.appendChild(a);
  a.click();

  setTimeout(() => {
    if (a.parentNode) document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, quickLook ? 15000 : 100);

  return { filename, byteLength };
}
