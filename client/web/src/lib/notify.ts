import toast from "react-hot-toast";

/** How long each validation message stays before the next one replaces it. */
const SEQUENCE_STEP_MS = 2400;
let pending: ReturnType<typeof setTimeout>[] = [];

/*
 * The one way the app shows a toast. Every error, success and notice goes through here,
 * so they all look the same and appear in the same place (see AppToaster).
 */
export const notify = {
  success: (message: string) => toast.success(message),
  // The id stops the same message stacking when someone presses submit again.
  error: (message: string) => toast.error(message, { id: message }),
  info: (message: string) => toast(message, { id: message }),
  /**
   * Shows several messages one after another. They share one toast id, so each new message
   * replaces the previous one instead of stacking up.
   */
  sequence: (messages: string[]) => {
    pending.forEach(clearTimeout);
    pending = messages.map((message, i) =>
      setTimeout(() => toast.error(message, { id: "validation", duration: SEQUENCE_STEP_MS - 300 }), i * SEQUENCE_STEP_MS),
    );
  },
};
