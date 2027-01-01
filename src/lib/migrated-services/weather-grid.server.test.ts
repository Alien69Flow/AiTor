import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("weather-grid cache", () => {
  beforeEach(() => {
    process.env["OPENWEATHER_API_KEY"] = "test-key";
    vi.resetModules();
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((cb: (...args: unknown[]) => void) => {
      cb();
      return 0;
    }) as typeof setTimeout);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete process.env["OPENWEATHER_API_KEY"];
  });

  it("no cachea una rejilla vacía y se recupera en la siguiente petición", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => fail
      ? new Response("quota", { status: 429 })
      : Response.json({ main: { temp: 20, humidity: 40, pressure: 1010 }, clouds: { all: 5 }, wind: { speed: 2, deg: 90 }, weather: [{ main: "Clear", description: "clear", icon: "01d" }], visibility: 10000, name: "Zaragoza" })));
    const handler = (await import("./weather-grid.server")).default;
    const request = () => new Request("https://aitor.alienflow.space/weather-grid", {
      method: "POST",
      headers: { Origin: "https://aitor.alienflow.space", "Content-Type": "application/json" },
      body: JSON.stringify({ lat: 41.6, lon: -0.9 }),
    });

    const empty = await handler(request());
    expect((await empty.json()).grid).toEqual([]);
    expect(empty.headers.get("Cache-Control")).toBe("no-store");

    fail = false;
    const recovered = await handler(request());
    expect((await recovered.json()).grid).toHaveLength(49);
    expect(recovered.headers.get("Cache-Control")).toContain("max-age=600");
  });
});
