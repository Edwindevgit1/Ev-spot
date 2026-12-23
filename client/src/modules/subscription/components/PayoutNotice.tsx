import { useOwnerAccess } from "../hooks/useOwnerAccess";
import { RestrictedNotice } from "./OwnerAccess";

/** On the owner's wallet page: says so when their plan does not allow payouts. */
export function PayoutNotice() {
  const access = useOwnerAccess();
  if (!access || access.receivePayouts) return null;
  return <RestrictedNotice message="Payouts are restricted. Earnings from your stations are paid out only while you have an active subscription." />;
}
