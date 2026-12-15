import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MonitorApp } from "@/components/monitor/app";
import "@/styles.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <MonitorApp />
    </StrictMode>,
  );
}
