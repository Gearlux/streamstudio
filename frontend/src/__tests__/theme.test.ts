import { describe, expect, it } from "vitest";
import { hostTheme, keptChoice, THEME_KEY, themeInForce } from "../theme";

/** A window as `hostTheme` reads it: framed or not, and the theme its parent page says. */
function framed(theme: string | undefined, readable = true): Window {
  const parent = {
    get document() {
      if (!readable) throw new DOMException("Blocked a frame with origin", "SecurityError");
      return { documentElement: { dataset: theme === undefined ? {} : { theme } } };
    },
  };
  return { frameElement: {}, parent } as unknown as Window;
}

describe("the host's theme", () => {
  it("is the framing page's when it says light or dark", () => {
    expect(hostTheme(framed("light"))).toBe("light");
    expect(hostTheme(framed("dark"))).toBe("dark");
  });

  it("is none on a page of its own, under a host without a theme, or another origin's", () => {
    expect(hostTheme({ frameElement: null } as unknown as Window)).toBeNull();
    expect(hostTheme(framed(undefined))).toBeNull();
    expect(hostTheme(framed("sepia"))).toBeNull();
    expect(hostTheme(framed("light", false))).toBeNull();
  });
});

describe("the kept choice", () => {
  const holding = (value: string | null) => ({ getItem: (key: string) => (key === THEME_KEY ? value : null) });

  it("is what the browser keeps, auto when nothing or nothing it knows", () => {
    expect(keptChoice(holding("light"))).toBe("light");
    expect(keptChoice(holding("dark"))).toBe("dark");
    expect(keptChoice(holding(null))).toBe("auto");
    expect(keptChoice(holding("blue"))).toBe("auto");
    expect(keptChoice(null)).toBe("auto");
  });

  it("is auto when the storage refuses to be read", () => {
    expect(keptChoice({ getItem: () => { throw new Error("blocked"); } })).toBe("auto");
  });
});

describe("the theme in force", () => {
  it("is the host's whatever was chosen", () => {
    expect(themeInForce("light", "dark", false)).toBe("light");
    expect(themeInForce("dark", "light", true)).toBe("dark");
  });

  it("is the choice, auto meaning the browser's own", () => {
    expect(themeInForce(null, "light", false)).toBe("light");
    expect(themeInForce(null, "dark", true)).toBe("dark");
    expect(themeInForce(null, "auto", true)).toBe("light");
    expect(themeInForce(null, "auto", false)).toBe("dark");
  });
});
