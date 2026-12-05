import { z } from "zod";
import { EMAIL_MAX_LENGTH, isEmail, isTel, TEL_MAX_LENGTH } from "../link-check.ts";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/** FooterContacts (v1): endereço, telefones, e-mails e horário num `<address>` (contracts/blocks.md). */

export const footerContactsPropsSchema = z
  .object({
    title: safeText({ max: 80 }).optional(),
    address: safeText({ max: 300, multiline: true }).optional(),
    phones: z
      .array(
        z
          .object({
            label: safeText({ max: 40 }),
            number: z.string().max(TEL_MAX_LENGTH).refine(isTel, "Telefone inválido."),
          })
          .strict(),
      )
      .max(10, "Use no máximo 10 telefones."),
    emails: z
      .array(
        z
          .object({
            label: safeText({ max: 40 }),
            address: z.string().max(EMAIL_MAX_LENGTH).refine(isEmail, "E-mail inválido."),
          })
          .strict(),
      )
      .max(10, "Use no máximo 10 e-mails."),
    hours: safeText({ max: 200 }).optional(),
  })
  .strict();
export type FooterContactsProps = {
  title?: string;
  address?: string;
  phones: { label: string; number: string }[];
  emails: { label: string; address: string }[];
  hours?: string;
};

const filled = (s: string | undefined) => typeof s === "string" && s.trim() !== "";

export const footerContactsNode = defineNode<FooterContactsProps>({
  type: "FooterContacts",
  label: "Rodapé e contatos",
  version: 1,
  container: false,
  props: footerContactsPropsSchema as unknown as z.ZodType<FooterContactsProps>,
  scopes: { page: true, header: false, footer: true },
  root: true,
  nested: true,
  textBearing: (p) =>
    filled(p.title) || filled(p.address) || filled(p.hours) || p.phones.length > 0 || p.emails.length > 0,
  incomplete: () => [],
  defaultProps: () => ({ phones: [], emails: [] }),
  exampleProps: () => ({
    title: "Fale conosco",
    address: "Rua Exemplo, 100\nCentro",
    phones: [{ label: "Recepção", number: "(61) 3333-4444" }],
    emails: [{ label: "Ouvidoria", address: "ouvidoria@exemplo.gov.br" }],
    hours: "Segunda a sexta, das 8h às 18h",
  }),
});
