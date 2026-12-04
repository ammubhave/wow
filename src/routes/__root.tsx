import notoSansLatin from "@fontsource-variable/noto-sans/files/noto-sans-latin-wght-normal.woff2?url";
import {RouterProvider} from "@heroui/react";
import {TanStackDevtools} from "@tanstack/react-devtools";
import type {QueryClient} from "@tanstack/react-query";
import {ReactQueryDevtoolsPanel} from "@tanstack/react-query-devtools";
import {
  createRootRouteWithContext,
  HeadContent,
  type NavigateOptions,
  Scripts,
  type ToOptions,
  useRouter,
} from "@tanstack/react-router";
import {TanStackRouterDevtoolsPanel} from "@tanstack/react-router-devtools";
import {LucideProvider} from "lucide-react";
import {PostHogProvider} from "posthog-js/react";
import {I18nProvider} from "react-aria-components";
import {Toaster} from "sonner";
import {IntlProvider} from "use-intl";

import {ImpersonationBanner} from "@/components/impersonation-banner";
import {PostHogIdentity} from "@/components/posthog-identity";
import {ThemeProvider, useTheme} from "@/components/theme-provider";
import {useServiceWorker} from "@/features/notifications/push";
import {useAnchorPreload} from "@/hooks/use-anchor-preload";
import {captureJoinPassword} from "@/lib/join-password";
import {m} from "@/paraglide/messages";
import {getLocale, getTextDirection} from "@/paraglide/runtime";

import appCss from "../styles.css?url";

/**
 * Dates and times show in this browser's time zone. Said explicitly: without it, use-intl reports
 * an error for every date it formats (and the error tracker gets each one).
 */
const TIME_ZONE =
  typeof Intl === "undefined" ? "UTC" : Intl.DateTimeFormat().resolvedOptions().timeZone;

// Before anything reads the address (analytics, the sign-in redirect): a join link's password.
captureJoinPassword();

// The page shell is prerendered once (SPA mode), in the base language: <html lang dir> come from
// it as they were, and hydration leaves them be (suppressHydrationWarning). Set them here, in this
// browser's language, before anything renders, so right-to-left pages lay out right to left.
if (typeof document !== "undefined") {
  document.documentElement.lang = getLocale();
  document.documentElement.dir = getTextDirection();
}

declare module "react-aria-components" {
  interface RouterConfig {
    href: string;
    routerOptions: Omit<NavigateOptions, keyof ToOptions>;
  }
}

