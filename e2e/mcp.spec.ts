import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";

import { creditText } from "../src/lib/events/format";
import type { ListingSource } from "../src/lib/events/query";

const TOOL = "list_hackathons";

interface ToolEvent {
  id: string;
  name: string;
  detailsPath: string;
  sources: Pick<ListingSource, "attribution" | "url" | "credit">[];
}

const cases = [
  {
    name: "default page",
    args: {},
    pagination: { page: 1, pageCount: 3, total: 26 },
    summary: "Showing 1–12 of 26 hackathons · Page 1 of 3",
    count: 12,
  },
  {
    name: "second page",
    args: { page: 2 },
    pagination: { page: 2, pageCount: 3, total: 26 },
    summary: "Showing 13–24 of 26 hackathons · Page 2 of 3",
    count: 12,
  },
  {
    name: "combined format and source filters with an out-of-range page",
    args: { format: "online", source: "openagenda", page: 20 },
    pagination: { page: 1, pageCount: 1, total: 2 },
    summary: "2 hackathons",
    count: 2,
  },
];

test("an MCP client discovers the read-only list and gets the same hackathons and credits as Events", async ({ baseURL, page }) => {
  const client = new Client({ name: "hackbrief-e2e", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL));

  try {
    await client.connect(transport);
    expect(transport.sessionId).toBeUndefined();
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual([TOOL]);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);

    for (const { name, args, pagination, summary, count } of cases) {
      await test.step(name, async () => {
        const query = new URLSearchParams(Object.entries(args).map(([key, value]) => [key, String(value)]));
        await page.goto(`/events${query.size ? `?${query}` : ""}`);
        await expect(page.locator("#results")).toHaveText(summary);
        // The summary can arrive in a hidden streamed fragment before the cards are visible.
        const cards = page.getByRole("main").getByRole("article");
        await expect(cards).toHaveCount(count);

        const result = await client.callTool({ name: TOOL, arguments: args });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toMatchObject(pagination);
        const { events } = result.structuredContent as { events: ToolEvent[] };

        // Read the event IDs and credits from the rendered links, in display order.
        const publicEvents = await cards.evaluateAll((articles) => articles.map((article) => {
          const detailsPath = article.querySelector('a[href^="/events/"]')?.getAttribute("href");
          const credits = Array.from(article.querySelectorAll("p")).find(({ textContent }) => textContent?.startsWith("Listed by "));
          return {
            id: detailsPath?.slice("/events/".length),
            name: article.querySelector("h3")?.textContent?.trim(),
            detailsPath,
            creditLine: credits?.textContent?.trim(),
            creditLinks: Array.from(credits?.querySelectorAll("a") ?? [], (link) => ({
              name: link.textContent?.trim(),
              url: link.getAttribute("href"),
            })),
          };
        }));
        expect(events.map(({ id, name, detailsPath, sources }) => ({
          id,
          name,
          detailsPath,
          creditLine: `Listed by ${sources.map(creditText).join(", ")}`,
          creditLinks: sources.flatMap(({ credit, attribution, url }) => [
            ...(credit?.url ? [{ name: credit.name, url: credit.url }] : []),
            { name: attribution, url },
          ]),
        }))).toEqual(publicEvents);
      });
    }

    await test.step("invalid tool arguments", async () => {
      for (const args of [{ page: 0 }, { source: "unknown" }, { format: "onsite" }]) {
        const result = await client.callTool({ name: TOOL, arguments: args });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toBeUndefined();
      }
    });
  } finally {
    await client.close();
  }
});
