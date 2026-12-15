import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";

export const DOWNLOAD_URL =
  "https://github.com/emmanuelbrossier/ping-tool/releases/latest/download/Pingouille-setup.exe";

export const Route = createFileRoute("/telecharger")({ component: DownloadPage });

function DownloadPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 p-6">
      <div>
        <p className="font-mono text-xs tracking-widest text-signal uppercase">Pingouille</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Programme Windows</h1>
        <p className="mt-2 text-sm text-muted">
          Lancez <span className="font-mono text-fg">Pingouille-setup.exe</span>. Le programme utilise le
          navigateur déjà présent dans Windows, donc il est bien plus léger. Les mesures partent du PC, avec ping
          et tracert.
        </p>
      </div>
      <a
        href={DOWNLOAD_URL}
        className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-signal px-4 text-sm font-medium text-bg"
      >
        <Download className="size-4" aria-hidden="true" />
        Télécharger Pingouille pour Windows
      </a>
      <p className="text-sm text-muted">
        Le fichier est aussi sur la{" "}
        <a className="text-signal underline" href="https://github.com/emmanuelbrossier/ping-tool/releases/latest">
          page des versions GitHub
        </a>
        .
      </p>
      <a href="/" className="text-sm text-muted underline">
        Retour au suivi
      </a>
    </main>
  );
}
