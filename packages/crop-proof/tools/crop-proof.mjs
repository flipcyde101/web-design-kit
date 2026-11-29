import { InputError, requireArray, requireRecord } from '../src/common.mjs';

function roundMetric(value) {
  return Math.round(value * 10_000) / 10_000;
}

function validatePositiveSize(record, label) {
  requireRecord(record, label);
  const { width, height } = record;
  if (typeof width !== 'number' || typeof height !== 'number' || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new InputError(`${label} must have finite positive width and height.`);
  }
  return { width, height };
}

function computeCenteredCoverCrop(image, target) {
  const lhs = image.width * target.height;
  const rhs = target.width * image.height;
  if (Math.abs(lhs - rhs) <= 1e-9) {
    return { x: 0, y: 0, width: image.width, height: image.height };
  }
  if (rhs < lhs) {
    const cropWidth = (image.height * target.width) / target.height;
    return {
      x: (image.width - cropWidth) / 2,
      y: 0,
      width: cropWidth,
      height: image.height,
    };
  }
  const cropHeight = (image.width * target.height) / target.width;
  return {
    x: 0,
    y: (image.height - cropHeight) / 2,
    width: image.width,
    height: cropHeight,
  };
}

export function analyze(input) {
  requireRecord(input);
  const image = validatePositiveSize(input.image, 'image');

  const rawTargets = requireArray(input.targets, 'targets', 512);
  if (rawTargets.length === 0) throw new InputError('targets must contain at least one target size.');
  const targets = rawTargets.map((t, idx) => validatePositiveSize(t, `targets[${idx}]`));

  const rawProtected = requireArray(input.protected, 'protected', 512);
  const protectedAreas = rawProtected.map((box, idx) => {
    const sized = validatePositiveSize(box, `protected[${idx}]`);
    const { x, y } = box;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
      throw new InputError(`protected[${idx}] must have finite non-negative x and y coordinates.`);
    }
    if (x + sized.width > image.width + 1e-9 || y + sized.height > image.height + 1e-9) {
      throw new InputError(`protected[${idx}] extends outside the ${image.width}x${image.height} image bounds.`);
    }
    return { index: idx, x, y, width: sized.width, height: sized.height };
  });

  const targetReports = targets.map((target, targetIndex) => {
    const crop = computeCenteredCoverCrop(image, target);
    const cx0 = crop.x;
    const cy0 = crop.y;
    const cx1 = crop.x + crop.width;
    const cy1 = crop.y + crop.height;

    const checks = protectedAreas.map(area => {
      const px0 = area.x;
      const py0 = area.y;
      const px1 = area.x + area.width;
      const py1 = area.y + area.height;

      const visibleWidth = Math.max(0, Math.min(px1, cx1) - Math.max(px0, cx0));
      const visibleHeight = Math.max(0, Math.min(py1, cy1) - Math.max(py0, cy0));
      const areaTotal = area.width * area.height;
      const visibleArea = visibleWidth * visibleHeight;
      const rawCutArea = Math.max(0, areaTotal - visibleArea);
      const cut = rawCutArea > 1e-7;

      const extents = {
        left: roundMetric(Math.min(area.width, Math.max(0, cx0 - px0))),
        right: roundMetric(Math.min(area.width, Math.max(0, px1 - cx1))),
        top: roundMetric(Math.min(area.height, Math.max(0, cy0 - py0))),
        bottom: roundMetric(Math.min(area.height, Math.max(0, py1 - cy1))),
        cutArea: cut ? roundMetric(rawCutArea) : 0,
        cutFraction: cut ? roundMetric(rawCutArea / areaTotal) : 0,
      };

      return {
        protectedIndex: area.index,
        protectedBox: { x: area.x, y: area.y, width: area.width, height: area.height },
        cut,
        extents,
      };
    });

    const cutAreas = checks.filter(item => item.cut);
    return {
      targetIndex,
      target,
      crop: {
        x: roundMetric(crop.x),
        y: roundMetric(crop.y),
        width: roundMetric(crop.width),
        height: roundMetric(crop.height),
      },
      safe: cutAreas.length === 0,
      cutCount: cutAreas.length,
      protectedChecks: checks,
    };
  });

  const unsafeTargets = targetReports.filter(report => !report.safe).length;

  return {
    summary: unsafeTargets === 0
      ? `Checked ${targets.length} cover-crop target(s) against ${protectedAreas.length} protected region(s): all protected areas preserved.`
      : `Checked ${targets.length} cover-crop target(s): ${unsafeTargets} target(s) cut protected region(s).`,
    allSafe: unsafeTargets === 0,
    image,
    results: targetReports,
  };
}
