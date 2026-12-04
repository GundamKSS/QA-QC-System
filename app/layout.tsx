import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import { palette } from "@/lib/config/experience";
import { DisplayModeProvider } from "@/components/display-mode/DisplayModeProvider";
import "./globals.css";

const plexThai = localFont({
  src: [
    { path: "./fonts/ibm-plex-sans-thai-looped-300.woff2", weight: "300", style: "normal" },
    { path: "./fonts/ibm-plex-sans-thai-looped-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-sans-thai-looped-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-sans-thai-looped-600.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-plex-thai",
  display: "swap",
});

const sarabun = localFont({
  src: [
    { path: "./fonts/sarabun-300.woff2", weight: "300", style: "normal" },
    { path: "./fonts/sarabun-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/sarabun-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/sarabun-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/sarabun-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-sarabun",
  display: "swap",
  // Used only in report documents and print views; skip eager preload on other pages.
  preload: false,
});

const plexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
  // Avoid fitting monospace fallback metrics to proportional Arial.
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: { default: "QA & QC System", template: "%s · QA & QC System" },
  description: "ระบบตรวจรับคุณภาพปั๊มลม ธีรวัฒน์ × PUMA",
  applicationName: "QA & QC System",
  // iPhone has no install prompt; "Add to Home Screen" reads these (the icon comes from app/apple-icon.png).
  appleWebApp: { capable: true, title: "QA & QC System", statusBarStyle: "black-translucent" },
  // Internal system: keep it out of search engines (docs/07 §9).
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: palette.carbon900,
  colorScheme: "dark",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="th" className={`${plexThai.variable} ${sarabun.variable} ${plexMono.variable}`}>
      <head>
        {process.env.NODE_ENV === "development" && (
        <Script
          id="turbopack-hmr-loop-guard"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                if (typeof window === 'undefined') return;
                try {
                  var THROTTLE_MS = 10000;
                  var KEY = '__qcheck_turbopack_reload__';
                  
                  function shouldThrottle() {
                    var now = Date.now();
                    var last = parseInt(sessionStorage.getItem(KEY) || '0', 10);
                    if (now - last < THROTTLE_MS) {
                      return true;
                    }
                    sessionStorage.setItem(KEY, String(now));
                    return false;
                  }

                  function wrapCallback(chunkPath, callback) {
                    if (typeof callback !== 'function') return callback;
                    return function(update) {
                      if (update && (update.type === 'restart' || update.type === 'notFound')) {
                        if (shouldThrottle()) {
                          console.warn('[Turbopack HMR Loop Guard] Blocked rapid ' + update.type + ' reload for chunk:', chunkPath);
                          return;
                        }
                        console.warn('[Turbopack HMR Loop Guard] Permitted restart for chunk:', chunkPath);
                      }
                      return callback.apply(this, arguments);
                    };
                  }

                  var realListeners = [];
                  var origPush = realListeners.push;
                  realListeners.push = function() {
                    for (var i = 0; i < arguments.length; i++) {
                      var item = arguments[i];
                      if (Array.isArray(item) && typeof item[1] === 'function') {
                        origPush.call(this, [item[0], wrapCallback(item[0], item[1])]);
                      } else {
                        origPush.call(this, item);
                      }
                    }
                    return this.length;
                  };

                  var currentStorage = realListeners;

                  Object.defineProperty(globalThis, "TURBOPACK_CHUNK_UPDATE_LISTENERS", {
                    configurable: true,
                    enumerable: true,
                    get: function() {
                      return currentStorage;
                    },
                    set: function(val) {
                      if (val && typeof val.push === 'function') {
                        var valPush = val.push;
                        val.push = function(entry) {
                          if (Array.isArray(entry) && typeof entry[1] === 'function') {
                            return valPush.call(this, [entry[0], wrapCallback(entry[0], entry[1])]);
                          }
                          return valPush.apply(this, arguments);
                        };
                      }
                      currentStorage = val;
                    }
                  });
                } catch (e) {
                  console.error('[Turbopack HMR Loop Guard Init Error]', e);
                }
              })();
            `,
          }}
        />
        )}
      </head>
      <body>
        <DisplayModeProvider>{children}</DisplayModeProvider>
      </body>
    </html>
  );
}
