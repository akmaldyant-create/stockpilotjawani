export type MutationKind = "sellable" | "consumable" | "all";

export function parseMutationKind(raw: string | null | undefined): MutationKind {
  if (raw === "consumable") return "consumable";
  if (raw === "all") return "all";
  return "sellable";
}

export function mutationProductWhere(kind: MutationKind): { isConsumable: boolean } | undefined {
  if (kind === "all") return undefined;
  return { isConsumable: kind === "consumable" };
}
