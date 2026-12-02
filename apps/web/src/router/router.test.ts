import { afterEach, describe, expect, it } from "vitest";
import { isAdminPath, matchPath, navigate, pathFromHash, queryFromHash, resolveRoute } from "./index.ts";

describe("pathFromHash", () => {
  it.each([
    ["", "/"],
    ["#", "/"],
    ["#/", "/"],
    ["#/admin", "/admin"],
    ["#/admin/", "/admin"],
    ["#admin/users", "/admin/users"],
    ["#//admin///users/", "/admin/users"],
    ["#/admin/users?page=2", "/admin/users"],
  ])("%j → %s", (hash, path) => {
    expect(pathFromHash(hash)).toBe(path);
  });

  it("lê a consulta depois do ?", () => {
    expect(queryFromHash("#/admin/audit?page=3&q=a%20b").get("q")).toBe("a b");
    expect(queryFromHash("#/").toString()).toBe("");
  });
});

describe("matchPath", () => {
  it("casa literais, parâmetros e curinga", () => {
    expect(matchPath("/", "/")).toEqual({});
    expect(matchPath("/admin/users/:id", "/admin/users/7")).toEqual({ id: "7" });
    expect(matchPath("/admin/users/:id", "/admin/users")).toBeNull();
    expect(matchPath("/admin/users/:id", "/admin/users/7/x")).toBeNull();
    expect(matchPath("/admin/*", "/admin/roles/3")).toEqual({ "*": "roles/3" });
    expect(matchPath("/admin/*", "/admin")).toEqual({ "*": "" });
    expect(matchPath("/a/:x", "/a/caf%C3%A9")).toEqual({ x: "café" });
  });

  it("rejeita codificação inválida em vez de lançar", () => {
    expect(matchPath("/a/:x", "/a/%E0%A4%A")).toBeNull();
  });
});

describe("resolveRoute", () => {
  const routes = [
    { path: "/admin/users", value: "lista" },
    { path: "/admin/users/:id", value: "detalhe" },
    { path: "/admin/*", value: "curinga" },
  ];

  it("usa a primeira rota que casa, e o curinga por último", () => {
    expect(resolveRoute(routes, "/admin/users")?.value).toBe("lista");
    expect(resolveRoute(routes, "/admin/users/9")).toEqual({ value: "detalhe", params: { id: "9" } });
    expect(resolveRoute(routes, "/admin/qualquer/coisa")?.value).toBe("curinga");
  });

  it("devolve null (404) quando nada casa", () => {
    expect(resolveRoute(routes, "/nao-existe")).toBeNull();
  });
});

describe("isAdminPath", () => {
  it("só /admin e abaixo", () => {
    expect(isAdminPath("/admin")).toBe(true);
    expect(isAdminPath("/admin/users")).toBe(true);
    expect(isAdminPath("/administracao")).toBe(false);
    expect(isAdminPath("/")).toBe(false);
  });
});

describe("navigate", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  it("muda o hash e dispara hashchange (também com replace)", async () => {
    const seen: string[] = [];
    const on = () => seen.push(window.location.hash);
    window.addEventListener("hashchange", on);
    navigate("/admin/users");
    await new Promise((r) => setTimeout(r, 0));
    navigate("admin/roles", { replace: true });
    window.removeEventListener("hashchange", on);
    expect(seen).toEqual(["#/admin/users", "#/admin/roles"]);
  });
});
