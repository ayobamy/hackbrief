import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getDatabase } from "@/lib/db";
import { PAGE_SIZE } from "@/lib/events/listing";
import { listUpcomingEvents, type EventListing } from "@/lib/events/query";

import { DELETE, GET, POST } from "./route";

vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: vi.fn() }));
vi.mock("@/lib/events/query", () => ({ findEvent: vi.fn(), listUpcomingEvents: vi.fn() }));

const LOCAL = "http://127.0.0.1:3100";
const PREVIEW = "https://hackbrief-fixture-preview.vercel.app";
const PREVIEW_HOST = new URL(PREVIEW).host;
const TODAY = "2026-12-08";

function listRequest(host: string, origin?: string): Request {
  return new Request(`${LOCAL}/api/mcp`, {
    method: "POST",
    headers: {
      host,
      ...(origin === undefined ? {} : { origin }),
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

function enableLocal() {
  vi.stubEnv("HACKBRIEF_MCP_PILOT", "1");
  vi.stubEnv("HACKBRIEF_MCP_ORIGIN", LOCAL);
}

function enablePreview() {
  vi.stubEnv("HACKBRIEF_MCP_PILOT", "1");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_TARGET_ENV", "preview");
  vi.stubEnv("VERCEL_URL", PREVIEW_HOST);
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "hackbrief.example");
}

async function connect() {
  const url = new URL("/api/mcp", LOCAL);
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("host", url.host);
      const request = new Request(input, { ...init, headers });
      return request.method === "GET" ? GET(request) : POST(request);
    },
  });
  const client = new Client({ name: "hackbrief-test", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

beforeEach(() => {
  for (const name of [
    "HACKBRIEF_MCP_PILOT",
    "HACKBRIEF_MCP_ORIGIN",
    "VERCEL",
    "VERCEL_ENV",
    "VERCEL_TARGET_ENV",
    "VERCEL_URL",
    "VERCEL_PROJECT_PRODUCTION_URL",
  ]) {
    vi.stubEnv(name, undefined);
  }
  vi.setSystemTime(new Date(`${TODAY}T23:59:00Z`));
  vi.mocked(listUpcomingEvents).mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("MCP pilot access", () => {
  it("returns 404 by default for the MCP methods", async () => {
    const host = new URL(LOCAL).host;
    vi.stubEnv("HACKBRIEF_MCP_ORIGIN", LOCAL);
    const responses = await Promise.all([
      POST(listRequest(host)),
      GET(new Request(`${LOCAL}/api/mcp`, { headers: { host } })),
      DELETE(new Request(`${LOCAL}/api/mcp`, { method: "DELETE", headers: { host } })),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.headers.get("allow")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(getDatabase).not.toHaveBeenCalled();
  });

  it.each([
    "production",
    "development",
    "staging",
  ])("stays off on the Vercel %s target with the flag set", async (target) => {
    enablePreview();
    vi.stubEnv("HACKBRIEF_MCP_ORIGIN", PREVIEW);
    vi.stubEnv("VERCEL_TARGET_ENV", target);
    if (target === "production") vi.stubEnv("VERCEL_ENV", "production");
    expect((await POST(listRequest(PREVIEW_HOST))).status).toBe(404);
    expect(getDatabase).not.toHaveBeenCalled();
  });

  it("uses the Preview deployment URL and accepts a configured Preview alias", async () => {
    enablePreview();

    const response = await POST(listRequest(PREVIEW_HOST, PREVIEW));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("mcp-session-id")).toBeNull();
    expect((await POST(listRequest(PREVIEW_HOST, "https://foreign.example"))).status).toBe(403);

    vi.stubEnv("HACKBRIEF_MCP_ORIGIN", "https://preview.hackbrief.example");
    expect((await POST(listRequest(PREVIEW_HOST))).status).toBe(404);
    expect((await POST(listRequest("preview.hackbrief.example"))).status).toBe(200);

    vi.stubEnv("HACKBRIEF_MCP_ORIGIN", "https://hackbrief.example");
    expect((await POST(listRequest("hackbrief.example"))).status).toBe(404);
    expect(getDatabase).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    "http://localhost:3100/path",
    "http://user@localhost:3100",
    "http://localhost:3100?query=1",
    "http://example.test:3100",
    "https://127.0.0.1:3100",
    "not-an-origin",
  ])("stays off with invalid local pilot origin %s", async (origin) => {
    enableLocal();
    vi.stubEnv("HACKBRIEF_MCP_ORIGIN", origin);
    const host = URL.parse(origin ?? "")?.host ?? new URL(LOCAL).host;
    expect((await POST(listRequest(host))).status).toBe(404);
    expect(getDatabase).not.toHaveBeenCalled();
  });

  it("requires the configured local Host and validates every supplied Origin", async () => {
    enableLocal();
    const host = new URL(LOCAL).host;
    expect((await POST(listRequest(host))).status).toBe(200);
    expect((await POST(listRequest(host, LOCAL))).status).toBe(200);
    expect((await POST(listRequest("localhost:3100", LOCAL))).status).toBe(404);
    expect((await POST(listRequest("127.0.0.1:3101", LOCAL))).status).toBe(404);
    expect((await POST(listRequest("", LOCAL))).status).toBe(404);
    expect((await POST(listRequest(host, "null"))).status).toBe(403);
    expect((await POST(listRequest(host, "http://localhost:3100"))).status).toBe(403);

    const events = await GET(new Request(`${LOCAL}/api/mcp`, { headers: { host } }));
    const endSession = await DELETE(new Request(`${LOCAL}/api/mcp`, { method: "DELETE", headers: { host } }));
    expect(events.status).toBe(405);
    expect(events.headers.get("allow")).toBe("POST");
    expect(endSession.status).toBe(405);
    expect(getDatabase).not.toHaveBeenCalled();
  });
});

const openAgenda = {
  slug: "openagenda",
  name: "OpenAgenda",
  attribution: "OpenAgenda (Licence Ouverte 2.0)",
  url: "https://example.test/agenda",
  credit: {
    name: "Fixture University",
    // A source can name a licensor without providing a separate link for it.
    url: null,
    updatedOn: "2026-12-06",
  },
};
const hackClub = {
  slug: "hackclub",
  name: "Hack Club",
  attribution: "Hack Club Hackathons",
  url: "https://example.test/club",
  credit: null,
};

function event(overrides: Partial<EventListing> = {}): EventListing {
  return {
    id: "fixture",
    name: "Fixture Hack",
    url: "https://example.test/event",
    organiser: null,
    format: "online",
    city: null,
    country: null,
    startsOn: "2026-12-09",
    endsOn: "2026-12-10",
    prizeText: null,
    briefReady: false,
    sources: [openAgenda],
    ...overrides,
  };
}

describe("list_hackathons", () => {
  beforeEach(enableLocal);

  it("publishes one read-only tool with the supported filters", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      expect(tools).toMatchObject([{
        name: "list_hackathons",
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            format: { enum: ["online", "in_person", "hybrid"] },
            source: { enum: ["hackclub", "hackster", "hackhq", "openagenda"] },
            page: { type: "integer", minimum: 1, maximum: 9999 },
          },
        },
        outputSchema: { type: "object" },
      }]);
      expect(getDatabase).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("filters and pages the shared list and returns only the public fields in both result forms", async () => {
    vi.mocked(listUpcomingEvents).mockResolvedValue([
      ...Array.from({ length: PAGE_SIZE }, (_, index) => event({ id: String(index) })),
      event({ id: "different-format", format: "hybrid" }),
      event({ id: "different-source", sources: [hackClub] }),
      event({ id: "undated", startsOn: null, sources: [hackClub, openAgenda] }),
    ]);
    const client = await connect();
    try {
      const result = await client.callTool({
        name: "list_hackathons",
        arguments: { format: "online", source: "openagenda", page: 9999 },
      });
      const expected = {
        page: 2,
        pageCount: 2,
        total: PAGE_SIZE + 1,
        events: [{
          id: "undated",
          name: "Fixture Hack",
          startsOn: null,
          endsOn: "2026-12-10",
          detailsPath: "/events/undated",
          sources: [
            { slug: "hackclub", attribution: hackClub.attribution, url: hackClub.url, credit: null },
            { slug: "openagenda", attribution: openAgenda.attribution, url: openAgenda.url, credit: openAgenda.credit },
          ],
        }],
      };

      expect(result.structuredContent).toEqual(expected);
      expect(result.content).toEqual([{ type: "text", text: JSON.stringify(expected) }]);
      expect(getDatabase).toHaveBeenCalledTimes(1);
      expect(listUpcomingEvents).toHaveBeenCalledExactlyOnceWith(undefined, { format: null, source: null }, TODAY);
    } finally {
      await client.close();
    }
  });

  it("accepts omitted arguments and returns a successful empty page", async () => {
    const client = await connect();
    try {
      const result = await client.callTool({ name: "list_hackathons" });
      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toEqual({ page: 1, pageCount: 1, total: 0, events: [] });
    } finally {
      await client.close();
    }
  });

  it("rejects unknown filters, invalid pages and extra fields before reading events", async () => {
    const client = await connect();
    try {
      for (const args of [
        { format: "unknown" },
        { source: "unknown" },
        { page: 0 },
        { page: 1.5 },
        { page: 10000 },
        { page: "2" },
        { all: true },
      ]) {
        const result = await client.callTool({ name: "list_hackathons", arguments: args });
        expect(result).toMatchObject({
          isError: true,
          content: [{ type: "text", text: expect.stringContaining("Invalid arguments for tool list_hackathons") }],
        });
      }
      expect(getDatabase).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("reports an unavailable list without returning the database error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(listUpcomingEvents).mockRejectedValue(new Error("Fixture database failed"));
    const client = await connect();
    try {
      const result = await client.callTool({ name: "list_hackathons" });
      expect(result).toEqual({
        isError: true,
        content: [{ type: "text", text: "The public event list is temporarily unavailable." }],
      });
      expect(logged).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
    }
  });
});
