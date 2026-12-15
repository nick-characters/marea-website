declare global {
  interface Window {
    dataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
  }
}

/** GA4 page_view for ClientRouter navigations (initial view is sent by the config call). */
export function trackPageView() {
  window.gtag?.("event", "page_view", { page_location: location.href, page_title: document.title });
}

export function trackLead(params: Record<string, string>) {
  window.gtag?.("event", "generate_lead", { ...params, form_name: "brochure" });
}

/**
 * Meta PageView. The base code in BaseLayout only runs `init` (no PageView, and the pixel's own
 * history tracking is off), so this is the single source: call it once per astro:page-load,
 * which covers the first load and every ClientRouter navigation.
 */
export function trackMetaPageView() {
  window.fbq?.("track", "PageView");
}

/** Meta custom event. Never pass personal information. Lead is fired by the portal, not here. */
export function trackMetaCustom(name: string, params: Record<string, string>) {
  window.fbq?.("trackCustom", name, params);
}
