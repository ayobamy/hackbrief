# hackbrief

![hackbrief](public/logo-mark.svg)

A hackathon finder and coach for early-career developers and students: which hackathons to join,
and how to win them, without reading ten pages of rules for each one.

Live at <https://hackbrief.dev>.

Early work in progress. The first feature is the coach: paste a hackathon's rules at `/coach` and
get the deadline, a submission checklist and a strategy weighted by the judging criteria
([docs/coach.md](docs/coach.md)). The plan is in [docs/START-HERE.md](docs/START-HERE.md), the
outline in
[docs/mvp-outline.md](docs/mvp-outline.md) and what has been decided in
[docs/decisions.md](docs/decisions.md).

## Docs

- [START-HERE](docs/START-HERE.md): the idea, what is decided and the first steps
- [decisions.md](docs/decisions.md): what was decided and why
- [coach.md](docs/coach.md): how the coach reads rules and computes each number
- [architecture.md](docs/architecture.md) and [data-model.md](docs/data-model.md): how hackbrief is
  built
- [implementation-plan.md](docs/implementation-plan.md): what comes next
- [brand.md](docs/brand.md): the logo, colours and type
- [sources.md](docs/sources.md), [platforms.md](docs/platforms.md) and
  [competitors.md](docs/competitors.md): where hackathon data may come from, and who else is
  in this space

## Development

You need Node.js 24, pnpm 10 and Docker (for a local Postgres).

```bash
make install                  # dependencies from the lockfile
cp .env.example .env.local    # local settings; never committed
make db-up                    # Postgres 18 on localhost:5433, with hackr and hackr_test
make db-migrate               # create the tables in hackr (the tests use hackr_test)
pnpm dev                      # the app on http://localhost:3000
```

`http://localhost:3000/api/health` reports that the app is up; sent with
`Authorization: Bearer <CRON_SECRET>`, it also checks the database. Run `make e2e-install` once
to download the Chromium that the end-to-end tests use.

```bash
make check     # everything CI runs: Markdown lint, ESLint, types, tests, build
make db-down   # stop the local Postgres
```

### Review the read-only MCP pilot

`list_hackathons` reads the same upcoming events as `/events`, with the same filters, page size,
display order and source credits. The Streamable HTTP endpoint at `/api/mcp` defaults to 404.

To try it locally with the database above, start the app on loopback:

```bash
HACKBRIEF_MCP_PILOT=1 HACKBRIEF_MCP_ORIGIN=http://127.0.0.1:3000 pnpm exec next dev -H 127.0.0.1
```

Playwright enables the pilot for the server it starts. To reuse a local test server on port 3200,
start it against the test database with `HACKBRIEF_MCP_PILOT=1` and
`HACKBRIEF_MCP_ORIGIN=http://127.0.0.1:3200`.

For a protected Vercel Preview, enable Vercel's system environment variables, set
`HACKBRIEF_MCP_PILOT=1` on the review branch's Preview environment and redeploy. Use the generated
deployment URL (`https://$VERCEL_URL`). To use a preview alias, set `HACKBRIEF_MCP_ORIGIN` to its
exact HTTPS origin without a trailing slash before deploying. The route stays closed on Vercel
Production while per-client rate limiting is pending.

With Node.js 24.22.1 or newer in the 24.x series, run the official MCP Inspector from a second
terminal. Set `ORIGIN` to the same origin you will open in the browser.

```bash
ORIGIN=http://127.0.0.1:3000
npx --yes @modelcontextprotocol/inspector@2.18.0 --cli "$ORIGIN/api/mcp" --transport http --method tools/list
npx --yes @modelcontextprotocol/inspector@2.18.0 --cli "$ORIGIN/api/mcp" --transport http --method tools/call --tool-name list_hackathons --tool-arg format=online
```

On a protected preview, supply its usual deployment-protection credentials privately in the
Inspector. `tools/list` should show one read-only tool. Compare the call's event IDs in order
and its source credits with the cards at `$ORIGIN/events?format=online`. If that filter has
no results, compare the unfiltered list on both surfaces.

## Licence

[MIT](LICENSE).
