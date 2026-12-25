/** An account as an owner sees it: who booked, and how to reach them. */
export interface ICustomer {
  _id: string;
  name: string;
  email: string;
  phone?: string;
}

/** The customer kept beside a booking or walk-in (in $locals), when it was read with one. */
export const customerOn = (record: unknown): ICustomer | undefined => (record as { $locals?: { customer?: ICustomer } }).$locals?.customer;
