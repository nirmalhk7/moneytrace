import { createRoot } from "react-dom/client";
import "./styles.css";
import "./public-theme.css";
import { PublicDemo } from "./components/PublicDemo";

const root = document.getElementById("root");
if (!root) throw new Error("Missing app root.");

createRoot(root).render(
	<div className="public-demo-theme">
		<PublicDemo />
	</div>,
);
