import { createPrivateKey, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createSecureContext, TLSSocket } from "node:tls";
import { serve } from "@hono/node-server";
import type { Hono } from "hono";
import type { Config } from "../config/index.ts";
import type { Logger } from "../log/index.ts";
import type { AppEnv } from "../modules/types.ts";

export interface TlsMaterial {
  pfx?: Buffer;
  passphrase?: string;
  cert?: Buffer;
  key?: Buffer;
}

export class TlsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TlsError";
  }
}

export interface CertificateInfo {
  validFrom: string;
  validTo: string;
  /** Nomes DNS/IP do certificado (SAN, ou o CN quando não há SAN). */
  names: string[];
}

/** Resumo do certificado já validado por `loadTls` (usado pelo `setup.mjs doctor`). */
export function certificateInfo(material: TlsMaterial): CertificateInfo {
  const secureContext = createSecureContext(material);
  const socket = new TLSSocket(null as never, { secureContext, isServer: true });
  const info = socket.getCertificate() as {
    valid_from?: string;
    valid_to?: string;
    subjectaltname?: string;
    subject?: { CN?: string };
  } | null;
  socket.destroy();
  const san = (info?.subjectaltname ?? "")
    .split(",")
    .map((s) => s.trim().replace(/^(DNS|IP Address):/, ""))
    .filter(Boolean);
  const cn = info?.subject?.CN;
  return {
    validFrom: new Date(info?.valid_from ?? 0).toISOString(),
    validTo: new Date(info?.valid_to ?? 0).toISOString(),
    names: san.length > 0 ? san : cn ? [cn] : [],
  };
}

/**
 * Lê e valida o certificado (edge case da spec): ilegível, senha errada, chave divergente ou
 * fora da validade → falha no boot com motivo legível.
 */
export function loadTls(config: Config, now: Date = new Date()): TlsMaterial {
  const read = (p: string, what: string) => {
    try {
      return readFileSync(p);
    } catch (e) {
      throw new TlsError(`Não foi possível ler ${what} em ${p}: ${(e as Error).message}`);
    }
  };
  const material: TlsMaterial = config.tls.pfx
    ? {
        pfx: read(config.tls.pfx, "o certificado PFX"),
        ...(config.tls.passphrase ? { passphrase: config.tls.passphrase } : {}),
      }
    : { cert: read(config.tls.cert!, "o certificado"), key: read(config.tls.key!, "a chave privada") };

  let secureContext: ReturnType<typeof createSecureContext>;
  try {
    secureContext = createSecureContext(material);
  } catch (e) {
    throw new TlsError(`Certificado ou chave inválidos: ${(e as Error).message}`);
  }

  let validFrom: Date;
  let validTo: Date;
  if (material.cert && material.key) {
    const x509 = new X509Certificate(material.cert);
    if (!x509.checkPrivateKey(createPrivateKey(material.key))) {
      throw new TlsError("A chave privada não corresponde ao certificado.");
    }
    validFrom = new Date(x509.validFrom);
    validTo = new Date(x509.validTo);
  } else {
    const socket = new TLSSocket(null as never, { secureContext, isServer: true });
    const info = socket.getCertificate() as { valid_from?: string; valid_to?: string } | null;
    socket.destroy();
    if (!info?.valid_to || !info.valid_from) throw new TlsError("O PFX não contém um certificado.");
    validFrom = new Date(info.valid_from);
    validTo = new Date(info.valid_to);
  }
  if (now < validFrom)
    throw new TlsError(`O certificado só é válido a partir de ${validFrom.toISOString()}.`);
  if (now > validTo) throw new TlsError(`O certificado expirou em ${validTo.toISOString()}.`);
  return material;
}

export interface RunningServer {
  /** Porta efetivamente aberta (útil com `port: 0` nos testes). */
  port: number;
  close(): Promise<void>;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

/** Sobe HTTP ou HTTPS (FR-050) e, opcionalmente, o listener que só redireciona para HTTPS. */
export async function startServer(app: Hono<AppEnv>, config: Config, logger: Logger): Promise<RunningServer> {
  const servers: Server[] = [];
  const listen = (server: Server) =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.once("listening", () => resolve());
    });

  const main =
    config.transport === "https"
      ? (serve({
          fetch: app.fetch,
          port: config.port,
          hostname: config.host,
          createServer: createHttpsServer,
          serverOptions: loadTls(config),
        }) as Server)
      : (serve({
          fetch: app.fetch,
          port: config.port,
          hostname: config.host,
          createServer: createHttpServer,
        }) as Server);
  servers.push(main);
  await listen(main);
  logger.info("servidor no ar", { host: config.host, port: config.port, transport: config.transport });

  if (config.transport === "https" && config.httpRedirectPort !== undefined) {
    const redirect = createHttpServer((req, res) => {
      const target = new URL(req.url ?? "/", config.publicOrigin);
      res.writeHead(308, { Location: target.toString() });
      res.end();
    });
    redirect.listen(config.httpRedirectPort, config.host);
    servers.push(redirect);
    await listen(redirect);
    logger.info("redirecionamento HTTP→HTTPS no ar", { port: config.httpRedirectPort });
  }

  const address = main.address();
  return {
    port: typeof address === "object" && address ? address.port : config.port,
    async close() {
      await Promise.all(servers.map(closeServer));
    },
  };
}
