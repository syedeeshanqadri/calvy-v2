import { describe, it, expect } from "vitest";
import { browserLabel, fallbackDetail } from "@/lib/botCheck";
import { businessSiteUrl } from "@/lib/siteBase";

const UA = {
  chromeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  chromeAndroid: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  chromeIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  safariIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  edgeWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70",
  firefoxWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  samsung: "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
};

describe("browserLabel: family, major version and OS, never the full User-Agent", () => {
  it.each([
    [UA.chromeMac, "Chrome 131 on macOS"],
    [UA.chromeAndroid, "Chrome 131 on Android"],
    [UA.chromeIos, "Chrome 131 on iOS"],
    [UA.safariIos, "Safari 17 on iOS"],
    [UA.edgeWin, "Edge 131 on Windows"],
    [UA.firefoxWin, "Firefox 133 on Windows"],
    [UA.samsung, "Samsung Internet 26 on Android"],
    ["", "unknown browser on unknown OS"],
    [null, "unknown browser on unknown OS"],
  ])("%s -> %s", (ua, label) => expect(browserLabel(ua)).toBe(label));
});

describe("fallbackDetail: why a sign-up took the fallback path, kept on the lead and in the team email", () => {
  it("blocked script (ad-blocker / Brave Shields)", () => {
    expect(fallbackDetail({ reason: "script-failed" }, UA.chromeMac, true)).toBe("script-failed · Chrome 131 on macOS (Brave)");
  });
  it("script never arrived within the wait (slow network)", () => {
    expect(fallbackDetail({ reason: "not-loaded", waitedMs: 15000 }, UA.chromeAndroid)).toBe("not-loaded · waited 15000 ms · Chrome 131 on Android");
  });
  it("with a widget code, and with no client report at all", () => {
    expect(fallbackDetail({ reason: "widget-error", code: "110200" }, UA.safariIos)).toBe("widget-error · code 110200 · Safari 17 on iOS");
    expect(fallbackDetail(undefined, null)).toBe("no report · unknown browser on unknown OS");
  });
});

describe("businessSiteUrl: the one public address used in emails, QR codes and share links", () => {
  it("production: the subdomain", () => expect(businessSiteUrl("junaid", { NEXT_PUBLIC_ROOT_DOMAIN: "calvy.io" })).toBe("https://junaid.calvy.io"));
  it("staging: the path on the staging host (never https://slug.<staging host>)", () =>
    expect(businessSiteUrl("junaid", { NEXT_PUBLIC_ROOT_DOMAIN: "calvy-v2.vercel.app" })).toBe("https://calvy-v2.vercel.app/junaid"));
  it("localhost: plain http with the path", () => expect(businessSiteUrl("junaid", { NEXT_PUBLIC_ROOT_DOMAIN: "localhost:3000" })).toBe("http://localhost:3000/junaid"));
  it("unset: production default", () => expect(businessSiteUrl("junaid", {})).toBe("https://junaid.calvy.io"));
});
