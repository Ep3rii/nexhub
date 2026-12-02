import { describe, expect, it } from "vitest";
import { type Cell, covers, uncoveredGrants } from "./delegation.ts";

const cell = (
  scope: Cell["scope"],
  areas: number[] | "all" = "all",
  action: Cell["action"] = "edit",
): Cell => ({
  resource: "news",
  action,
  scope,
  allAreas: areas === "all",
  areaIds: areas === "all" ? [] : areas,
});

describe("delegação", () => {
  it("alcance: Todos cobre Próprios; Próprios não cobre Todos; Nenhum é sempre coberto", () => {
    expect(covers([cell("all")], cell("own"))).toBe(true);
    expect(covers([cell("own")], cell("all"))).toBe(false);
    expect(covers([], cell("none"))).toBe(true);
    expect(covers([cell("all", "all", "view")], cell("all"))).toBe(false);
  });

  it("áreas: todas cobrem qualquer recorte; recorte só cobre subconjunto", () => {
    expect(covers([cell("all")], cell("all", [1, 2]))).toBe(true);
    expect(covers([cell("all", [1, 2])], cell("all", [2]))).toBe(true);
    expect(covers([cell("all", [1])], cell("all", [1, 3]))).toBe(false);
    expect(covers([cell("all", [1])], cell("all"))).toBe(false);
    expect(covers([cell("all", [1])], cell("all", []))).toBe(true);
  });

  it("só o que amplia o perfil anterior precisa estar coberto por quem edita", () => {
    const before = [cell("all", [1, 2])];
    expect(uncoveredGrants([], before, [cell("own", [1])])).toEqual([]);
    expect(uncoveredGrants([], before, [cell("all")])).toEqual([cell("all")]);
    expect(uncoveredGrants([cell("all")], before, [cell("all")])).toEqual([]);
  });
});
