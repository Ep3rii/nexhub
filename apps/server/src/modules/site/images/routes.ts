import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { imageListQuerySchema, imagePatchSchema, versionQuerySchema } from "@nexhub/shared/schemas/site";
import type { Context } from "hono";
import { idParam, readJson, requireSession } from "../../../core/http/app.ts";
import { AppError } from "../../../core/http/errors.ts";
import type { AppEnv, CoreContext, Router } from "../../../core/modules/types.ts";
import { createImagesService, type ImageActor, type ImagesService } from "./service.ts";
import { imageLimitMessage } from "./store.ts";

/**
 * Rotas `/site/images` do painel (T074; contracts/api.md, "Imagens"). Sessão `panel`, sob as
 * faixas de IP (padrões do núcleo). Permissões de research R14: enviar e alterar exigem
 * `site.pages: edit` (`own` basta), ler exige `view` e excluir exige `delete`. O envio é corpo
 * bruto em stream (`streamingBody`), com o limite `NEXHUB_IMAGE_MAX_BYTES` contado na gravação.
 */

type C = Context<AppEnv>;

const NOT_FOUND = "Imagem não encontrada.";

function actorOf(c: C): ImageActor {
  return { user: requireSession(c).user, ip: c.get("ip") };
}

/** Rotas das imagens, sobre o serviço dado (os testes podem trocar o serviço). */
export function imageRoutesWith(r: Router, images: ImagesService, ctx: CoreContext): void {
  r.post(
    "/site/images",
    { access: { resource: "site.pages", action: "edit" }, streamingBody: true },
    async (c) => {
      const max = ctx.config.imageMaxBytes;
      // tamanho declarado acima do limite: recusa antes de ler (nada chega ao disco)
      const declared = Number(c.req.header("content-length") ?? "0");
      if (Number.isFinite(declared) && declared > max) {
        throw new AppError("payload_too_large", { message: imageLimitMessage(max) });
      }
      const body = c.req.raw.body;
      if (!body) throw new AppError("validation", { reason: "unsupported_type", message: "Envie a imagem." });
      const stream = Readable.fromWeb(body as unknown as WebReadableStream<Uint8Array>);
      try {
        const out = await images.upload(actorOf(c), stream);
        return c.json(out.body, out.duplicate ? 200 : 201);
      } finally {
        // recusa no meio do envio: o resto do corpo não é mais lido
        stream.destroy();
      }
    },
  );

  r.get("/site/images", { access: { resource: "site.pages", action: "view" } }, (c) =>
    c.json(images.list(imageListQuerySchema.parse(c.req.query()))),
  );

  r.get("/site/images/:id", { access: { resource: "site.pages", action: "view" } }, async (c) =>
    c.json(await images.get(actorOf(c), idParam(c, NOT_FOUND))),
  );

  r.patch("/site/images/:id", { access: { resource: "site.pages", action: "edit" } }, async (c) => {
    const id = idParam(c, NOT_FOUND);
    const body = await readJson(c, imagePatchSchema);
    return c.json(images.update(actorOf(c), id, body));
  });

  r.delete("/site/images/:id", { access: { resource: "site.pages", action: "delete" } }, async (c) => {
    const id = idParam(c, NOT_FOUND);
    const { version } = versionQuerySchema.parse(c.req.query());
    await images.remove(actorOf(c), id, version);
    return c.body(null, 204);
  });
}

/** Rotas das imagens do módulo `site` (montadas em `index.ts`). */
export function imageRoutes(r: Router, ctx: CoreContext): void {
  imageRoutesWith(r, createImagesService(ctx), ctx);
}
