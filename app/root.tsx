import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import { useEffect } from "react";
import type { Route } from "./+types/root";
import Fathom from "~/components/Fathom";
import { followLink } from "~/lib/external-links";
import { DEFAULT_THEME, STORAGE_KEY } from "~/lib/useTheme";
import "./app.css";
// The house framework's CORE rules are scoped to :is(.reveal, .preview), so this
// import styles the document preview with the same composable grammar the slide
// deck iframe gets; its .reveal-only chrome rules simply never match in the app.
import "./styles/deck-base.css";

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  {
    rel: "preconnect",
    href: "https://fonts.gstatic.com",
    crossOrigin: "anonymous",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;700&display=swap",
  },
];

// The stored theme, else the default, before the page paints.
const themeScript = `(function(){var t=${JSON.stringify(DEFAULT_THEME)};try{t=localStorage.getItem(${JSON.stringify(STORAGE_KEY)})||t}catch(e){}document.documentElement.setAttribute('data-theme',t)})()`;

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme={DEFAULT_THEME}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <Meta />
        <Links />
      </head>
      <body>
        <Fathom />
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  // A link to another site, wherever a document draws one, opens in a new tab,
  // and a footnote's link goes to its note in the page.
  useEffect(() => {
    document.addEventListener("click", followLink);
    return () => document.removeEventListener("click", followLink);
  }, []);
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let status = 500;
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    status = error.status;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    stack = error.stack;
  }

  if (status === 404) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center">
        <p className="mb-1 text-6xl font-light tracking-tight text-ink">404</p>
        <p className="mb-6 text-muted">gmist not found</p>
        <Link to="/" className="font-bold text-ink underline">
          gmist home
        </Link>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center">
      <p className="mb-1 text-6xl font-light tracking-tight text-ink">{status}</p>
      <p className="mb-6 text-muted">Something went wrong</p>
      <Link to="/" className="font-bold text-ink underline">
        gmist home
      </Link>
      {stack && (
        <pre className="mt-8 max-w-2xl overflow-x-auto p-4 text-sm text-muted">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
