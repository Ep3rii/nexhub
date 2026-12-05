import { z } from "zod";
import { defineNode } from "./define.ts";

/**
 * SiteLogo (v1): logo e nome do site (contracts/blocks.md, "SiteLogo"; FR-026). O nome vem de
 * `/public/site` na exibição; o texto alternativo de uma imagem de logo é sempre o nome do site.
 */

export const SITE_LOGO_SIZES = ["sm", "md", "lg"] as const;

export const siteLogoPropsSchema = z
  .object({
    showName: z.boolean().default(true),
    imageId: z.number().int().positive().nullable().optional(),
    size: z.enum(SITE_LOGO_SIZES),
    linkHome: z.boolean().default(true),
  })
  .strict();
export type SiteLogoProps = {
  showName: boolean;
  imageId?: number | null;
  size: (typeof SITE_LOGO_SIZES)[number];
  linkHome: boolean;
};

export const siteLogoNode = defineNode<SiteLogoProps>({
  type: "SiteLogo",
  label: "Logo e nome do site",
  version: 1,
  container: false,
  props: siteLogoPropsSchema as unknown as z.ZodType<SiteLogoProps>,
  scopes: { page: true, header: true, footer: true },
  root: true,
  nested: true,
  textBearing: (p) => p.showName,
  incomplete: () => [],
  imageIds: (p) => (typeof p.imageId === "number" ? [p.imageId] : []),
  defaultProps: () => ({ showName: true, size: "md", linkHome: true }),
  exampleProps: () => ({ showName: true, imageId: 1, size: "md", linkHome: true }),
});
