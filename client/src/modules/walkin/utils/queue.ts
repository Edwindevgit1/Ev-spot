/** "next in line", "2nd in line", ... for a request that is waiting for a charger. */
export const queueLabel = (position: number): string => {
  if (position === 1) return "next in line";
  const teen = position % 100 >= 11 && position % 100 <= 13;
  const suffix = teen ? "th" : (["th", "st", "nd", "rd"][position % 10] ?? "th");
  return `${position}${suffix} in line`;
};
