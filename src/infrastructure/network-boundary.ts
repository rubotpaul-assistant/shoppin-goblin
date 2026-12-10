import { promises as dns } from "node:dns";
import { BlockList, isIP } from "node:net";

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

export type HostResolver = (
  hostname: string,
) => Promise<readonly ResolvedAddress[]>;

export class NetworkBoundaryError extends Error {
  public constructor(
    public readonly code:
      "BLOCKED_ADDRESS" | "DNS_EMPTY" | "INVALID_DNS_RESULT",
    message: string,
  ) {
    super(message);
    this.name = "NetworkBoundaryError";
  }
}

const { blockedIpv4, blockedIpv6 } = createBlockedAddressLists();
const globallyRoutableIpv6 = new BlockList();
globallyRoutableIpv6.addSubnet("2000::", 3, "ipv6");

export const systemHostResolver: HostResolver = async (hostname) => {
  const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  return addresses.map(({ address, family }) => {
    if (family !== 4 && family !== 6) {
      throw new NetworkBoundaryError(
        "INVALID_DNS_RESULT",
        "The source hostname returned an invalid DNS address family",
      );
    }
    return { address, family };
  });
};

export async function resolvePublicAddresses(
  hostname: string,
  resolver: HostResolver = systemHostResolver,
): Promise<readonly ResolvedAddress[]> {
  const unwrappedHostname = unwrapIpv6Literal(hostname);
  const literalFamily = isIP(unwrappedHostname);
  const addresses =
    literalFamily === 0
      ? await resolver(unwrappedHostname)
      : [
          {
            address: unwrappedHostname,
            family: literalFamily,
          } as ResolvedAddress,
        ];

  if (addresses.length === 0) {
    throw new NetworkBoundaryError(
      "DNS_EMPTY",
      "The source hostname did not resolve to an address",
    );
  }

  for (const result of addresses) {
    assertValidPublicAddress(result);
  }
  return addresses;
}

function assertValidPublicAddress(result: ResolvedAddress): void {
  const detectedFamily = isIP(result.address);
  if (detectedFamily === 0 || detectedFamily !== result.family) {
    throw new NetworkBoundaryError(
      "INVALID_DNS_RESULT",
      "The source hostname returned an invalid DNS result",
    );
  }

  const isBlocked =
    result.family === 4
      ? blockedIpv4.check(result.address, "ipv4")
      : blockedIpv6.check(result.address, "ipv6");
  const isNonGlobalIpv6 =
    result.family === 6 && !globallyRoutableIpv6.check(result.address, "ipv6");
  if (isBlocked || isNonGlobalIpv6) {
    throw new NetworkBoundaryError(
      "BLOCKED_ADDRESS",
      "The source hostname resolves to a non-public address",
    );
  }
}

function unwrapIpv6Literal(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
}

function createBlockedAddressLists(): Readonly<{
  blockedIpv4: BlockList;
  blockedIpv6: BlockList;
}> {
  const blockedIpv4 = new BlockList();
  const blockedIpv6 = new BlockList();
  const ipv4Subnets: ReadonlyArray<readonly [string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.0.2.0", 24],
    ["192.88.99.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["198.51.100.0", 24],
    ["203.0.113.0", 24],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
  ];
  for (const [network, prefix] of ipv4Subnets) {
    blockedIpv4.addSubnet(network, prefix, "ipv4");
  }

  const ipv6Subnets: ReadonlyArray<readonly [string, number]> = [
    ["::", 128],
    ["::1", 128],
    ["::ffff:0:0", 96],
    ["64:ff9b::", 96],
    ["100::", 64],
    ["2001:db8::", 32],
    ["fc00::", 7],
    ["fe80::", 10],
    ["ff00::", 8],
  ];
  for (const [network, prefix] of ipv6Subnets) {
    blockedIpv6.addSubnet(network, prefix, "ipv6");
  }
  return { blockedIpv4, blockedIpv6 };
}
