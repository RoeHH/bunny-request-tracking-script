import { assertEquals } from "jsr:@std/assert@1.0.16";
import { getRetentionCutoffs } from "./rollup-metrics.ts";

Deno.test("retention cutoffs use UTC calendar dates", () => {
  assertEquals(
    getRetentionCutoffs(new Date("2026-12-13T23:59:00Z")),
    {
      daily: "2026-09-14",
      monthly: "2024-12",
    },
  );
});
