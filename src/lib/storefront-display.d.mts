export function compareModifierAssignments<
  A extends { group_id: string; sort_order?: number | null },
  G extends { is_required?: boolean | null; sort_order?: number | null; name?: string | null },
>(a: A, b: A, groupById: Map<string, G>): number;
export function trackingStepMarker(index: number, currentIndex: number, status: string | null | undefined): string;
