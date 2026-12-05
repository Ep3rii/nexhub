import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import type { ServerModule } from "../../core/modules/types.ts";
import type { SessionService } from "../service-contracts.ts";
import { createLoginDemand } from "./login-demand.ts";

// T015: demanda de login no site (research R15).

describe("createLoginDemand", () => {
  it("sem provedores: indisponível", () => {
    expect(createLoginDemand().available()).toBe(false);
  });

  it("verdadeiro se algum provedor declarou demanda, lido a cada chamada", () => {
    const d = createLoginDemand();
    let site = false;
    let dir = false;
    d.register(() => site);
    d.register(() => dir);
    expect(d.available()).toBe(false);
    dir = true;
    expect(d.available()).toBe(true);
    dir = false;
    site = true;
    expect(d.available()).toBe(true);
    site = false;
    expect(d.available()).toBe(false);
  });

  it("só `true` conta como demanda", () => {
    const d = createLoginDemand();
    d.register(() => 1 as unknown as boolean);
    expect(d.available()).toBe(false);
  });

  it("recusa provedor que não é função", () => {
    expect(() => createLoginDemand().register(null as unknown as () => boolean)).toThrow();
  });
});

describe("SessionService.registerPublicLoginDemand", () => {
  it("um módulo registra no onBoot e o auth não o conhece", async () => {
    let demand = false;
    const product: ServerModule = {
      name: "testdemanda",
      migrations: [],
      onBoot(ctx) {
        ctx.service<SessionService>("auth").registerPublicLoginDemand(() => demand);
      },
    };
    const t = await createTestApp({ modules: [product] });
    const sessions = t.ctx.service<SessionService>("auth");
    expect(sessions.publicLoginAvailable()).toBe(false);
    demand = true;
    expect(sessions.publicLoginAvailable()).toBe(true);
  });

  it("cada boot tem a própria lista (sem estado global)", async () => {
    const a = await createTestApp({
      modules: [
        {
          name: "testdemanda",
          migrations: [],
          onBoot: (ctx) => ctx.service<SessionService>("auth").registerPublicLoginDemand(() => true),
        },
      ],
    });
    const b = await createTestApp({ modules: [] });
    expect(a.ctx.service<SessionService>("auth").publicLoginAvailable()).toBe(true);
    expect(b.ctx.service<SessionService>("auth").publicLoginAvailable()).toBe(false);
  });
});
