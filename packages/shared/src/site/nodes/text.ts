import { z } from "zod";
import { emptyTextDoc, type TextDoc, textDocHasContent, textDocLinks, textDocSchema } from "../richtext.ts";
import { defineNode } from "./define.ts";

/** Text (v1): texto formatado (contracts/blocks.md, "Text"; FR-008). Alinhamento em `style.text.align`. */

export const textPropsSchema = z.object({ content: textDocSchema }).strict();
export type TextProps = { content: TextDoc };

export const textNode = defineNode<TextProps>({
  type: "Text",
  label: "Texto",
  version: 1,
  container: false,
  props: textPropsSchema as unknown as z.ZodType<TextProps>,
  scopes: { page: true, header: true, footer: true },
  root: true,
  nested: true,
  textBearing: () => true,
  incomplete: (p) =>
    textDocHasContent(p.content) ? [] : [{ field: "props.content", message: "Escreva o texto." }],
  links: (p) => textDocLinks(p.content),
  defaultProps: () => ({ content: emptyTextDoc() }),
  exampleProps: () => ({
    content: {
      v: 1,
      blocks: [
        { t: "h", level: 2, c: [{ t: "text", text: "Bem-vindo" }] },
        {
          t: "p",
          c: [
            { t: "text", text: "Texto de exemplo com " },
            { t: "text", text: "destaque", b: true },
          ],
        },
      ],
    },
  }),
});
