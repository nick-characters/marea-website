/**
 * Ad attribution passthrough to the sales portal (Residence Experience Viewer).
 *
 * Meta ads land here with UTM parameters and an fbclid. Visitors then leave for the portal on
 * another domain, so cookies don't follow them. To keep attribution, we:
 *  1. capture the incoming UTMs + fbclid on arrival (first touch, kept for the browser session),
 *  2. append them to every link to the portal, never overwriting a parameter already on the link,
 *  3. fire a Meta custom event, PortalClick, when a visitor clicks through.
 * The portal reads fbclid to rebuild _fbc and fires Lead after a successful registration.
 * No personal information is ever added to URLs or events.
 */
import { site } from "@/data/site";
import { trackGaEvent, trackMetaCustom } from "@/lib/analytics";

export const ATTRIBUTION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "fbclid",
] as const;

type Attribution = Partial<Record<(typeof ATTRIBUTION_KEYS)[number], string>>;

const STORAGE_KEY = "marea_attribution";
const PORTAL_HOST = new URL(site.customise.href).hostname;

/** In-memory copy: survives ClientRouter navigations even if sessionStorage is unavailable. */
let memory: Attribution | null = null;

/**
 * Hook for a consent mechanism. The site has no cookie banner (client decision, 15 Dec 2026),
 * so this always allows. If a banner is added, gate this on the visitor's choice.
 */
function hasConsent(): boolean {
  return true;
}

function read(): Attribution | null {
  if (memory) return memory;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) memory = JSON.parse(raw) as Attribution;
  } catch {
    /* storage blocked or corrupt: fall back to memory only */
  }
  return memory;
}

/** Store the landing URL's UTMs + fbclid, first touch only: later visits in the session don't overwrite. */
export function captureAttribution() {
  if (!hasConsent() || read()) return;
  const params = new URLSearchParams(location.search);
  const found: Attribution = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = params.get(key)?.trim();
    if (value) found[key] = value;
  }
  if (Object.keys(found).length === 0) return;
  memory = found;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(found));
  } catch {
    /* ignore */
  }
}

function portalUrl(link: HTMLAnchorElement): URL | null {
  try {
    const url = new URL(link.href);
    return url.hostname === PORTAL_HOST ? url : null;
  } catch {
    return null;
  }
}

/** Append stored parameters to a portal link, leaving any parameter already on it untouched. */
function decorate(link: HTMLAnchorElement) {
  const url = portalUrl(link);
  const attribution = read();
  if (!url || !attribution) return;
  let changed = false;
  for (const key of ATTRIBUTION_KEYS) {
    const value = attribution[key];
    if (value && !url.searchParams.has(key)) {
      url.searchParams.set(key, value);
      changed = true;
    }
  }
  if (changed) link.href = url.href;
}

/** Decorate every portal link on the page (hero, menu, split CTAs, customise section). */
export function decoratePortalLinks() {
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href]")) decorate(link);
}

function onPortalClick(event: MouseEvent) {
  // Left click (incl. keyboard Enter) or middle click (new tab). Right-click "open in new tab"
  // can't be tracked, but the link is already decorated so attribution still carries over.
  if (event.type === "auxclick" && event.button !== 1) return;
  const link = (event.target as Element | null)?.closest?.("a[href]");
  if (!(link instanceof HTMLAnchorElement) || !portalUrl(link)) return;
  decorate(link); // belt and braces, in case the link was added after page load
  const ctaText =
    (link.textContent ?? "").replace(/\s+/g, " ").trim() || link.getAttribute("aria-label") || "";
  const sameTabClick =
    event.type === "click" &&
    event.button === 0 &&
    !event.defaultPrevented &&
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) &&
    (link.target === "" || link.target === "_self");
  // Which button: every portal CTA shares one label, so each carries data-cta-location (hero, menu, ...).
  const ctaLocation = link.closest<HTMLElement>("[data-cta-location]")?.dataset.ctaLocation ?? "other";
  trackMetaCustom("PortalClick", {
    content_name: "Marea",
    destination: "sales_portal",
    cta_text: ctaText,
    cta_location: ctaLocation,
  });
  // GA4's automatic outbound-click tracking misses these links (we hold the navigation), so send our own.
  // link_url drops the query string: GA4 caps parameter values at 100 characters.
  const portal = portalUrl(link);
  trackGaEvent("portal_click", {
    destination: "sales_portal",
    cta_text: ctaText,
    cta_location: ctaLocation,
    link_url: portal ? `${portal.origin}${portal.pathname}` : "",
    transport_type: "beacon",
  });
  // Meta sends small events as an image request, which leaving the page can cancel. For same-tab
  // clicks, hold the navigation until the request completes (capped at MAX_WAIT_MS).
  if (sameTabClick && window.fbq) {
    event.preventDefault();
    navigateAfterEvent(link.href, "PortalClick");
  }
}

const MAX_WAIT_MS = 400;
function navigateAfterEvent(href: string, eventName: string) {
  let done = false;
  let observer: PerformanceObserver | null = null;
  const go = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    location.href = href;
  };
  try {
    observer = new PerformanceObserver((list) => {
      if (
        list
          .getEntries()
          .some((e) => e.name.includes("facebook.com/tr") && e.name.includes(`ev=${eventName}`))
      )
        go();
    });
    observer.observe({ type: "resource" });
  } catch {
    /* no PerformanceObserver: the timeout still navigates */
  }
  setTimeout(go, MAX_WAIT_MS);
}

let listening = false;
/** Attach the click listener once (the layout script runs once across ClientRouter navigations). */
export function listenForPortalClicks() {
  if (listening) return;
  listening = true;
  document.addEventListener("click", onPortalClick, true);
  document.addEventListener("auxclick", onPortalClick, true);
}
