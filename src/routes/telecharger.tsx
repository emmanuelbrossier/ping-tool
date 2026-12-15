import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";

export const DOWNLOAD_URL =
  "https://github.com/emmanuelbrossier/ping-tool/releases/latest/download/Tracegrid-1.0.0-win.zip";

export const Route = createFileRoute("/telecharger")({ component: DownloadPage });

function DownloadPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 p-6">
      <div>
        <p className="font-mono text-xs tracking-widest text-signal uppercase">Tracegrid</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Programme Windows</h1>
        <p className="mt-2 text-sm text-muted">
          Décompressez l’archive et lancez <span className="font-mono text-fg">Tracegrid.exe</span>. Gardez les
          fichiers du dossier ensemble. Les mesures partent du PC, avec ping et tracert.
        </p>
      </div>
      <a
        href={DOWNLOAD_URL}
        className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-signal px-4 text-sm font-medium text-bg"
      >
        <Download className="size-4" aria-hidden="true" />
        Télécharger Tracegrid pour Windows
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
