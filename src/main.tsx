// ============================================
// main.tsx — React app entry point
// ============================================
// This is the very first file that runs when the React app loads.
// It does one thing: render the <App /> component into the #root div
// in index.html. Think of it as the "power button" for the app.
//
// StrictMode is a React development helper that warns about potential
// problems (like deprecated APIs or side effects). It doesn't affect
// the production build at all.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Import our main App component (the entire page layout)
import App from "./App";

// Import our Tailwind CSS — this single import brings in ALL of
// Tailwind's utility classes plus our custom styles from index.css
import "./index.css";

// Find the #root div in index.html and render our React app into it.
// The "!" after getElementById tells TypeScript "I promise this element exists"
// (called a non-null assertion). We know it exists because we put it in index.html.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
