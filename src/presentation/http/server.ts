import type { FastifyInstance } from "fastify";

export interface ListenOptions {
  readonly host?: string;
  readonly port?: number;
}

export async function listenOnLoopback(
  app: FastifyInstance,
  options: ListenOptions = {},
): Promise<string> {
  return app.listen({
    host: options.host ?? "127.0.0.1",
    port: options.port ?? 3000,
  });
}
