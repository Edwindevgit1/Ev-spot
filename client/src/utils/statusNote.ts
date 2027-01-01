/** The server's note as the driver reads it on their own screens: what they did themselves says "you". */
export const driverNote = (note: string): string => note.replace(/^Cancelled by the driver\b/, "Cancelled by you");
