import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { getEventPage } from "@/app/events/data";
import { FORMAT_LABELS } from "@/lib/events/filters";
import { MAX_PAGE_NUMBER, PAGE_SIZE } from "@/lib/events/listing";
import { SOURCES } from "@/lib/sources";
import type { EventFormat } from "@/lib/sources/types";

const input = z.strictObject({
  format: z.enum(Object.keys(FORMAT_LABELS) as EventFormat[]).optional()
    .describe("Filter by event format. Omit for all formats."),
  source: z.enum(SOURCES.map(({ slug }) => slug)).optional()
    .describe("Filter by the slug of a source that lists the event. Omit for all sources."),
  page: z.number().int().min(1).max(MAX_PAGE_NUMBER).optional()
    .describe("Page number, starting at 1. Defaults to 1. A page past the end returns the last page."),
});

const date = z.string().describe("Calendar date in YYYY-MM-DD format.").nullable();
const output = z.strictObject({
  page: z.number().int().positive(),
  pageCount: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  events: z.array(z.strictObject({
    id: z.string(),
    name: z.string(),
    startsOn: date,
    endsOn: date,
    detailsPath: z.string().describe("Path to the event on Hackbrief."),
    sources: z.array(z.strictObject({
      slug: z.string(),
      attribution: z.string(),
      url: z.string(),
      credit: z.strictObject({
        name: z.string(),
        url: z.string().describe("Link to the credited organisation, when provided by the source.").nullable(),
        updatedOn: date,
      }).nullable(),
    })),
  })).max(PAGE_SIZE),
});

export function createHackathonServer() {
  const server = new McpServer({ name: "hackbrief-list-pilot", version: "0.1.0" });
  server.registerTool("list_hackathons", {
    title: "List hackathons",
    description: "Read one page of upcoming public Hackbrief events, in the same order and with the same source credits as the Events page.",
    inputSchema: input,
    outputSchema: output,
    annotations: { readOnlyHint: true },
  }, async ({ format, source, page }) => {
    const today = new Date().toISOString().slice(0, 10);
    try {
      const { shown, groups } = await getEventPage({ format, source, page: page?.toString() }, today);
      const events = groups.flatMap(({ events }) => events.map(({ id, name, startsOn, endsOn, sources }) => ({
        id,
        name,
        startsOn,
        endsOn,
        detailsPath: `/events/${id}`,
        sources: sources.map(({ slug, attribution, url, credit }) => ({ slug, attribution, url, credit })),
      })));
      const result = output.parse({ page: shown.page, pageCount: shown.pageCount, total: shown.total, events });

      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      console.error("Could not load the MCP event list", error);
      return {
        isError: true,
        content: [{ type: "text", text: "The public event list is temporarily unavailable." }],
      };
    }
  });

  return server;
}
