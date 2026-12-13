import test from "node:test";
import assert from "node:assert/strict";
import { compareModifierAssignments, trackingStepMarker } from "../../src/lib/storefront-display.mjs";

test("required modifier groups are listed before optional add-ons when sort orders tie", () => {
  const groups = new Map([
    ["addon", { name: "加購", is_required: false, sort_order: 0 }],
    ["main", { name: "主食", is_required: true, sort_order: 0 }],
  ]);
  const assignments = [{ group_id: "addon", sort_order: 0 }, { group_id: "main", sort_order: 0 }];
  const ordered = [...assignments].sort((a, b) => compareModifierAssignments(a, b, groups)).map(row => row.group_id);
  assert.deepEqual(ordered, ["main", "addon"]);
});

test("explicit per-product assignment order still wins", () => {
  const groups = new Map([
    ["addon", { name: "加購", is_required: false, sort_order: 0 }],
    ["main", { name: "主食", is_required: true, sort_order: 0 }],
  ]);
  const assignments = [{ group_id: "main", sort_order: 2 }, { group_id: "addon", sort_order: 1 }];
  const ordered = [...assignments].sort((a, b) => compareModifierAssignments(a, b, groups)).map(row => row.group_id);
  assert.deepEqual(ordered, ["addon", "main"]);
});

test("group sort order and name break remaining ties deterministically", () => {
  const groups = new Map([
    ["b", { name: "辣度", is_required: false, sort_order: 2 }],
    ["a", { name: "配料", is_required: false, sort_order: 1 }],
    ["c", { name: "甜度", is_required: false, sort_order: 1 }],
  ]);
  const rows = [{ group_id: "b" }, { group_id: "c" }, { group_id: "a" }];
  const first = [...rows].sort((x, y) => compareModifierAssignments(x, y, groups)).map(row => row.group_id);
  const second = [...rows].reverse().sort((x, y) => compareModifierAssignments(x, y, groups)).map(row => row.group_id);
  assert.deepEqual(first, second);
  assert.equal(first[2], "b");
});

test("tracking progress shows a check mark on the final step once completed", () => {
  const markers = [0, 1, 2, 3, 4].map(index => trackingStepMarker(index, 4, "completed"));
  assert.deepEqual(markers, ["✓", "✓", "✓", "✓", "✓"]);
});

test("tracking progress keeps the current step numbered while the order is in progress", () => {
  const markers = [0, 1, 2, 3, 4].map(index => trackingStepMarker(index, 2, "preparing"));
  assert.deepEqual(markers, ["✓", "✓", "3", "4", "5"]);
  assert.deepEqual([0, 1, 2, 3, 4].map(index => trackingStepMarker(index, 3, "ready")), ["✓", "✓", "✓", "4", "5"]);
});