export const Route = createRootRouteWithContext<{queryClient: QueryClient}>()({
  head: () => ({
    meta: [
      {charSet: "utf-8"},
      {name: "viewport", content: "width=device-width, initial-scale=1"},
      {title: "WOW"},
      // Link previews (Slack, Discord, iMessage…). They read the static app shell, which only has
      // the root route's tags, so these are site-wide. The image is brand/social/og-image.png.
      // No og:url on purpose: in a shared shell it would have to be the homepage, and Facebook and
      // LinkedIn would then open the homepage for every shared link, invitations included.
      {property: "og:site_name", content: "WOW"},
      {property: "og:logo", content: "https://www.wafflehaus.io/icon-512.png"},
      {property: "og:title", content: "WOW · Wafflehaüs Organized Workspaces"},
      {property: "og:description", content: m.pub_root_og_description()},
      {property: "og:type", content: "website"},
      {property: "og:image", content: "https://www.wafflehaus.io/og-image.png"},
      {property: "og:image:width", content: "1200"},
      {property: "og:image:height", content: "630"},
      {property: "og:image:alt", content: m.pub_root_og_image_alt()},
      {name: "twitter:card", content: "summary_large_image"},
    ],
    links: [
      {rel: "stylesheet", href: appCss},
      // The app's font (latin, which nearly every page needs), fetched alongside the stylesheet
      // rather than once it has been parsed, so it's usually there for the first paint instead of
      // swapping in after it.
      {
        rel: "preload",
        href: notoSansLatin,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      // Icons from brand/icons. /favicon.ico stays as the fallback (the headers also show it as the logo).
      {rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32.png"},
      {rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16.png"},
      {rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png"},
      {rel: "manifest", href: "/site.webmanifest"},
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css?family=Cookie|Inconsolata|Noto+Sans:400,700&amp;subset=cyrillic,cyrillic-ext,devanagari,greek,greek-ext,latin-ext,vietnamese",
      },
    ],
  }),
  shellComponent: RootDocument,
});

function RootDocument({children}: {children: React.ReactNode}) {
  const router = useRouter();
  useAnchorPreload();
  useServiceWorker(path => router.history.push(path));
  return (
    <html lang={getLocale()} dir={getTextDirection()} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {/* Lucide defaults to 24px icons; HeroUI only sizes icons inside some components (e.g. small buttons), so default every icon to 16px. */}
        <LucideProvider size={16}>
          {/* React Aria (under HeroUI) takes its reading direction from here, not from <html dir>:
              without it, popovers, menus and arrow keys follow the browser's language. */}
          <I18nProvider locale={getLocale()}>
            <ThemeProvider defaultTheme="system" storageKey="ui-theme">
              <PostHogProvider
                apiKey={import.meta.env.VITE_PUBLIC_POSTHOG_KEY}
                options={{
                  // PostHog's managed reverse proxy: a CNAME on our domain, past ad blockers, without
                  // running the Worker for every event. (The server still sends to PostHog directly.)
                  api_host: "https://e.wafflehaus.io",
                  ui_host: "https://us.posthog.com",
                  defaults: "2025-05-24",
                  // Dev would otherwise send to the production project (the server skips dev too). To
                  // watch events while developing, run posthog.opt_in_capturing() in the console.
                  opt_out_capturing_by_default: import.meta.env.MODE === "development",
                  capture_exceptions: import.meta.env.MODE !== "development",
                  // Session replay (on in the PostHog project). Nothing is masked except passwords, which
                  // are always masked. Dev sessions aren't recorded.
                  session_recording: {
                    maskAllInputs: false,
                    // The built-in sheet and the whiteboard draw on canvases, which replays otherwise
                    // show blank. Kept light, as it's encoded on the player's device: a couple of
                    // frames a second, at reduced quality and resolution.
                    captureCanvas: {recordCanvas: true, canvasFps: 2, canvasQuality: "0.4"},
                    canvasCapture: {
                      resolutionScale: 0.6,
                      // Decorative canvases (the animated background) aren't recorded at all.
                      maskRegionsFn: canvas => (canvas.closest("[data-replay-skip]") ? null : []),
                    },
                  },
                  disable_session_recording: import.meta.env.MODE === "development",
                  debug: import.meta.env.MODE === "development",
                }}>
                <PostHogIdentity />
                <ImpersonationBanner />
                <RouterProvider navigate={(to, options) => router.navigate({...options, to})}>
                  <IntlProvider locale={getLocale()} timeZone={TIME_ZONE}>
                    {children}
                  </IntlProvider>
                </RouterProvider>
              </PostHogProvider>
              <ThemedToaster />
            </ThemeProvider>
          </I18nProvider>
          <TanStackDevtools
            config={{position: "bottom-right"}}
            plugins={[
              {name: "TanStack Query", render: <ReactQueryDevtoolsPanel />},
              {name: "Tanstack Router", render: <TanStackRouterDevtoolsPanel />},
            ]}
          />
          <Scripts />
        </LucideProvider>
      </body>
    </html>
  );
}

function ThemedToaster() {
  const {theme} = useTheme();
  return (
    <Toaster
      theme={theme}
      dir={getTextDirection()}
      // The corner across from where reading starts, in either direction.
      position={getTextDirection() === "rtl" ? "bottom-left" : "bottom-right"}
      expand
      closeButton
      swipeDirections={[]}
      // The theme's surfaces, square corners and status colors (sonner's richColors brings its own).
      toastOptions={{
        classNames: {
          toast: "!bg-overlay !text-foreground !border-separator !rounded-none !shadow-overlay",
          description: "!text-muted",
          closeButton: "!bg-overlay !border-separator !text-muted",
          success: "[&_[data-icon]]:!text-success",
          error: "[&_[data-icon]]:!text-danger",
          warning: "[&_[data-icon]]:!text-warning",
          info: "[&_[data-icon]]:!text-accent",
        },
      }}
    />
  );
}
