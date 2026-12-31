import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		react(),
		{
			name: "public-demo-entry",
			transformIndexHtml: {
				order: "pre",
				handler: (html, { server }) =>
					server
						? html.replace(
								"data-public-demo-fallback",
								"data-public-demo-fallback hidden",
							)
						: html.replace('src="/src/main.tsx"', 'src="/src/public-main.tsx"'),
			},
		},
	],
	server: {
		proxy: {
			"/api": "http://127.0.0.1:3001",
		},
	},
	test: {
		environment: "node",
	},
});
