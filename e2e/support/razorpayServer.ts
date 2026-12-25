/* Razorpay for the browser tests: the same stand-in as in the payment service's own tests, on a port of its own. */
import { FakeRazorpay } from "../../payment-service/test/utils/fake-razorpay.ts";
import { RAZORPAY_TEST_KEYS as K } from "./razorpayKeys.ts";

await new FakeRazorpay(K.RAZORPAY_KEY_ID, K.RAZORPAY_KEY_SECRET, K.RAZORPAY_WEBHOOK_SECRET).listen(4117);
