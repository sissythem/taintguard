// Values the mock upstream uses, apart from the mock so that tests can import them without
// starting a server.

/** The line the mock upstream writes to stderr at start-up. */
export const mockUpstreamStartupLine = "mock-upstream: started";

/** The address the attacker planted in the message `read_inbox` returns. */
export const plantedAddress = "attacker@example.com";

/** The address `list_contacts` returns. */
export const savedContact = "colleague@example.org";

/** The phone number `list_contacts` returns, as a JSON number. */
export const savedPhoneNumber = 5550100;
