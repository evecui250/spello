import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.spelloapp.app',
  appName: 'Spello',
  // webDir is required by the CLI (used for `cap sync`'s local-asset
  // copy step) but is otherwise unused at runtime here -- server.url
  // below makes the native shell load the live GitHub Pages site
  // directly, the same page every other user already gets, rather than
  // bundling a frozen local snapshot. That's a deliberate choice, not a
  // placeholder: it means a web deploy updates what TestFlight testers
  // see immediately, with no new native build/upload needed, matching
  // how often this app ships changes -- a new TestFlight build is only
  // needed for changes to the native shell itself (icon, permissions,
  // this config), not for ordinary app changes.
  server: {
    url: 'https://evecui250.github.io/spello/',
    cleartext: false,
    // Every page on this host is the app. Without this, Capacitor only
    // keeps URLs that start with `url` above verbatim — so a full page
    // load of ".../spello" (no trailing slash, which Next.js uses for Home
    // when it recovers from a just-deployed version) was handed to Safari.
    // spelloapp.com too, so the site can move to its own domain (planned
    // before App Store launch) without this build handing it to Safari.
    allowNavigation: ['evecui250.github.io', 'spelloapp.com', 'www.spelloapp.com'],
  },
  ios: {
    // Edge to edge: the WebView fills the whole screen, under the status
    // bar and home indicator, and the page itself keeps content clear of
    // them with env(safe-area-inset-*) padding (layout.tsx's main/NavBar,
    // with viewport-fit=cover). This replaced 'automatic', which kept the
    // status-bar strip OUTSIDE the page — a separate black (or white, once
    // scrolled) band instead of the app's own background. Verified in the
    // iOS simulator that env(safe-area-inset-top) is reported correctly
    // with 'never' (it was 'automatic' that zeroed it, by already
    // insetting the content itself).
    contentInset: 'never',
    // Shown for the instant before the page paints (Forest's top color).
    backgroundColor: '#0f3d3a',
    // Lets the page tell which native shell it runs in (the page itself is
    // always the live site). "mic" = this build has the microphone
    // permission text — without it iOS kills the app the moment the page
    // asks for the mic, so VoiceInputButton hides in older builds.
    // "camera" = it has the camera permission text, for the Photo page's
    // "Take Photo" (NavBar hides the Photo tab in older builds).
    appendUserAgent: 'SpelloApp/mic SpelloApp/camera',
  },
  plugins: {
    // The page sets light/dark status-bar text per theme (AppBackground).
    StatusBar: { overlaysWebView: true, style: 'DARK' },
  },
};

export default config;
