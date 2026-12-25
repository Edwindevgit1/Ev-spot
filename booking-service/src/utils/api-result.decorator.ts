import { applyDecorators, HttpCode, HttpStatus, type Type } from "@nestjs/common";
import { ApiExtraModels, ApiResponse, getSchemaPath } from "@nestjs/swagger";

const schemaOf = (data: Type | [Type]) => (Array.isArray(data) ? { type: "array", items: { $ref: getSchemaPath(data[0]) } } : { $ref: getSchemaPath(data) });

/** The status an endpoint answers with, and what its `data` looks like (`[Item]` for a list), for the API docs. */
export const ApiResult = (status: HttpStatus, data?: Type | [Type]): MethodDecorator =>
  applyDecorators(
    HttpCode(status),
    ...(data ? [ApiExtraModels(...[data].flat())] : []),
    ApiResponse({
      status,
      schema: {
        type: "object",
        required: ["success", "message", ...(data ? ["data"] : [])],
        properties: { success: { type: "boolean", example: true }, message: { type: "string" }, ...(data ? { data: schemaOf(data) } : {}) },
      },
    }),
  );
