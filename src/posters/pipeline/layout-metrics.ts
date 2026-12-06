import type { BBox, Zone, ZoneRole } from '../../library/layout.schema.js';

export const KEY_ROLES: ZoneRole[] = [
  'headline',
  'leader_primary',
  'leader_secondary',
  'event_details',
];

export function intersectionOverUnion(
  [ax0, ay0, ax1, ay1]: number[],
  [bx0, by0, bx1, by1]: number[],
): number {
  const width = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
  const height = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
  const intersection = width * height;
  const union =
    (ax1 - ax0) * (ay1 - ay0) + (bx1 - bx0) * (by1 - by0) - intersection;
  return union > 0 ? intersection / union : 0;
}

/** For each planned key zone, the best IoU of a detected zone with the same role (0 when none was found). */
export function layoutAdherence(
  planned: Pick<Zone, 'role' | 'bbox'>[],
  detected: Pick<Zone, 'role' | 'bbox'>[],
) {
  return planned
    .filter((zone) => KEY_ROLES.includes(zone.role))
    .map((zone) => ({
      role: zone.role,
      iou: Math.max(
        0,
        ...detected
          .filter((d) => d.role === zone.role)
          .map((d) => intersectionOverUnion(zone.bbox as BBox, d.bbox)),
      ),
    }));
}
