import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

export function requireOperatorToken(
	app: FastifyInstance,
	token: string,
): void {
	if (!/^[0-9a-f]{64}$/.test(token)) {
		throw new Error(
			"OPERATOR_TOKEN must be 64 lowercase hexadecimal characters.",
		);
	}
	const expected = Buffer.from(token, "ascii");
	app.addHook("onRequest", async (request, reply) => {
		const value = request.headers.authorization;
		const supplied =
			typeof value === "string" && value.startsWith("Bearer ")
				? value.slice(7)
				: "";
		const actual = Buffer.from(supplied, "utf8");
		if (
			actual.length !== expected.length ||
			!timingSafeEqual(actual, expected)
		) {
			return reply
				.header("Cache-Control", "no-store")
				.code(401)
				.send({ error: "Operator authorization required." });
		}
		reply.header("Cache-Control", "no-store");
	});
}
