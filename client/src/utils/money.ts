/** Formats paise as rupees, e.g. 40500 -> ₹405.00 */
export const formatRupees = (paise: number): string => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
