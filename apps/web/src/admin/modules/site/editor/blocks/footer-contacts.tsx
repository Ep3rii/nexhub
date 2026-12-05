import { IdCard } from "lucide-react";
import { defineEditorBlock, textOf } from "./define.ts";

/** Rodapé e contatos (T088; contracts/blocks.md, "FooterContacts"): os campos vazios não aparecem no site. */
export const footerContactsBlock = defineEditorBlock("FooterContacts", {
  icon: IdCard,
  description: "Endereço, telefones, e-mails e horário de atendimento.",
  fields: [
    { kind: "text", key: "title", label: "Título (opcional)", max: 80, optional: true },
    { kind: "textarea", key: "address", label: "Endereço (opcional)", max: 300, rows: 3, optional: true },
    {
      kind: "list",
      key: "phones",
      label: "Telefones",
      max: 10,
      itemLabel: "telefone",
      newItem: () => ({ label: "", number: "" }),
      describe: (item) => textOf(item.label) || textOf(item.number),
      itemFields: [
        { kind: "text", key: "label", label: "Descrição (ex.: Recepção)", max: 40 },
        { kind: "text", key: "number", label: "Número", max: 30, inputType: "tel" },
      ],
    },
    {
      kind: "list",
      key: "emails",
      label: "E-mails",
      max: 10,
      itemLabel: "e-mail",
      newItem: () => ({ label: "", address: "" }),
      describe: (item) => textOf(item.label) || textOf(item.address),
      itemFields: [
        { kind: "text", key: "label", label: "Descrição (ex.: Ouvidoria)", max: 40 },
        { kind: "text", key: "address", label: "Endereço de e-mail", max: 254, inputType: "email" },
      ],
    },
    { kind: "text", key: "hours", label: "Horário de atendimento (opcional)", max: 200, optional: true },
  ],
});
