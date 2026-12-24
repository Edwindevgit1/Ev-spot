/** What adding money needs of the wallet service. Keyed, so it is safe to repeat after a lost answer. */
export interface ITopUpWallet {
  topUpOnce(userId: string, amountPaise: number, key: string): Promise<{ added: boolean; balancePaise: number }>;
}
