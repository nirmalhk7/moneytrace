import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { assertSandboxKey } from "../providers/column";
import {
	advanceColumnBackfill,
	getColumnBackfill,
	startColumnBackfill,
} from "./backfill";
import {
	InvalidColumnEvent,
	ingestColumnEvent,
	verifyColumnSignature,
} from "./inbox";
import { advanceLookup, getLookup, startLookup } from "./lookups";

type ColumnRouteConfig = {
	bankMode: "replay" | "column";
	columnApiKey?: string | undefined;
	columnWebhookSecret?: string | undefined;
	columnWebhookEndpointId?: string | undefined;
	columnFetcher?: typeof fetch | undefined;
};

export function registerColumnWebhook(
	app: FastifyInstance,
	pool: Pool,
	config: ColumnRouteConfig,
) {
	registerReceiver(app, pool, config);
	registerBackfillRoutes(app, pool, config);
	registerLookupRoutes(app, pool, config);
}

function registerReceiver(
	app: FastifyInstance,
	pool: Pool,
	config: ColumnRouteConfig,
) {
	app.register(async (scope) => {
		scope.removeContentTypeParser("application/json");
		scope.addContentTypeParser(
			"application/json",
			{ parseAs: "buffer", bodyLimit: 262144 },
			(_request, body, done) => done(null, body),
		);
		scope.post("/api/column/webhook", async (request, reply) => {
			if (
				config.bankMode !== "column" ||
				!config.columnWebhookSecret ||
				!config.columnWebhookEndpointId
			) {
				return reply
					.status(503)
					.send({ error: "Sandbox webhook is not configured." });
			}
			assertSandboxKey(config.columnApiKey);
			if (
				request.headers["webhook-endpoint-id"] !==
					config.columnWebhookEndpointId ||
				!Buffer.isBuffer(request.body) ||
				!verifyColumnSignature(
					request.body,
					request.headers["column-signature"],
					config.columnWebhookSecret,
				)
			) {
				return reply
					.status(401)
					.send({ error: "Invalid webhook authentication." });
			}
			try {
				const result = await ingestColumnEvent(
					pool,
					request.body,
					"webhook",
					config.columnApiKey,
				);
				return reply.status(result.conflict ? 409 : 202).send(result);
			} catch (error) {
				if (error instanceof InvalidColumnEvent)
					return reply.status(400).send({ error: error.message });
				request.log.error(error);
				return reply
					.status(500)
					.send({ error: "Webhook processing failed; retry delivery." });
			}
		});
	});
}

function registerBackfillRoutes(
	app: FastifyInstance,
	pool: Pool,
	config: ColumnRouteConfig,
) {
	app.post("/api/column/backfills", async (request, reply) => {
		if (config.bankMode !== "column")
			throw new Error("Column backfill requires sandbox mode.");
		assertSandboxKey(config.columnApiKey);
		const run = await startColumnBackfill(
			pool,
			request.body,
			config.columnApiKey,
		);
		return reply.status(201).send(run);
	});
	app.post<{ Params: { runId: string } }>(
		"/api/column/backfills/:runId/advance",
		async (request) => {
			if (config.bankMode !== "column")
				throw new Error("Column backfill requires sandbox mode.");
			assertSandboxKey(config.columnApiKey);
			return advanceColumnBackfill(
				pool,
				request.params.runId,
				config.columnApiKey,
				config.columnFetcher,
			);
		},
	);
	app.get<{ Params: { runId: string } }>(
		"/api/column/backfills/:runId",
		async (request) => {
			if (config.bankMode !== "column")
				throw new Error("Column backfill requires sandbox mode.");
			assertSandboxKey(config.columnApiKey);
			return getColumnBackfill(pool, request.params.runId, config.columnApiKey);
		},
	);
}

function registerLookupRoutes(
	app: FastifyInstance,
	pool: Pool,
	config: ColumnRouteConfig,
) {
	app.post("/api/column/lookups", async (request, reply) => {
		if (config.bankMode !== "column")
			throw new Error("Column lookups require sandbox mode.");
		assertSandboxKey(config.columnApiKey);
		return reply
			.status(201)
			.send(await startLookup(pool, request.body, config.columnApiKey));
	});
	app.get<{ Params: { runId: string } }>(
		"/api/column/lookups/:runId",
		async (request) => {
			if (config.bankMode !== "column")
				throw new Error("Column lookups require sandbox mode.");
			assertSandboxKey(config.columnApiKey);
			return getLookup(pool, request.params.runId, config.columnApiKey);
		},
	);
	app.post<{ Params: { runId: string } }>(
		"/api/column/lookups/:runId/advance",
		async (request) => {
			if (config.bankMode !== "column")
				throw new Error("Column lookups require sandbox mode.");
			assertSandboxKey(config.columnApiKey);
			return advanceLookup(
				pool,
				request.params.runId,
				config.columnApiKey,
				config.columnFetcher,
			);
		},
	);
}
