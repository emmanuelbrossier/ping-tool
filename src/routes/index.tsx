import { createFileRoute } from "@tanstack/react-router";
import { MonitorApp } from "@/components/monitor/app";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <MonitorApp />;
}
