import { getNonce } from "get-nonce";
import { afterEach, describe, expect, it } from "vitest";
import { cspNonce, initCspNonce } from "./csp.ts";

function docWith(nonce: string | null): Document {
  const doc = document.implementation.createHTMLDocument("t");
  if (nonce !== null) {
    const meta = doc.createElement("meta");
    meta.setAttribute("property", "csp-nonce");
    meta.setAttribute("nonce", nonce);
    doc.head.append(meta);
  }
  return doc;
}

describe("nonce da CSP", () => {
  afterEach(() => initCspNonce(docWith(null)));

  it("lê o nonce do meta e o entrega à Radix (get-nonce)", () => {
    expect(initCspNonce(docWith("abc123XYZ"))).toBe("abc123XYZ");
    expect(cspNonce()).toBe("abc123XYZ");
    expect(getNonce()).toBe("abc123XYZ");
  });

  it("ignora o marcador do build (servidor de desenvolvimento, sem CSP)", () => {
    expect(initCspNonce(docWith("__NEXHUB_CSP_NONCE__"))).toBeUndefined();
    expect(cspNonce()).toBeUndefined();
  });

  it("sem meta não há nonce", () => {
    expect(initCspNonce(docWith(null))).toBeUndefined();
  });
});
