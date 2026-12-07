import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const meter = () => env.USAGE.get(env.USAGE.idFromName("usage"));

beforeEach(async () => {
  await runInDurableObject(meter(), (_, state) => state.storage.deleteAll());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-07T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("UsageMeter の利用料の予約", () => {
  it("確定分と予約分と今回の額の合計が予算を超える予約は断る", async () => {
    expect(await meter().reserve(60, 100)).not.toBeNull();
    expect(await meter().reserve(40, 100)).not.toBeNull();
    expect(await meter().reserve(0.01, 100)).toBeNull();
  });

  it("精算すると、予約した額を実際に使った額に置き換える", async () => {
    const id = await meter().reserve(100, 100);

    await meter().settle(id!, 30);

    expect(await meter().reserve(70, 100)).not.toBeNull();
    expect(await meter().usage()).toMatchObject({ spentJpy: 30, reservedJpy: 70 });
  });

  it("精算されないまま10分たった予約は数えない", async () => {
    await meter().reserve(100, 100);

    vi.setSystemTime(new Date("2026-12-07T03:09:59.999Z"));
    expect(await meter().reserve(1, 100)).toBeNull();
    vi.setSystemTime(new Date("2026-12-07T03:10:00Z"));
    expect(await meter().reserve(1, 100)).not.toBeNull();
  });

  it("日本時間の日が変わると、予算を数え直す", async () => {
    vi.setSystemTime(new Date("2026-12-07T14:59:59.999Z"));
    await meter().settle((await meter().reserve(100, 100))!, 100);
    expect(await meter().reserve(1, 100)).toBeNull();

    vi.setSystemTime(new Date("2026-12-07T15:00:00Z"));
    expect(await meter().reserve(100, 100)).not.toBeNull();
  });

  it("日をまたいで精算した利用料は、予約した日の分として数える", async () => {
    vi.setSystemTime(new Date("2026-12-07T14:59:00Z"));
    const id = await meter().reserve(100, 100);

    vi.setSystemTime(new Date("2026-12-07T15:00:00Z"));
    await meter().settle(id!, 100);

    expect(await meter().reserve(100, 100)).not.toBeNull();
  });
});
