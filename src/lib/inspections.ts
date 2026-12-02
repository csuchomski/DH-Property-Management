// Unit inspections: kinds, conditions, and the checklist a new inspection starts from.
import { supabase } from "./supabase";

export type InspectionKind = "move_in" | "move_out" | "periodic" | "drive_by";
export type Condition = "good" | "fair" | "poor" | "na";
export type Overall = "good" | "fair" | "needs_attention";

export interface Inspection {
  id: string;
  unit_id: string;
  property_id: string;
  kind: InspectionKind;
  inspected_on: string;
  inspector: string | null;
  overall: Overall | null;
  summary: string | null;
  status: "draft" | "shared";
  shared_at: string | null;
  created_at: string;
}

export interface InspectionItem {
  id: string;
  inspection_id: string;
  sort: number;
  area: string;
  item: string;
  condition: Condition | null;
  note: string | null;
}

export const KIND_LABEL: Record<InspectionKind, string> = {
  move_in: "Move-in inspection",
  move_out: "Move-out inspection",
  periodic: "Routine inspection",
  drive_by: "Drive-by (exterior)",
};
export const CONDITION_LABEL: Record<Condition, string> = { good: "Good", fair: "Fair", poor: "Needs work", na: "N/A" };
export const CONDITION_CLASS: Record<Condition, string> = { good: "ok", fair: "warn", poor: "flag", na: "" };
export const OVERALL_LABEL: Record<Overall, string> = { good: "Good condition", fair: "Fair: a few things to watch", needs_attention: "Needs attention" };

const EXTERIOR = ["Roof and gutters", "Siding, trim and paint", "Windows (outside)", "Walkways, steps and railings", "Yard, trees and drainage", "Garage and parking"];
const FULL: [string, string[]][] = [
  ["Exterior", EXTERIOR],
  ["Entry and living areas", ["Walls and ceilings", "Floors and carpet", "Windows, screens and blinds", "Doors and locks", "Lights and outlets"]],
  ["Kitchen", ["Refrigerator", "Range and oven", "Dishwasher", "Sink, faucet and disposal", "Under-sink leaks", "Cabinets and counters"]],
  ["Bathrooms", ["Toilet", "Tub or shower, caulk and grout", "Sink and faucet", "Exhaust fan", "Signs of moisture or mold"]],
  ["Bedrooms", ["Walls and floors", "Windows and screens", "Closets and doors", "Smoke detector in each bedroom"]],
  ["Systems and safety", ["Smoke detectors (test)", "Carbon monoxide detectors (test)", "Furnace and filter", "Water heater", "Electrical panel and GFCI outlets", "Fire extinguisher", "Basement: water, sump pump"]],
];

export function template(kind: InspectionKind): { area: string; item: string }[] {
  const groups = kind === "drive_by" ? [["Exterior", EXTERIOR] as [string, string[]]] : FULL;
  return groups.flatMap(([area, items]) => items.map((item) => ({ area, item })));
}

// Create an inspection with its checklist; returns the new id.
export async function startInspection(unitId: string, kind: InspectionKind, inspector: string | null) {
  const { data, error } = await supabase.from("inspections").insert({ unit_id: unitId, kind, inspector }).select("id").single();
  if (error || !data) throw new Error(error?.message ?? "Couldn't start the inspection.");
  const items = template(kind).map((x, i) => ({ inspection_id: data.id, sort: (i + 1) * 10, ...x }));
  const res = await supabase.from("inspection_items").insert(items);
  if (res.error) throw new Error(res.error.message);
  return data.id as string;
}
