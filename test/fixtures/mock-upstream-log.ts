// The line the mock upstream writes to stderr at start-up. It lives apart from the mock so that
// tests can import it without starting a server.
export const mockUpstreamStartupLine = "mock-upstream: started";
