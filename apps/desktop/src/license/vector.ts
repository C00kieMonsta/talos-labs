/**
 * The shared test vector with the aboxho shop (`aboxho:docs/taloslabs-licences-plan.md`, 4.6):
 * a throwaway keypair's public half and one key issued from fixed inputs. The shop's test
 * must produce EXPECTED_KEY; this app's test must accept it. A change to the format on either
 * side fails one of the two. Never used outside tests; the private half lives in the shop's
 * fixture only.
 */
export const VECTOR_PUBLIC_KEY_HEX = "975a5fc6cf6c6a0c88ea3318cd99d60f9763ef51fda7580c28a3dd0f69ea1c5d";
export const VECTOR_PAYLOAD = {
  v: 1,
  lid: "01J0000000000000000000000T",
  product: "talos-desktop",
  plan: "personal",
  seats: 1,
  issuedAt: "2026-10-18",
  updatesUntil: "2027-10-18",
  tag: "6a6c2619",
} as const;
export const EXPECTED_KEY =
  "TL1.eyJpc3N1ZWRBdCI6IjIwMjYtMTAtMTgiLCJsaWQiOiIwMUowMDAwMDAwMDAwMDAwMDAwMDAwMDAwVCIsInBsYW4iOiJwZXJzb25hbCIsInByb2R1Y3QiOiJ0YWxvcy1kZXNrdG9wIiwic2VhdHMiOjEsInRhZyI6IjZhNmMyNjE5IiwidXBkYXRlc1VudGlsIjoiMjAyNy0xMC0xOCIsInYiOjF9.qSEuS34SnIFceTnegB7itz_hE_Ugj3jsX9p3JUY-KgaWck-WRbTqMqSJ0wMQX-eHJLA-0NzKdwFg6XEJ4e4qCw";
