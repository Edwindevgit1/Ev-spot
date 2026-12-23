import type { ReactNode } from "react";
import { PageHeading } from "../../../components/ui/page-heading";
import { WalletCard } from "../components/WalletCard";

/** A station owner's wallet: what they have earned from bookings. `notice` is what their plan has to say about payouts. */
export default function OwnerWallet({ notice }: { notice?: ReactNode }) {
  return (
    <div className="grid max-w-2xl gap-8">
      <PageHeading eyebrow="Station owner" title="Wallet" description="Money you earn from bookings at your stations." />
      {notice}
      <WalletCard variant="owner" />
    </div>
  );
}
