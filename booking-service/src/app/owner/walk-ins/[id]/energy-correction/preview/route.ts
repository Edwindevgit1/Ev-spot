import { previewCorrectionSchema } from "@/modules/payment/stuckPayment.validations";
import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.stuckPaymentController.previewWalkIn, { auth: "owner", schema: previewCorrectionSchema });
