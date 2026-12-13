/**
 * Pure display helpers shared by the storefront API and order-tracking page.
 * Kept as plain .mjs so node --test can exercise them without a build step.
 */

/**
 * Order the modifier groups attached to one product.
 * A per-product assignment sort_order wins when one is set (the back office does
 * not set it today, so in practice all are 0); on ties, required groups (e.g. 主食)
 * come before optional add-ons (e.g. 加購), then the group's own sort order, then name.
 * Rows imported with every sort_order = 0 would otherwise come back in arbitrary order.
 */
export function compareModifierAssignments(a, b, groupById) {
  const groupA = groupById.get(a.group_id);
  const groupB = groupById.get(b.group_id);
  return ((a.sort_order ?? 0) - (b.sort_order ?? 0))
    || (Number(Boolean(groupB?.is_required)) - Number(Boolean(groupA?.is_required)))
    || ((groupA?.sort_order ?? 0) - (groupB?.sort_order ?? 0))
    || String(groupA?.name || "").localeCompare(String(groupB?.name || ""), "zh-Hant");
}

/**
 * Marker for one step of the order-tracking progress list.
 * Steps already passed show ✓; the final step also shows ✓ once the order is completed.
 */
export function trackingStepMarker(index, currentIndex, status) {
  if (index < currentIndex) return "✓";
  if (status === "completed" && index === currentIndex) return "✓";
  return String(index + 1);
}
