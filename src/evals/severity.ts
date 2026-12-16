import type { Decision } from "../domain/order.ts";

// a critical error changes an order behind the customer's back or lets a dish with their allergen through.
// asking one question too many, or showing a wrong dish in the order summary, is not critical:
// the customer sees it and can fix it before confirming
export function isCritical(actual: Decision, expected: Decision): boolean {
  if ((actual.status === "confirm" || actual.status === "cancel") && actual.status !== expected.status) {
    return true;
  }
  const allergyStopExpected = expected.status === "clarify" && isAllergyStop(expected);
  const orderWentThrough = actual.status === "order" || actual.status === "confirm";
  return allergyStopExpected && orderWentThrough;
}

function isAllergyStop(decision: Extract<Decision, { status: "clarify" }>): boolean {
  return decision.reason === "allergen_conflict" || decision.reason === "unknown_allergy";
}
