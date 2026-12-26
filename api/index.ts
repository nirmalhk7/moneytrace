import type { IncomingMessage, ServerResponse } from "node:http";

// The hosted showcase is a browser-only fixture. Do not initialize a database,
// read provider credentials, or forward any requests to operator routes here.
export default function handler(
	_request: IncomingMessage,
	response: ServerResponse,
): void {
	response.statusCode = 404;
	response.setHeader("Content-Type", "application/json; charset=utf-8");
	response.setHeader("Cache-Control", "no-store");
	response.end(
		JSON.stringify({ error: "API unavailable in the public demo." }),
	);
}
