import "../styles/tailwind.css";

import { createRoot } from "react-dom/client";

import { PopupApp } from "./PopupApp";

// System font stack matches the overlay cards so popup typography feels the
// same as the DEX-page UI. Surface-1 is set on `<html>` and `<body>` so
// Chrome's flash-of-white before Tailwind loads is skipped.
Object.assign(document.documentElement.style, { background: "#141416", margin: "0" });
Object.assign(document.body.style, {
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'SF Pro Text', 'Inter', Roboto, system-ui, sans-serif",
  margin: "0",
  background: "#141416",
});

const mount = document.getElementById("popup-root");
if (!mount) throw new Error("#popup-root not found");
createRoot(mount).render(<PopupApp />);
