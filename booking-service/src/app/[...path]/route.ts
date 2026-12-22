import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { COMMON_MESSAGES } from "@/shared/constants/messages";
import { StatusCode } from "@/shared/constants/statusCode";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** Every other address: the same JSON as any error, instead of the Next.js page. */
const notFound = (): Response => ResponseHelper.error(StatusCode.NOT_FOUND, COMMON_MESSAGES.NOT_FOUND, ERROR_CODES.NOT_FOUND);

export { notFound as DELETE, notFound as GET, notFound as PATCH, notFound as POST, notFound as PUT };
