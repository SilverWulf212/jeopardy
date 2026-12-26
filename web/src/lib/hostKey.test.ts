import { describe, expect, it, vi } from "vitest";
import { hostKeyPath, hostKeyUrl, hostRoundLabel } from "./hostKey";

describe("host key URL", () => {
  it("builds an encoded relative path", () => {
    expect(hostKeyPath("b1")).toBe("/?host=b1");
    expect(hostKeyPath("a b/c?d")).toBe("/?host=a%20b%2Fc%3Fd");
  });

  it("prefixes the current origin when available", () => {
    vi.stubGlobal("location", { origin: "https://jeopardy.example" });
    expect(hostKeyUrl("b1")).toBe("https://jeopardy.example/?host=b1");
    vi.unstubAllGlobals();
  });

  it("falls back to a relative path without a location", () => {
    vi.stubGlobal("location", undefined);
    vi.stubGlobal("window", undefined);
    expect(hostKeyUrl("b1")).toBe("/?host=b1");
    vi.unstubAllGlobals();
  });
});

describe("hostRoundLabel", () => {
  it("names each round", () => {
    expect(hostRoundLabel("jeopardy")).toBe("Jeopardy");
    expect(hostRoundLabel("double")).toBe("Double Jeopardy");
    expect(hostRoundLabel("final")).toBe("Final Jeopardy");
  });
});
