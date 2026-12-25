import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { SERVICE_KEY_HEADER } from "./constants/routes";
import { PaymentUnavailableFilter } from "./clients/payment/payment-unavailable.filter";
import { AllExceptionsFilter } from "./utils/all-exceptions.filter";
import { AppValidationPipe } from "./utils/app-validation.pipe";
import { parseJsonBody, parseQuery, RAW_BODY } from "./utils/http-request";
import { securityHeaders } from "./utils/security-headers";
import { traceContext } from "./utils/trace-context";

/** What NestFactory.create needs for configureApp to work: it reads the bodies itself. */
export const APP_OPTIONS = { bodyParser: false, abortOnError: false } as const;

/** How the service treats every request. The tests start it with this too. */
export function configureApp(app: NestExpressApplication): void {
  app.disable("x-powered-by");
  app.disable("etag");
  // The gateway and the service mesh decide by the address as it is written, so /INTERNAL/x must not work as /internal/x.
  // Set on the router itself: Nest has already made it, so Express's own setting comes too late.
  Object.assign(app.getHttpAdapter().getInstance().router, { caseSensitive: true });
  app.set("query parser", parseQuery);

  app.use(traceContext, securityHeaders);
  app.useBodyParser("raw", RAW_BODY);
  app.use(parseJsonBody);
  app.useGlobalPipes(new AppValidationPipe());
  // The last one that fits an error answers it.
  app.useGlobalFilters(new AllExceptionsFilter(), new PaymentUnavailableFilter());
}

/** The API docs, at /docs. Not in production, where nothing but the gateway and the other services should ask. */
export function setupDocs(app: NestExpressApplication): void {
  const options = new DocumentBuilder()
    .setTitle("EV Spot subscription service")
    .setDescription("Station owners' plans and subscriptions, and which owners may operate")
    .setVersion("1.0")
    .addCookieAuth("ev_<account id>_access")
    .addApiKey({ type: "apiKey", in: "header", name: SERVICE_KEY_HEADER }, "service-key")
    .build();
  // The page needs its own scripts and styles, which the service's headers refuse.
  app.use("/docs", (_request: unknown, response: { removeHeader(name: string): void }, next: () => void) => {
    response.removeHeader("Content-Security-Policy");
    next();
  });
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, options));
}
