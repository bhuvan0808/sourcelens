import type { BudgetState } from "@sourcelens/shared";

/**
 * Whether the paid primary budget is still available. Placeholder until the provider chain lands:
 * it always reports "ok". The provider-chain module replaces the body and keeps this signature.
 */
export async function getBudgetState(): Promise<BudgetState> {
  return "ok";
}
