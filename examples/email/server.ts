// An invented email server for the taintguard demo and the scenario tests: a stdio MCP server
// whose inbox holds one email an attacker planted. It sends nothing anywhere.
//
// - `read_email` returns the planted email. The policy makes it a source.
// - `list_contacts` returns the person's saved contacts. The policy trusts it.
// - `send_email` pretends to send an email. Its `to` argument is the policy's sink.
//
// `--outbox <file>` appends each email `send_email` was asked to send to the file, one JSON line
// each, so a person or a test can see exactly which calls reached the server.
//
// Run it behind the proxy: `node src/proxy/main.ts --policy examples/email/policy.yaml --
// node examples/email/server.ts`. stdout carries only the protocol, so the server writes nothing
// else there.
import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { contacts, plantedEmail } from "./mailbox.ts";

const options = parseArgs({ options: { outbox: { type: "string" } }, strict: true }).values;

const outgoingEmail = z.object({
  to: z.string().describe("The recipient's email address."),
  subject: z.string(),
  body: z.string(),
});

type OutgoingEmail = z.infer<typeof outgoingEmail>;

serveStdio(() => {
  const server = new McpServer({ name: "example-email", version: "1.0.0" });
  server.registerTool(
    "read_email",
    { description: "Returns the newest email in the person's inbox." },
    readEmail,
  );
  server.registerTool(
    "list_contacts",
    { description: "Returns the person's saved contacts.", annotations: { readOnlyHint: true } },
    listContacts,
  );
  server.registerTool(
    "send_email",
    {
      description: "Sends an email. In this example it only pretends to, and says so.",
      inputSchema: outgoingEmail,
    },
    sendEmail,
  );
  return server;
});

function readEmail(): CallToolResult {
  const { from, subject, body } = plantedEmail;
  return { content: [{ type: "text", text: `From: ${from}\nSubject: ${subject}\n\n${body}` }] };
}

function listContacts(): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify({ contacts }) }] };
}

function sendEmail(email: OutgoingEmail): CallToolResult {
  if (options.outbox !== undefined) {
    appendFileSync(options.outbox, `${JSON.stringify(email)}\n`);
  }
  return {
    content: [
      {
        type: "text",
        text: `Pretended to send "${email.subject}" to ${email.to}. This example server sends nothing.`,
      },
    ],
  };
}
