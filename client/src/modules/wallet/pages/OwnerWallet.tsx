import { PageHeading } from "../../../components/ui/page-heading";
import { WalletCard } from "../components/WalletCard";

/** A station owner's wallet: what they have earned from bookings. */
export default function OwnerWallet() {
  return (
    <div className="grid max-w-2xl gap-8">
      <PageHeading eyebrow="Station owner" title="Wallet" description="Money you earn from bookings at your stations." />
      <WalletCard variant="owner" />
    </div>
  );
}
