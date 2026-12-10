import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { connection } from "next/server";

import { createHackathonServer } from "./list-hackathons";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const NO_STORE = { "Cache-Control": "no-store" };

function pilotOrigin(): URL | null {
  const {
    HACKBRIEF_MCP_PILOT,
    HACKBRIEF_MCP_ORIGIN,
    VERCEL,
    VERCEL_ENV,
    VERCEL_TARGET_ENV,
    VERCEL_URL,
    VERCEL_PROJECT_PRODUCTION_URL,
  } = process.env;

  if (HACKBRIEF_MCP_PILOT !== "1") {
    return null;
  }

  const preview = VERCEL === "1" && VERCEL_ENV === "preview" &&
    (VERCEL_TARGET_ENV === undefined || VERCEL_TARGET_ENV === "preview");
  const local = VERCEL === undefined && VERCEL_ENV === undefined && VERCEL_TARGET_ENV === undefined;
  if (!preview && !local) {
    return null;
  }

  const configured = HACKBRIEF_MCP_ORIGIN ?? (preview && VERCEL_URL ? `https://${VERCEL_URL}` : "");
  const origin = URL.parse(configured);
  if (!origin || origin.origin !== configured) {
    return null;
  }

  if (preview) {
    return origin.protocol === "https:" &&
      !LOOPBACK.has(origin.hostname) &&
      origin.hostname !== VERCEL_PROJECT_PRODUCTION_URL?.toLowerCase()
      ? origin
      : null;
  }

  return origin.protocol === "http:" && LOOPBACK.has(origin.hostname) ? origin : null;
}

async function handleMcp(request: Request) {
  await connection();

  const allowed = pilotOrigin();
  // Next can reconstruct request.url with the internal server address. Match the actual Host.
  if (!allowed || request.headers.get("host")?.toLowerCase() !== allowed.host) {
    return new Response(null, { status: 404, headers: NO_STORE });
  }

  const origin = request.headers.get("origin");
  // The Inspector proxy and other server-side clients commonly send no Origin.
  if (origin !== null && origin !== allowed.origin) {
    return new Response(null, { status: 403, headers: NO_STORE });
  }

  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...NO_STORE, Allow: "POST" } });
  }

  const server = createHackathonServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    response.headers.set("Cache-Control", NO_STORE["Cache-Control"]);
    return response;
  } finally {
    await server.close();
  }
}

export { handleMcp as DELETE, handleMcp as GET, handleMcp as POST };
