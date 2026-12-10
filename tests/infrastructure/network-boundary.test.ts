import { describe, expect, it, vi } from "vitest";

import {
  NetworkBoundaryError,
  resolvePublicAddresses,
  type HostResolver,
  type ResolvedAddress,
} from "../../src/infrastructure/network-boundary";

describe("network boundary", () => {
  it.each([
    { address: "0.0.0.0", family: 4 },
    { address: "10.0.0.1", family: 4 },
    { address: "100.64.0.1", family: 4 },
    { address: "127.0.0.1", family: 4 },
    { address: "169.254.169.254", family: 4 },
    { address: "172.31.0.1", family: 4 },
    { address: "192.168.1.1", family: 4 },
    { address: "::1", family: 6 },
    { address: "::ffff:7f00:1", family: 6 },
    { address: "fc00::1", family: 6 },
    { address: "fe80::1", family: 6 },
  ] satisfies ResolvedAddress[])(
    "blocks non-public address $address",
    async (address) => {
      await expect(resolve("merchant.test", [address])).rejects.toMatchObject({
        code: "BLOCKED_ADDRESS",
      });
    },
  );

  it.each([
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ] satisfies ResolvedAddress[])(
    "allows globally routable address $address",
    async (address) => {
      await expect(resolve("merchant.test", [address])).resolves.toEqual([
        address,
      ]);
    },
  );

  it("rejects the hostname when any DNS result is non-public", async () => {
    await expect(
      resolve("merchant.test", [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]),
    ).rejects.toMatchObject({ code: "BLOCKED_ADDRESS" });
  });

  it("validates an IP literal without consulting DNS", async () => {
    const resolver = vi.fn<HostResolver>();

    await expect(
      resolvePublicAddresses("[::1]", resolver),
    ).rejects.toBeInstanceOf(NetworkBoundaryError);
    expect(resolver).not.toHaveBeenCalled();
  });

  it("rejects empty and malformed DNS answers", async () => {
    await expect(resolve("merchant.test", [])).rejects.toMatchObject({
      code: "DNS_EMPTY",
    });
    await expect(
      resolve("merchant.test", [{ address: "not-an-ip", family: 4 }]),
    ).rejects.toMatchObject({ code: "INVALID_DNS_RESULT" });
    await expect(
      resolve("merchant.test", [{ address: "93.184.216.34", family: 6 }]),
    ).rejects.toMatchObject({ code: "INVALID_DNS_RESULT" });
  });
});

async function resolve(
  hostname: string,
  addresses: readonly ResolvedAddress[],
): Promise<readonly ResolvedAddress[]> {
  return resolvePublicAddresses(hostname, () => Promise.resolve(addresses));
}
