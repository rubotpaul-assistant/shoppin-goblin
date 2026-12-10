import fastifyStatic from "@fastify/static";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import { z, ZodError } from "zod";

import {
  ApplicationError,
  type ItemService,
} from "../../application/item-service";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const idParametersSchema = z.strictObject({ id: z.string().trim().min(1) });
const listQuerySchema = z.strictObject({
  includeArchived: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).optional(),
});

export interface HttpAppOptions {
  readonly service: ItemService;
  readonly staticRoot?: string;
}

export function buildHttpApp(options: HttpAppOptions): FastifyInstance {
  const app = Fastify({ logger: false });

  app.addHook("onRequest", validateMutationOrigin);
  app.setErrorHandler(handleError);

  if (options.staticRoot !== undefined) {
    app.register(fastifyStatic, {
      root: options.staticRoot,
      prefix: "/",
    });
  }

  app.get("/api/items", (request) => {
    const query = listQuerySchema.parse(request.query);
    return options.service.list(query);
  });

  app.get("/api/items/:id", (request) => {
    const { id } = idParametersSchema.parse(request.params);
    return options.service.get(id);
  });

  app.post("/api/items", (request) =>
    options.service.create(request.body, requireIdempotencyKey(request)),
  );

  app.post("/api/links", (request) =>
    options.service.saveLink(request.body, requireIdempotencyKey(request)),
  );

  app.patch("/api/items/:id", (request) => {
    const { id } = idParametersSchema.parse(request.params);
    return options.service.update(
      id,
      request.body,
      requireIdempotencyKey(request),
    );
  });

  app.post("/api/items/:id/archive", (request) => {
    const { id } = idParametersSchema.parse(request.params);
    return options.service.archive(id, requireIdempotencyKey(request));
  });

  app.delete("/api/items/:id", (request) => {
    const { id } = idParametersSchema.parse(request.params);
    return options.service.delete(id, requireIdempotencyKey(request));
  });

  return app;
}

async function validateMutationOrigin(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!MUTATING_METHODS.has(request.method)) {
    return;
  }
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (typeof origin !== "string" || typeof host !== "string") {
    await reply.code(403).send(originError());
    return;
  }
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol !== "http:" ||
      parsed.host !== host ||
      !LOOPBACK_HOSTS.has(parsed.hostname)
    ) {
      await reply.code(403).send(originError());
    }
  } catch {
    await reply.code(403).send(originError());
  }
}

function requireIdempotencyKey(request: FastifyRequest): string {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string") {
    throw new ApplicationError(
      "VALIDATION_ERROR",
      "Idempotency-Key header is required for mutations",
      "idempotency_key",
    );
  }
  return key;
}

function originError(): ErrorEnvelope {
  return {
    ok: false,
    error: {
      code: "UNAUTHORIZED",
      message:
        "Mutation rejected because Origin must match this loopback application",
      field: "origin",
    },
  };
}

interface ErrorEnvelope {
  readonly ok: false;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly field: string | null;
  };
}

function handleError(
  error: Error,
  _request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (error instanceof ApplicationError) {
    void reply.code(statusFor(error.code)).send({
      ok: false,
      error: { code: error.code, message: error.message, field: error.field },
    });
    return;
  }
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    void reply.code(400).send({
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: issue?.message ?? "Request validation failed",
        field: issue?.path.join(".") || null,
      },
    });
    return;
  }
  void reply.code(500).send({
    ok: false,
    error: {
      code: "INTEGRATION_UNAVAILABLE",
      message:
        "The local application could not complete the request; retry shortly",
      field: null,
    },
  });
}

function statusFor(code: ApplicationError["code"]): number {
  switch (code) {
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "VALIDATION_ERROR":
      return 400;
  }
}
