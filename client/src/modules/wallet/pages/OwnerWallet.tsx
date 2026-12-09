import { PageHeading } from "../../../components/ui/page-heading";
import { RestrictedNotice } from "../../subscription/components/OwnerAccess";
import { useOwnerAccess } from "../../subscription/components/useOwnerAccess";
import { WalletCard } from "../components/WalletCard";

/** A station owner's wallet: what they have earned from bookings. */
export default function OwnerWallet() {
  const access = useOwnerAccess();
  return (
    <div className="grid max-w-2xl gap-8">
      <PageHeading eyebrow="Station owner" title="Wallet" description="Money you earn from bookings at your stations." />
      {access && !access.receivePayouts && <RestrictedNotice message="Payouts are restricted. Earnings from your stations are paid out only while you have an active subscription." />}
      <WalletCard variant="owner" />
    </div>
  );
}
