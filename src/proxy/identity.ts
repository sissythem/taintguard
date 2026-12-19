import packageJson from "../../package.json" with { type: "json" };

/** How the proxy names itself to the host and to the upstream server. */
export const proxyIdentity = { name: "taintguard", version: packageJson.version } as const;
